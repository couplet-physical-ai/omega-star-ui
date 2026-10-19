// changewatch ("Activity"): what's changing in Omega Star right now, live (the audit log over a WebSocket),
// one line per change: "Wiring harness for P3 #0094 moved to Rack slot A7L · Manufacturing sim · 4 min ago".
// The strip says where things are changing (by area, and People) and filters; today is open, older days
// fold; a machine repeating itself folds into one run. A click selects a change and shows its details;
// Enter, ⌘-click or "Open" opens the record on that change. "Load older" pages back through all of
// history with the same filters. Filters, pause and the selection live in the tab's params (stage= is the strip).

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { LogIn } from "lucide-react";
import { when } from "../../ui/human";
import { Empty, ErrorLine, FlowPage, PageHeader, StageStrip, type Stage } from "../../ui/flow";
import { data, useOsStatus } from "../../omega/data";
import type { StreamState } from "../../omega/changewatch/stream";
import { listQuery, type ChangeEvent } from "../../omega/changewatch/types";
import { useOsGate } from "../../shell/SignInGate";
import { SignInCard } from "../../shell/SignInCard";
import { hostOf } from "../../shell/osFormat";
import type { PageProps } from "../types";
import { AREA_HINT, AREA_NAME, areaCounts, STAGE_KEYS, type StageKey } from "./area";
import { targetOf } from "./entities";
import { FeedList, type FeedListApi } from "./FeedList";
import { SharedNames } from "./Row";
import { FilterTools, filtersFromParams, filtersToParams, rememberedHide, rememberHide, stageOf, withStage } from "./Filters";
import { Drawer } from "./Drawer";
import { ConnectionPill, PauseButton, Shortcuts } from "./Header";
import {
  agoWords, facetsOf, filterEvents, flatten, foldRuns, groupEvents, isFiltered, isHuman, locate, matches, NO_FILTERS, pulseOf, pulseText, sharedUnitNames,
  type FlatRow, type ViewFilters,
} from "./model";
import { keyOf, serverFilters, type OlderState } from "./older";
import { openChange } from "./open";
import { useCwSession, useFeed, useOlder, useStreamState, type CwSession } from "./session";
import "./changewatch.css";

function useNow(ms: number, on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, on]);
  return now;
}

/** An element's width, kept current. */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number | null] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || null));
    ro.observe(el);
    setW(el.clientWidth || null);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const selectable = (r: FlatRow) => r.kind === "event" || r.kind === "child" || r.kind === "run" || r.kind === "day";
const evOf = (r: FlatRow | undefined) => (r && (r.kind === "event" || r.kind === "child") ? r.ev : null);
/** A row that folds: a burst with more than one change, a run, a day. */
const folds = (r: FlatRow | undefined) => !!r && (r.kind === "run" || r.kind === "day" || (r.kind === "event" && r.group.events.length > 1));
const isOpen = (r: FlatRow) => (r.kind === "day" ? r.open : r.kind === "run" || r.kind === "event" ? r.expanded : false);

/** Below this page width the details panel is a sheet over the list. */
const SHEET_PX = 1100;
/** A filtered view this short asks the server for older matches by itself (a few pages at most). */
const AUTO_MIN = 40;
const AUTO_PAGES = 3;
/** "Load older" keeps going until this many more match (or 5 pages). */
const LOAD_WANT = 50;

const TIP = "Every change written to Omega Star, newest first. Simulations write most of them.";

const viewKey = (p: Record<string, string>) => JSON.stringify(p);

/** Loads older pages for the view until enough match. */
async function loadMatching(session: CwSession, filters: ViewFilters, pages = 5) {
  const sf = serverFilters(filters);
  const key = keyOf(sf);
  const count = () => session.older.get(key).items.filter((e) => matches(e, filters)).length;
  const start = count();
  for (let i = 0; i < pages; i++) {
    const got = await session.older.load(sf, session.feed.oldest);
    if (!got || count() - start >= LOAD_WANT) return;
  }
}

