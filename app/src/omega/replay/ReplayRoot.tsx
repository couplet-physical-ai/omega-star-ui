// A serial page as of an instant (?asOf=), animated through its real events (?replay=1), or laid
// out for a film (?present=1). Loads the whole history once, cuts every surface at the instant
// through AsOfContext and the shared trail, and exposes window.__omegaReplay for a recorder.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { data, mirror, useQuery, type HistoryItem, type Page } from "../data";
import { GENEALOGY, TREE_PARAMS, tracePath, type Trace } from "../../pages/entity/Genealogy";
import type { Phase } from "../../pages/entity/lifecycle";
import { historyPath, MORE_LIMIT, TrailContext, TrailProvider, type Trail } from "../../pages/entity/trail";
import { historyAsOf, instantsBetween } from "./asOf";
import { useDisplayZone } from "./clock";
import { AsOfContext, type AsOf } from "./context";
import { watch, type Watch } from "./dom";
import { asOfLabel, effectiveAt, lastAtOrBefore, windowOf, type ReplayApi, type ReplayState } from "./engine";
import type { ReplayParams } from "./params";

/** Enough pages for a long soak test; the server caps a page at 200. */
const MAX_PAGES = 100;
const PULSE_MS = 1400;
const TICK_MS = 50;

interface Full {
  items: HistoryItem[];
  done: boolean;
  error: string | null;
}

/** Every history row of the serial, newest first (all pages, once). */
function useFullHistory(serialId: string): Full {
  const [full, setFull] = useState<Full>({ items: [], done: false, error: null });
  useEffect(() => {
    let live = true;
    void (async () => {
      const items: HistoryItem[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < MAX_PAGES; i++) {
        const q: Record<string, string | number> = cursor ? { limit: MORE_LIMIT, cursor } : { limit: MORE_LIMIT };
        const p: Page<HistoryItem> = await data.query<Page<HistoryItem>>(historyPath(serialId), q);
        items.push(...p.items);
        cursor = p.next_cursor;
        if (!cursor) break;
      }
      if (live) setFull({ items, done: true, error: null });
    })().catch((e: unknown) => live && setFull({ items: [], done: true, error: e instanceof Error ? e.message : String(e) }));
    return () => void (live = false);
  }, [serialId]);
  return full;
}

/** Every real instant the page can change at: history rows, build edges, installs, commissioning, links, lots received. */
function sourcesOf(serialId: string, items: readonly HistoryItem[], trace: Trace | undefined): string[] {
  const out: (string | null | undefined)[] = items.map((h) => h.at);
  for (const n of trace?.nodes ?? []) {
    out.push(n.valid_from, n.valid_to);
    if (n.child_type === "lot") out.push((mirror.row("lots", n.child_id) as { received_at?: string | null } | null)?.received_at);
  }
  const mine = <T extends { serial_id: string | null }>(t: "installed_assets" | "commissionings" | "ems_links") =>
    [...(mirror.table(t).values() as Iterable<T>)].filter((r) => r.serial_id === serialId);
  for (const a of mine<{ serial_id: string; valid_from: string; valid_to: string | null }>("installed_assets")) out.push(a.valid_from, a.valid_to);
  for (const c of mine<{ serial_id: string; created_at: string; completed_at: string | null; checklist: { at?: string | null }[] }>("commissionings")) {
    out.push(c.created_at, c.completed_at, ...c.checklist.map((i) => i.at));
  }
  for (const l of mine<{ serial_id: string; created_at: string }>("ems_links")) out.push(l.created_at);
  return out.filter((s): s is string => typeof s === "string");
}

interface Clock {
  t: number;
  playing: boolean;
}

/** The replay trail: the whole history cut at the instant, nothing more to load, no scrolling. */
function useReplayTrail(serialId: string, full: Full, items: readonly HistoryItem[]): Trail {
  const [phase, setPhase] = useState<Phase | null>(null);
  const reveal = useCallback((p?: Phase | null) => void (p !== undefined && setPhase(p)), []);
  const anchor = useCallback(() => {}, []);
  const more = useCallback(() => {}, []);
  return useMemo<Trail>(
    () => ({
      serialId, items, loading: !full.done, error: full.error ? ({ message: full.error } as unknown as Trail["error"]) : null,
      hasMore: false, loadingMore: false, moreError: null, more, phase, setPhase, reveal, anchor,
    }),
    [serialId, items, full.done, full.error, more, phase, reveal, anchor],
  );
}

function Tag({ t, playing, tz }: { t: number; playing: boolean; tz: string | null }) {
  return (
    <div className="omega-asof-tag" data-replay-ignore role="status" aria-label="Replay time">
      <span className="omega-asof-dot" data-playing={playing || undefined} aria-hidden />
      Replay · as of {asOfLabel(t, tz)}
    </div>
  );
}

const isoOf = (t: number) => new Date(t).toISOString();

interface RootProps {
  serialId: string;
  params: ReplayParams;
  children: ReactNode;
  /** The tab is on screen: present mode hides the app's chrome only while it is. */
  active?: boolean;
}

/** Present mode from a tab's params (not just the boot URL): no sidebar or top bar while this tab shows. */
function usePresentChrome(on: boolean, scale: number) {
  useEffect(() => {
    if (!on || typeof document === "undefined") return;
    const d = document.documentElement;
    d.dataset.present = "1";
    d.style.setProperty("--present-zoom", String(scale));
    return () => {
      delete d.dataset.present;
      d.style.removeProperty("--present-zoom");
    };
  }, [on, scale]);
}

/** Keep cards tagged (and focused in present mode); returns the watcher so instant changes can arm pulses. */
function useWatch(root: { current: HTMLElement | null }, params: ReplayParams) {
  const watcher = useRef<Watch | null>(null);
  useEffect(() => {
    if (!root.current) return;
    const w = watch(root.current, { present: params.present, focus: params.focus });
    watcher.current = w;
    return () => w.stop();
  }, [root, params.present, params.focus]);
  return watcher;
}

/** ?present=1 alone: today's page (normal trail, no instant), laid out for a film. */
function PresentRoot({ serialId, params, children, active = true }: RootProps) {
  const root = useRef<HTMLDivElement | null>(null);
  useWatch(root, params);
  usePresentChrome(params.present && active, params.scale);
  return (
    <div className="omega-replay" ref={root} data-present={params.present || undefined}>
      <TrailProvider serialId={serialId}>{children}</TrailProvider>
    </div>
  );
}

/** A serial as of an instant (?asOf), replayed (?replay=1), or just presented (?present=1). */
export function ReplayRoot(props: RootProps) {
  useDisplayZone(props.params.tz);
  return props.params.asOf || props.params.replay ? <AsOfRoot {...props} /> : <PresentRoot {...props} />;
}

function AsOfRoot({ serialId, params, children, active = true }: RootProps) {
  const full = useFullHistory(serialId);
  const trace = useQuery<Trace>(tracePath(serialId), TREE_PARAMS, { types: GENEALOGY }).data;
  usePresentChrome(params.present && active, params.scale);
  const instants = useMemo(() => {
    const all = sourcesOf(serialId, full.items, trace);
    return instantsBetween(all, -Infinity, Infinity).map(Date.parse);
  }, [serialId, full.items, trace]);
  // With no from=, a replay starts at the unit's first real event (its first lot in), not at today.
  const oldest = full.items.length ? full.items[full.items.length - 1].at : null;
  const first = full.done && instants.length ? isoOf(instants[0]) : oldest;
  const span = useMemo(() => windowOf(params, first, Date.now()), [params, first]);
  const steps = useMemo(() => (params.steps.length ? params.steps : instantsBetween(instants.map(isoOf), span.start, span.end)), [params.steps, instants, span]);
  const stepMs = useMemo(() => steps.map(Date.parse), [steps]);

  const [clock, setClock] = useState<Clock>(() => ({ t: span.start, playing: false }));
  const ready = full.done;
  const at = effectiveAt(instants, clock.t);
  const items = useMemo(() => historyAsOf(full.items, at), [full.items, at]);
  const present = params.present;
  const playing = clock.playing;
  const asOf = useMemo<AsOf>(() => ({ serialId, at, all: full.items, items, ready, present, playing }), [serialId, at, full.items, items, ready, present, playing]);
  const trail = useReplayTrail(serialId, full, items);

  // The start moves until the history lands (it defaults to the first event); once, unless a recorder already sought.
  const sought = useRef(false);
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || sought.current) return;
    if (ready) placed.current = true;
    setClock((c) => ({ ...c, t: span.start }));
  }, [ready, span.start]);

  const root = useRef<HTMLDivElement | null>(null);
  const watcher = useWatch(root, params);
  useAutoplay(params, ready, setClock);
  useStepper(params, clock, stepMs, span.end, setClock);
  const api = useApi(params, { ready, clock, at, instants, steps, stepMs, span, watcher }, setClock, sought, active);
  useArm(watcher, at, ready);
  useEffect(() => {
    if (ready) api.rendered(isoOf(at));
  }, [api, at, ready]);

  return (
    <div className="omega-replay" ref={root} data-present={params.present || undefined} data-replay-ready={ready || undefined} data-as-of={isoOf(at)}>
      <AsOfContext.Provider value={asOf}>
        <TrailContext.Provider value={trail}>{children}</TrailContext.Provider>
      </AsOfContext.Provider>
      {params.tag && present && <Tag t={clock.t} playing={clock.playing} tz={params.tz} />}
    </div>
  );
}

type SetClock = (f: (c: Clock) => Clock) => void;