export default function ChangeWatchPage(p: PageProps) {
  const { tab, setTitle, setParams } = p;
  const params = tab.page.params;
  const session = useCwSession(tab.id, {});
  const snap = useFeed(session.feed);
  useOlder(session);
  const st = useStreamState(session);
  const gate = useOsGate();
  const os = useOsStatus();
  const now = useNow(1000, p.visible);
  const tick = Math.floor(now / 30_000) * 30_000;

  const [filters, setFiltersState] = useState<ViewFilters>(() => filtersFromParams(params, rememberedHide()));
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  /** Days the person opened or closed; the rest follow the default (the newest open; all when filtered). */
  const [days, setDays] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [sel, setSel] = useState<string | null>(() => params?.sel || null);
  // A link that reopens this tab with another `?sel=` moves the one selection there (R1 #28).
  const linkSel = params?.sel || null;
  const lastLinkSel = useRef(linkSel);
  /** A linked selection to unfold (its run, its day) once its change has arrived. */
  const reveal = useRef<string | null>(linkSel);
  useEffect(() => {
    if (linkSel === lastLinkSel.current) return;
    lastLinkSel.current = linkSel;
    if (linkSel) {
      setSel(linkSel);
      reveal.current = linkSel;
    }
  }, [linkSel]);
  const [details, setDetails] = useState(() => params?.details === "1");
  const [keysOpen, setKeysOpen] = useState(false);
  const list = useRef<FeedListApi | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const search = useRef<HTMLInputElement | null>(null);
  const [pageRef, pageW] = useWidth<HTMLDivElement>();

  useEffect(() => void setTitle("Activity"), [setTitle]);
  // A paused tab stays paused across a restart.
  useEffect(() => {
    if (params?.paused === "1") session.feed.pause();
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  // View state lives in the tab's params, written a moment after typing stops.
  const persist = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Record<string, string>>({});
  const save = useCallback(
    (patch: Record<string, string>) => {
      pending.current = { ...pending.current, ...patch };
      if (persist.current) clearTimeout(persist.current);
      persist.current = setTimeout(() => {
        const out = pending.current;
        pending.current = {};
        setParams(out);
      }, 400);
    },
    [setParams],
  );
  useEffect(() => () => void (persist.current && clearTimeout(persist.current)), []);
  /** Views this page wrote that may still be landing in the tab (so they aren't read back as a link). */
  const ours = useRef(new Set<string>());
  const setFilters = useCallback(
    (f: ViewFilters) => {
      if (f.hideSims !== filters.hideSims) rememberHide(f.hideSims);
      setFiltersState(f);
      const out = filtersToParams(f);
      ours.current.add(viewKey(out));
      save(out);
    },
    [save, filters.hideSims],
  );
  // A link that reuses this tab with other filters (a Dashboard's "Activity", stage= / space=) shows them.
  const linked = viewKey(filtersToParams(filtersFromParams(params, filters.hideSims)));
  useEffect(() => {
    if (linked === viewKey(filtersToParams(filters))) return void ours.current.clear();
    if (ours.current.has(linked)) return;
    setFiltersState(filtersFromParams(params, filters.hideSims));
  }, [linked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => save({ sel: sel ?? "", details: details ? "1" : "" }), [sel, details, save]);

  // The window plus older pages for these filters (deduped: older ones sit below the window).
  const sf = useMemo(() => serverFilters(filters), [filters]);
  const key = keyOf(sf);
  const older: OlderState = session.older.get(key);
  const oldest = snap.events.length ? snap.events[snap.events.length - 1].seq : Infinity;
  const all = useMemo(() => {
    const extra = older.items.filter((e) => e.seq < oldest);
    return extra.length ? [...snap.events, ...extra] : snap.events;
  }, [snap.events, older.items, oldest]);
  const shown = useMemo(() => filterEvents(all, filters), [all, filters]);
  // The strip counts what the other filters leave (its own choice aside), so each stage says what a click shows.
  const stripCounts = useMemo(() => {
    const base = filters.area || filters.who === "humans" ? filterEvents(all, { ...filters, area: null, who: filters.who === "humans" ? "all" : filters.who }) : shown;
    return areaCounts(base, isHuman);
  }, [all, filters, shown]);
  // Same-number units in this feed get their run after the name (R5 F9); stable while the set is.
  const sharedKey = useMemo(() => [...sharedUnitNames(shown)].sort().join("|"), [shown]);
  const shared = useMemo(() => new Set(sharedKey ? sharedKey.split("|") : []), [sharedKey]);
  const groups = useMemo(() => groupEvents(shown), [shown]);
  // A search wants every match on its own line; otherwise a machine repeating itself is one run.
  const searching = filters.q.trim() !== "";
  const items = useMemo(() => (searching ? groups : foldRuns(groups)), [groups, searching]);
  const sheet = (pageW ?? 1400) < SHEET_PX;
  const signedOut = gate.state === "signed-out";
  const filtered = isFiltered(filters);
  const flat = useMemo(
    () => flatten(items, expanded, { gaps: snap.gaps, now: tick, days, allDays: filtered, more: all.length > 0 }),
    [items, expanded, snap.gaps, tick, days, filtered, all.length],
  );
  const facets = useMemo(() => facetsOf(all), [all]);
  const pulse = useMemo(() => pulseOf(snap.events, now), [snap.events, now]);

  // A linked selection inside a folded run or a closed day: unfold them once.
  useEffect(() => {
    const want = reveal.current;
    if (!want) return;
    if (flat.rows.some((r) => r.key === want)) return void (reveal.current = null);
    const at = locate(items, want);
    if (!at) return;
    reveal.current = null;
    if (at.run) setExpanded((s) => new Set([...s, at.run!, ...(want.includes(":") ? [at.group] : [])]));
    else if (want.includes(":")) setExpanded((s) => new Set([...s, at.group]));
    setDays((m) => new Map(m).set(at.day, true));
  }, [items, flat.rows]);

  // A filtered view with few matches looks further back by itself.
  const auto = useRef(new Map<string, number>());
  useEffect(() => {
    if (signedOut || st.status !== "live" || !filtered || shown.length >= AUTO_MIN) return;
    if (older.loading || older.error || (!older.more && older.cursor !== null)) return;
    const n = auto.current.get(key) ?? 0;
    if (n >= AUTO_PAGES) return;
    auto.current.set(key, n + 1);
    void session.older.load(sf, session.feed.oldest);
  }, [signedOut, st.status, filtered, shown.length, older, key, sf, session]);

  const toggle = useCallback((k: string) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  }, []);
  const rowsRef = useRef(flat.rows);
  rowsRef.current = flat.rows;
  /** Open or close a folding row (a day by its state on screen, so the default flips the right way). */
  const fold = useCallback(
    (k: string) => {
      const r = rowsRef.current.find((x) => x.key === k);
      if (r?.kind === "day") setDays((m) => new Map(m).set(k, !r.open));
      else toggle(k);
    },
    [toggle],
  );

  const openEvent = useCallback(
    (e: ChangeEvent) => {
      const t = targetOf(e);
      if (!t) return setDetails(true);
      void openChange(p.space.id, t.type, t.id, e.seq, p.open);
    },
    [p.space.id, p.open],
  );
  const onOpenRow = useCallback((row: FlatRow) => void (evOf(row) && openEvent(evOf(row)!)), [openEvent]);
  const canOpen = useCallback((row: FlatRow) => !!evOf(row) && !!targetOf(evOf(row)!), []);

  const onRowClick = useCallback(
    (row: FlatRow, e: MouseEvent) => {
      if (!selectable(row)) return;
      setSel(row.key);
      scroller.current?.focus({ preventScroll: true });
      if (row.kind === "run" || row.kind === "day") return fold(row.key);
      if (e.metaKey || e.ctrlKey) return openEvent(evOf(row)!);
      setDetails(true);
    },
    [openEvent, fold],
  );

  const onGap = useCallback(
    (row: FlatRow) => {
      if (row.kind !== "gap" || !row.missing) return;
      // Fill from the top of the hole down, so a hole bigger than one page stays a (smaller) gap row.
      const before = row.seq + row.missing + 1;
      const limit = Math.min(500, row.missing);
      void session.older.page(listQuery({ before, limit })).then((pg) => session.feed.add(pg.items, { backfill: true }), () => {});
    },
    [session],
  );

  const pickScenario = useCallback((s: string) => setFilters({ ...filters, scenario: filters.scenario === s ? null : s, hideSims: false }), [filters, setFilters]);
  const pauseToggle = () => {
    if (snap.paused) session.feed.resume();
    else session.feed.pause();
    save({ paused: snap.paused ? "" : "1" });
  };
  const resume = () => {
    if (!snap.paused) return;
    session.feed.resume();
    save({ paused: "" });
    list.current?.toTop();
  };
  const loadOlder = useCallback(() => void loadMatching(session, filters), [session, filters]);

  const move = (d: number) => {
    const rows = flat.rows;
    if (!rows.length) return;
    let i = sel ? rows.findIndex((r) => r.key === sel) : -1;
    if (i < 0 && d < 0) i = rows.length;
    let j = i;
    do j += d;
    while (j >= 0 && j < rows.length && !selectable(rows[j]));
    if (j < 0 || j >= rows.length) return;
    setSel(rows[j].key);
    list.current?.reveal(rows[j].key);
  };

  const selRow = sel ? flat.rows.find((r) => r.key === sel) : undefined;
  const lastEv = useRef<ChangeEvent | null>(null);
  if (evOf(selRow)) lastEv.current = evOf(selRow);
  const drawerEv = details && sel ? (evOf(selRow) ?? lastEv.current) : null;

  const closeDrawer = () => {
    setDetails(false);
    scroller.current?.focus({ preventScroll: true });
  };

  /** ← on a row: close it if it's open, else step out to what holds it (a burst, a run). */
  const collapse = (r: FlatRow) => {
    if (folds(r) && isOpen(r)) return fold(r.key);
    const parent = r.kind === "child" ? r.parent : r.kind === "event" ? r.parent : null;
    if (!parent) return;
    fold(parent);
    setSel(parent);
  };

  const onKey = (e: KeyboardEvent) => {
    if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    const ev = evOf(selRow);
    const act: Record<string, () => void> = {
      j: () => move(1), ArrowDown: () => move(1), k: () => move(-1), ArrowUp: () => move(-1),
      Enter: () => (ev ? openEvent(ev) : folds(selRow) && fold(selRow!.key)),
      " ": () => folds(selRow) && fold(selRow!.key),
      ArrowRight: () => folds(selRow) && !isOpen(selRow!) && fold(selRow!.key),
      ArrowLeft: () => selRow && collapse(selRow),
      i: () => ev && setDetails((x) => !x),
      p: pauseToggle,
      "/": () => search.current?.focus(),
      "?": () => setKeysOpen((x) => !x),
      Home: () => (list.current?.toTop(), flat.rows.find(selectable) && setSel(flat.rows.find(selectable)!.key)),
      Escape: () => (drawerEv ? closeDrawer() : setSel(null)),
    };
    const run = act[k];
    if (!run) return;
    e.preventDefault();
    run();
  };

  const host = hostOf(os.serverUrl) || (typeof location !== "undefined" ? location.host : "");
  // The pill's hover says when the last change came; the rates and people counts are gone with the old header.
  const pulseLine = snap.events.length || st.status === "live" ? (pulse.last === null ? pulseText(pulse, now) : `Last change ${agoWords(now - pulse.last)}`) : "";
  const pill = <ConnectionPill st={st} source={session.source} host={host} now={now} paused={snap.paused} buffered={snap.buffered} pulse={pulseLine} onRetry={() => session.stream.retry()} />;
  const oldestShown = all.length ? all[all.length - 1].at : null;
  const since = oldestShown ? when(oldestShown, { now: tick }).rel.replace(/^Today /, "") : "";

  const stages: Stage[] = STAGE_KEYS.map((k: StageKey) => ({
    key: k,
    label: AREA_NAME[k],
    count: k === "people" ? stripCounts.people : stripCounts.areas[k],
    hint: AREA_HINT[k],
    ...(k === "operations" ? { attention: stripCounts.faults, attentionLabel: stripCounts.faults === 1 ? "fault" : "faults", attentionTone: "bad" as const } : {}),
    ...(k === "deployment" ? { attention: stripCounts.failed, attentionLabel: "failed", attentionTone: "bad" as const } : {}),
  }));

  return (
    <FlowPage width="wide" className={`cw${sheet ? " sheet" : ""}`}>
      <div className="cw-frame" onKeyDown={onKey} ref={pageRef}>
        <PageHeader
          title="Activity"
          tip={TIP}
          badges={signedOut ? null : pill}
          actions={signedOut ? null : <PauseButton paused={snap.paused} onToggle={pauseToggle} />}
        />
        {signedOut ? (
          <SignedOut />
        ) : (
          <>
            <StageStrip
              stages={stages}
              value={stageOf(filters)}
              onSelect={(k) => setFilters(withStage(filters, k as StageKey | null))}
              label="Where changes happened"
              noun="change"
              noClear
              tools={<FilterTools f={filters} set={setFilters} facets={facets} search={search} end={<Shortcuts open={keysOpen} onOpenChange={setKeysOpen} />} />}
            />
            <div className="cw-body">
              <div className="cw-feed">
                <Body
                  st={st}
                  now={now}
                  total={all.length}
                  matching={shown.length}
                  filtered={filtered}
                  older={older}
                  since={since}
                  onClear={() => setFilters({ ...NO_FILTERS })}
                  onOlder={loadOlder}
                  onRetry={() => session.stream.retry()}
                  list={
                    <SharedNames.Provider value={shared}>
                      <FeedList
                        flat={flat}
                        selected={sel}
                        arrived={snap.arrived}
                        now={now}
                        tick={tick}
                        canOpen={canOpen}
                        onRowClick={onRowClick}
                        onOpen={onOpenRow}
                        onToggle={fold}
                        onGap={onGap}
                        api={list}
                        scroller={scroller}
                        label="Changes, newest first"
                        waiting={snap.paused && snap.buffered > 0 ? { n: snap.buffered, onShow: resume } : null}
                        more={<MoreRow st={older} since={since} filtered={filtered} onLoad={loadOlder} />}
                      />
                    </SharedNames.Provider>
                  }
                />
              </div>
              {drawerEv && sheet && <div className="cw-scrim" onClick={closeDrawer} aria-hidden />}
              {drawerEv && (
                <Drawer
                  e={drawerEv}
                  now={now}
                  sheet={sheet}
                  canOpen={!!targetOf(drawerEv)}
                  onOpen={() => openEvent(drawerEv)}
                  onClose={closeDrawer}
                  onScenario={pickScenario}
                  onSearch={(q) => setFilters({ ...filters, q })}
                />
              )}
            </div>
          </>
        )}
      </div>
    </FlowPage>
  );
}

function MoreRow({ st, since, filtered, onLoad }: { st: OlderState; since: string; filtered: boolean; onLoad(): void }) {
  if (st.loading) return <span className="cw-more-text">Loading older changes…</span>;
  if (st.error)
    return (
      <span className="cw-more-text">
        Couldn't load older changes
        <button type="button" className="btn ghost" onClick={onLoad}>
          Try again
        </button>
      </span>
    );
  if (!st.more && st.cursor !== null) return <span className="cw-more-text">That's the beginning of the history{filtered ? " for these filters" : ""}</span>;
  return (
    <span className="cw-more-text">
      {since ? `Since ${since}` : "Older changes"}
      <button type="button" className="btn ghost" onClick={onLoad}>
        Load older
      </button>
    </span>
  );
}

interface BodyProps {
  st: StreamState;
  now: number;
  total: number;
  /** Changes that pass the filters. */
  matching: number;
  filtered: boolean;
  older: OlderState;
  since: string;
  list: React.ReactNode;
  onClear(): void;
  onOlder(): void;
  onRetry(): void;
}

function Skeleton() {
  return (
    <div className="cw-skel" aria-busy aria-label="Loading changes">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="cw-skel-row">
          <span className="b t" />
          <span className="b l" style={{ width: `${58 - i * 6}%` }} />
          <span className="b r" />
        </div>
      ))}
    </div>
  );
}

function NoMatch({ older, since, onClear, onOlder }: Pick<BodyProps, "older" | "since" | "onClear" | "onOlder">) {
  const done = !older.more && older.cursor !== null;
  const text = older.loading ? "Looking further back…" : done ? "No matching changes in all of history" : `No matching changes${since ? ` since ${since}` : ""}`;
  return (
    <Empty
      className="cw-line"
      action={
        <span className="cw-line-actions">
          {!done && (
            <button type="button" className="btn" onClick={onOlder} disabled={older.loading}>
              Search older changes
            </button>
          )}
          <button type="button" className="btn ghost" onClick={onClear}>
            Clear filters
          </button>
        </span>
      }
    >
      {text}
    </Empty>
  );
}

function Body({ st, now, total, matching, filtered, older, since, list, onClear, onOlder, onRetry }: BodyProps) {
  if (total === 0 && st.status === "unavailable")
    return (
      <div title="The server has no /api/v1/changewatch/ws">
        <Empty className="cw-line">Live changes aren't available on this server yet · we'll keep checking</Empty>
      </div>
    );
  if (total === 0 && st.status === "unauthorized")
    return (
      <Empty
        className="cw-line"
        icon={LogIn}
        action={
          <button type="button" className="btn primary" onClick={() => void data.signIn().catch(() => {})}>
            Sign in again
          </button>
        }
      >
        Your sign-in has expired
      </Empty>
    );
  if (total === 0 && st.status === "offline")
    return (
      <div title={st.error ?? undefined}>
        <ErrorLine className="cw-line" onRetry={onRetry}>
          Can't reach Omega Star · {st.retryAt ? `retrying in ${Math.max(1, Math.ceil((st.retryAt - now) / 1000))} s` : "retrying"}
        </ErrorLine>
      </div>
    );
  if (total === 0 && st.status !== "live") return <Skeleton />;
  if (total === 0)
    return (
      <Empty className="cw-line" good>
        All quiet · changes show up here the moment they happen
      </Empty>
    );
  if (filtered && matching === 0) return <NoMatch older={older} since={since} onClear={onClear} onOlder={onOlder} />;
  return <>{list}</>;
}

function SignedOut() {
  return (
    <div className="cw-signedout">
      <div className="os-gate-card">
        <SignInCard lead="Sign in to see what's changing in Omega Star, live." />
      </div>
    </div>
  );
}