/** Arm the pulse inside the commit (a layout effect): a passive effect runs after the observer has already seen the DOM change. */
function useArm(watcher: { current: Watch | null }, at: number, ready: boolean) {
  const first = useRef(true);
  useLayoutEffect(() => {
    if (!ready) return;
    if (first.current) first.current = false;
    else watcher.current?.arm(PULSE_MS);
  }, [watcher, at, ready]);
}

/** Two frames: React has committed and the browser has painted. */
const painted = (f: () => void) => requestAnimationFrame(() => requestAnimationFrame(f));

function useAutoplay(params: ReplayParams, ready: boolean, setClock: SetClock) {
  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current || !params.replay || !params.autoplay) return;
    started.current = true;
    setClock((c) => ({ ...c, playing: true }));
  }, [ready, params.replay, params.autoplay, setClock]);
}

/** Step mode: dwell, then the next real instant. Speed mode: a continuous clock. Stops at the end. */
function useStepper(params: ReplayParams, clock: Clock, stepMs: readonly number[], end: number, setClock: SetClock) {
  const { playing, t } = clock;
  const speed = params.speed;
  useEffect(() => {
    if (!playing || speed) return;
    const i = lastAtOrBefore(stepMs, t) + 1;
    const id = setTimeout(() => setClock((c) => (i < stepMs.length ? { ...c, t: stepMs[i] } : { ...c, playing: false })), params.dwell);
    return () => clearTimeout(id);
  }, [playing, speed, t, stepMs, params.dwell, setClock]);
  useEffect(() => {
    if (!playing || !speed) return;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = (now - last) * speed;
      last = now;
      setClock((c) => (c.t + dt >= end ? { t: end, playing: false } : { ...c, t: c.t + dt }));
    }, TICK_MS);
    return () => clearInterval(id);
  }, [playing, speed, end, setClock]);
}

interface Snapshot {
  ready: boolean;
  clock: Clock;
  at: number;
  /** Every real instant (ms, ascending): `at` for any clock is derived from these, as the render does. */
  instants: readonly number[];
  steps: string[];
  stepMs: readonly number[];
  span: { start: number; end: number };
  watcher: { current: Watch | null };
}

/** window.__omegaReplay: deterministic control for a recorder. */
function useApi(params: ReplayParams, snap: Snapshot, setClock: SetClock, sought: { current: boolean }, active = true) {
  const cur = useRef(snap);
  cur.current = snap;
  const rendered = useRef<string | null>(null);
  const waiters = useRef<(() => void)[]>([]);
  const api = useMemo(() => {
    const state = (): ReplayState => {
      const s = cur.current;
      return {
        ready: s.ready, asOf: isoOf(s.clock.t), at: isoOf(effectiveAt(s.instants, s.clock.t)), renderedAt: rendered.current, playing: s.clock.playing,
        index: lastAtOrBefore(s.stepMs, s.clock.t), steps: s.steps, from: isoOf(s.span.start), to: isoOf(s.span.end),
        done: lastAtOrBefore(s.stepMs, s.clock.t) >= s.stepMs.length - 1, mode: params.speed ? "speed" : "step",
        changed: s.watcher.current?.changed() ?? [],
      };
    };
    const go = (t: number, playing?: boolean, moved = true) => {
      if (Number.isNaN(t)) return state();
      if (moved) sought.current = true;
      cur.current = { ...cur.current, clock: { t, playing: playing ?? cur.current.clock.playing } };
      setClock((c) => ({ t, playing: playing ?? c.playing }));
      return state();
    };
    const step = (d: 1 | -1) => {
      const s = cur.current;
      const i = lastAtOrBefore(s.stepMs, s.clock.t) + d;
      return i >= 0 && i < s.stepMs.length ? go(s.stepMs[i]) : state();
    };
    const out: ReplayApi & { rendered(iso: string): void } = {
      seek: (iso) => go(Date.parse(iso)),
      next: () => step(1),
      prev: () => step(-1),
      play: () => go(cur.current.clock.t, true, false),
      pause: () => go(cur.current.clock.t, false, false),
      state,
      settled: () => new Promise((res) => {
        const shown = () => cur.current.ready && rendered.current === state().at;
        const check = () => (shown() ? painted(() => (shown() ? res(state()) : check())) : void waiters.current.push(check));
        check();
      }),
      rendered: (iso) => {
        rendered.current = iso;
        waiters.current.splice(0).forEach((f) => f());
      },
    };
    return out;
  }, [params.speed, setClock, sought]);
  // Only the tab on screen answers a recorder: a hidden replay tab in the same session keeps its page but not the API.
  useEffect(() => {
    if (!active) return;
    window.__omegaReplay = api;
    return () => {
      if (window.__omegaReplay === api) delete window.__omegaReplay;
    };
  }, [api, active]);
  return api;
}
