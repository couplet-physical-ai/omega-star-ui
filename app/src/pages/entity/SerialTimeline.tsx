// A serial's timeline (OS 3.2): what happened, one line each, newest first, under day headings,
// the newest 8 then "Show all". A person is named when they change; a simulation, the place and
// the scenario sit in the hover. The time is the clock on that day (full time in the tooltip). A phase filter asks the
// server for just that phase's kinds, so "Build" on a soak-tested unit finds the build rows past
// hundreds of commissioning cycles. Earlier commissioning runs fold into one row per run.

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Check, ChevronRight, Link as LinkIcon } from "lucide-react";
import { useQuery, useTypeVersion, type HistoryItem, type Page } from "../../omega/data";
import { useCommissioningsAt, useItemsAt } from "../../omega/replay/context";
import { describeActor } from "../../ui/human";
import { whoOf } from "./history";
import { dedupeStatus, groupCycles, groupLabel, groupPassed, liveOf, rowsShown, spanText, type CycleGroup, type TimelineEntry } from "./cycles";
import type { PageRef } from "../../omega/types";
import { copyViewLink } from "../../shell/share";
import { entityTypeOf, words } from "./kinds";
import { PHASES, phaseKinds, phaseOf, statusOf, type Phase } from "./lifecycle";
import { EntityChip, Section } from "./parts";
import { useSerialCommissionings } from "./serial/role";
import { clock, dayHeading, dayKey, historyActor, historySaid, secs, utcTip } from "./serial/words";
import { HISTORY_TYPES, historyPath, itemKey, MORE_LIMIT, TrailProvider, useTrail, type Trail } from "./trail";
import "./serial/serial.css";

/** The fragment a timeline link carries; opening one lands at the top of the serial (no jump). */
export const TIMELINE_ANCHOR = "timeline";
/** The tab param a timeline link carries (`?section=timeline`): the frame scrolls to `[data-section]`. */
export const TIMELINE_PARAM = "section";

/** The page a "link to this timeline" opens: this record, its params, the stage shown, on the timeline. */
export function timelinePage(serialId: string, params: Readonly<Record<string, string>> | undefined, phase: Phase | null): PageRef {
  const keep = Object.fromEntries(Object.entries(params ?? {}).filter(([k, v]) => v !== "" && k !== "phase" && k !== TIMELINE_PARAM && !(k === "at" && v === TIMELINE_ANCHOR)));
  return { kind: "os.entity", params: { ...keep, type: "serial", id: serialId, [TIMELINE_PARAM]: TIMELINE_ANCHOR, ...(phase ? { phase } : {}) } };
}

const NO_TOOK: ReadonlyMap<string, string> = new Map();
/** Fold-heavy first pages load on until this many plain rows show… */
const MIN_ROWS = 12;
/** Rows shown before "Show all" (DESIGN §3c: history lists 8). */
const SHOW = 8;
/** …but at most this many extra pages on their own. */
const AUTO_PAGES = 3;
const DAY = 86400;
const YEAR = 365 * DAY;
/** [below this many seconds, count in units of, label] */
const SPANS: [number, number, string][] = [[3600, 60, "min"], [DAY, 3600, "h"], [7 * DAY, DAY, "d"], [30 * DAY, 7 * DAY, "wk"], [YEAR, 30 * DAY, "mo"]];

/** "3 h ago", "2 d ago", "5 wk ago". */
export function relative(iso: string, now = Date.now()): string {
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (Number.isNaN(s)) return "";
  if (s < 60) return "just now";
  for (const [below, unit, label] of SPANS) if (s < below) return `${Math.floor(s / unit)} ${label} ago`;
  return `${Math.floor(s / YEAR)} yr ago`;
}

/** A history row as a sentence ("Status -> in_transit" → "On the way to site"). */
export function titleOf(h: HistoryItem): string {
  const said = historySaid(h);
  if (said.text) return said.text;
  const status = statusOf(h);
  return status ? `Status changed to ${words(status).toLowerCase()}` : h.title;
}

/** Within this many ms a station's cycle-time measurement belongs to its step. */
const SAME_STEP_MS = 1500;

/**
 * Station cycle times ride on their step: "Shipping station passed · took 1 min 14 s" instead of a
 * second row per station. Measurements with limits (real tests) keep their own rows.
 */
export function foldCycleTimes(items: readonly HistoryItem[]): { items: HistoryItem[]; took: ReadonlyMap<string, string> } {
  const took = new Map<string, string>();
  const drop = new Set<number>();
  items.forEach((h, i) => {
    if (h.kind !== "measurement" || h.ref.code !== "station_cycle_time") return;
    const t = Date.parse(h.at);
    for (const j of [i + 1, i - 1, i + 2, i - 2]) {
      const s = items[j];
      if (!s || s.kind !== "step" || Math.abs(Date.parse(s.at) - t) > SAME_STEP_MS || took.has(itemKey(s))) continue;
      const v = Number(/(-?\d+(?:\.\d+)?)\s*s\b/.exec(h.title)?.[1]);
      if (!Number.isFinite(v)) return;
      took.set(itemKey(s), `took ${secs(v)}`);
      drop.add(i);
      return;
    }
  });
  return { items: items.filter((_, i) => !drop.has(i)), took };
}

/** Two records of one happening ("Installed on site" as a status and as the install) within this many ms read once. */
const SAME_EVENT_MS = 120_000;

/** Two rows tell one happening: the same words, or a status change ("Shipped") beside the row that says more ("Shipped to …"). */
const sameSaid = (a: HistoryItem, b: HistoryItem) => {
  const x = historySaid(a).text;
  const y = historySaid(b).text;
  if (x === y) return true;
  const [st, other] = a.kind === "status" ? [x, y] : b.kind === "status" ? [y, x] : ["", ""];
  return !!st && (a.kind !== "status" || b.kind !== "status") && other.startsWith(`${st} `);
};

/**
 * One site-EMS fact said many ways (the enrol event, its link, the checklist's "Enrolled with EMS"; the online event
 * and its check): each family reads once per moment, as "Joined the site EMS" and "Online in the site EMS".
 */
function emsFamily(h: HistoryItem): "enroll" | "online" | null {
  if (h.kind === "ems_enroll" || h.kind === "ems_linked" || h.kind === "ems_link_created") return "enroll";
  if (h.kind === "ems_online") return "online";
  if (h.kind !== "commission_item") return null;
  const c = `${h.ref?.code ?? ""} ${h.title}`.toUpperCase();
  return /\bEMS-ENROLL\b/.test(c) ? "enroll" : /\bEMS-ONLINE\b/.test(c) ? "online" : null;
}
const EMS_LEAD = { enroll: "ems_enroll", online: "ems_online" } as const;

/** Adjacent rows that say the same thing about the same moment read once (the one with more to show wins). */
export function dedupeSaid(items: readonly HistoryItem[]): HistoryItem[] {
  const out: HistoryItem[] = [];
  const richness = (h: HistoryItem) => (historySaid(h).detail ? 2 : 0) + (h.kind !== "status" ? 1 : 0);
  for (const h of items) {
    const fam = emsFamily(h);
    if (fam) {
      let j = out.length - 1;
      while (j >= 0 && Math.abs(Date.parse(out[j].at) - Date.parse(h.at)) <= SAME_EVENT_MS && emsFamily(out[j]) !== fam) j--;
      if (j >= 0 && emsFamily(out[j]) === fam && Math.abs(Date.parse(out[j].at) - Date.parse(h.at)) <= SAME_EVENT_MS) {
        if (h.kind === EMS_LEAD[fam] && out[j].kind !== EMS_LEAD[fam]) out[j] = h;
        continue;
      }
    }
    const prev = out[out.length - 1];
    if (prev && sameSaid(prev, h) && Math.abs(Date.parse(prev.at) - Date.parse(h.at)) <= SAME_EVENT_MS) {
      if (richness(h) > richness(prev)) out[out.length - 1] = h;
      continue;
    }
    out.push(h);
  }
  return out;
}

const actorKey = (h: HistoryItem) => {
  const a = historyActor(h);
  return a ? `${a.kind ?? ""}:${a.name ?? ""}:${a.onBehalfOf ?? a.on_behalf_of ?? ""}` : "";
};

/** Run numbers by commissioning id, oldest = 1. */
function useRunNumbers(serialId: string): ReadonlyMap<string, { n: number; of: number }> {
  const cxs = useCommissioningsAt(useSerialCommissionings(serialId), serialId);
  return useMemo(() => {
    const asc = [...cxs].reverse();
    return new Map(asc.map((c, i) => [c.id, { n: i + 1, of: asc.length }]));
  }, [cxs]);
}

/** The record an event touched, when it has a page and the sentence doesn't already say it. */
function RefChip({ h, self, runs }: { h: HistoryItem; self: string; runs: ReadonlyMap<string, { n: number; of: number }> }) {
  if (h.ref.id === self) return null;
  if (h.ref.kind === "commissioning") {
    if (h.kind !== "commissioning_created" && h.kind !== "commissioning_completed") return null;
    const r = runs.get(h.ref.id);
    // One run: the Checks section below opens it; several: which run this was.
    if (!r || r.of < 2) return null;
    return <EntityChip type="commissioning" id={h.ref.id} label={`Run ${r.n} of ${r.of}`} />;
  }
  if (h.ref.kind === "installed_asset") return <EntityChip type="installed_asset" id={h.ref.id} label="Installation record" />;
  const type = entityTypeOf(h.ref.kind);
  if (!type || type === "serial" || h.kind === "step" || h.kind === "measurement") return null;
  return <EntityChip type={type} id={h.ref.id} />;
}

/** `names` changes when people or agents do, so memoized rows pick up names that arrive later. */
const TimelineRow = memo(function TimelineRow({ h, self, runs, took, showWho = true }: { h: HistoryItem; self: string; names: number; runs: ReadonlyMap<string, { n: number; of: number }>; took?: string; showWho?: boolean }) {
  const said = historySaid(h);
  const actor = historyActor(h);
  // One line (DESIGN §1.4): where and how long, the simulation that wrote it and its scenario sit in the hover.
  const tip = [
    said.tip, said.detail, took, describeActor(actor ?? null).title, h.provenance?.scenario && `Scenario: ${h.provenance.scenario}`, h.provenance?.source && `Source: ${h.provenance.source}`,
  ].filter(Boolean).join("\n");
  const who = showWho ? whoOf(actor) : null;
  return (
    <li className="ent-event ent-tl">
      <span className="ent-event-dot" aria-hidden />
      <div className="ent-tl-what">
        <span className="ent-event-title" data-tone={said.tone} title={tip || undefined}>{said.text}</span>
        <RefChip h={h} self={self} runs={runs} />
        {who && <span className="ent-tl-who">{who}</span>}
      </div>
      <time className="ent-tl-when" dateTime={h.at} title={utcTip(h.at)}>
        <span>{clock(h.at)}</span>
      </time>
    </li>
  );
});

/** One shared actor across a run, else null. */
function sharedActor(items: readonly HistoryItem[]) {
  const first = historyActor(items[0]);
  return items.every((h) => { const a = historyActor(h); return a?.name === first?.name && a?.kind === first?.kind; }) ? first : null;
}

interface GroupProps {
  g: CycleGroup;
  self: string;
  names: number;
  open: boolean;
  /** The run reaches the last loaded row and older pages remain. */
  more: boolean;
  toggle(key: string): void;
  runs: ReadonlyMap<string, { n: number; of: number }>;
}

/** Earlier runs, folded: how many and whether they passed on one line (when and who in the hover); expands in place. */
const GroupRow = memo(function GroupRow({ g, self, names, open, more, toggle, runs }: GroupProps) {
  const who = sharedActor(g.items);
  const label = groupLabel(g, more);
  const span = spanText(g.oldest, g.newest);
  const passed = groupPassed(g);
  const flip = () => toggle(g.key);
  const tip = [span, `${g.items.length}${more ? "+" : ""} events`, who && describeActor(who).title].filter(Boolean).join(" · ");
  return (
    <li className="ent-event ent-tl ent-tl-group" data-open={open || undefined}>
      <span className="ent-event-dot" aria-hidden />
      <div className="ent-tl-what">
        <button type="button" className="ent-tl-fold" aria-expanded={open} onClick={flip} title={tip}>
          <ChevronRight size={14} className="ent-tl-chev" aria-hidden />
          <span className="ent-event-title">{label}</span>
        </button>
        {passed !== null && <span className={passed ? "es-ok ent-tl-who" : "es-bad ent-tl-who"}>{passed ? "All passed" : "Some failed"}</span>}
      </div>
      <time className="ent-tl-when" dateTime={g.newest} title={utcTip(g.newest)}>
        <span>{clock(g.newest)}</span>
      </time>
      {open && (
        <div className="ent-tl-sub">
          <ol className="ent-events ent-tl-list" aria-label={label}>
            {g.items.map((h) => <TimelineRow key={itemKey(h)} h={h} self={self} names={names} runs={runs} />)}
          </ol>
          <button type="button" className="btn ghost ent-tl-fold-end" aria-label="Collapse the earlier runs" onClick={flip}>Collapse</button>
        </div>
      )}
    </li>
  );
});

function PhaseChips({ present, phase, setPhase, count }: { present: ReadonlySet<Phase>; phase: Phase | null; setPhase(p: Phase | null): void; count: string | null }) {
  const shown = PHASES.filter((p) => present.has(p.id) || phase === p.id);
  if (shown.length < 2 && !phase) return null;
  return (
    <div className="ent-filter" role="group" aria-label="Show events from">
      <button type="button" className={`ent-f${!phase ? " on" : ""}`} aria-pressed={!phase} onClick={() => setPhase(null)}>All</button>
      {shown.map((p) => (
        <button key={p.id} type="button" className={`ent-f${phase === p.id ? " on" : ""}`} aria-pressed={phase === p.id} onClick={() => setPhase(phase === p.id ? null : p.id)}>
          {p.label}{phase === p.id && count !== null && <span>{count}</span>}
        </button>
      ))}
    </div>
  );
}

/** The shell's Copy link (same link, toast and server as ⌘⇧C), for this timeline and its stage. */
function CopyTrailLink({ serialId, params, phase }: { serialId: string; params?: Readonly<Record<string, string>>; phase: Phase | null }) {
  const [done, setDone] = useState(false);
  const copy = useCallback(() => {
    void copyViewLink({ page: timelinePage(serialId, params, phase) }).then((link) => {
      if (!link) return;
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    });
  }, [serialId, params, phase]);
  return (
    <button type="button" className="btn ghost icon ent-tl-copy" onClick={copy} title={done ? "Copied" : "Copy a link to this history"} aria-label="Copy a link to this history">
      {done ? <Check /> : <LinkIcon />}
    </button>
  );
}

function footer(t: Trail) {
  if (t.loadingMore) return <p className="ent-tl-foot muted" aria-busy="true">Loading older events…</p>;
  if (t.moreError) return <p className="ent-tl-foot bad">Couldn't load older events. <button type="button" className="btn ghost" onClick={t.more} title={t.moreError}>Try again</button></p>;
  if (!t.hasMore) return null;
  return (
    <p className="ent-tl-foot">
      <button type="button" className="btn" onClick={t.more}>Load older events</button>
    </p>
  );
}

/** A first screen of folded cycles loads older pages (a few, by itself) until the story shows. */
function useAutoMore(t: Trail, entries: readonly TimelineEntry[], active: boolean) {
  const spent = useRef(0);
  useEffect(() => void (spent.current = 0), [t.serialId]);
  const folded = entries.some((e) => e.type === "group");
  const short = rowsShown(entries) < MIN_ROWS || entries[entries.length - 1]?.type === "group";
  const want = active && folded && short && t.hasMore;
  const idle = !t.loading && !t.loadingMore && !t.moreError;
  const { more } = t;
  const loaded = t.items.length;
  useEffect(() => {
    if (!want || !idle || spent.current >= AUTO_PAGES) return;
    spent.current += 1;
    more();
  }, [want, idle, more, loaded]);
}

function useFolds() {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((key: string) => setOpen((s) => {
    const next = new Set(s);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);
  return { open, toggle };
}

/** Rows and folds under day headings (a fold sits under its newest row's day); the newest SHOW, then "Show all". */
function Entries({ t, entries, names, more, runs, took, all }: { t: Trail; entries: readonly TimelineEntry[]; names: number; more: boolean; runs: ReadonlyMap<string, { n: number; of: number }>; took: ReadonlyMap<string, string>; all: boolean }) {
  const { open, toggle } = useFolds();
  const last = entries.length - 1;
  const out: ReactElement[] = [];
  let day = "";
  // Who shows when it changes (a run of rows by the same actor names it once, on the newest).
  let who: string | null = null;
  (all ? entries : entries.slice(0, SHOW)).forEach((e, i) => {
    const at = e.type === "row" ? e.h.at : e.g.newest;
    const k = dayKey(at);
    if (k !== day) {
      day = k;
      who = null;
      out.push(<li key={`d:${k}:${i}`} className="es-tl-day" aria-hidden>{dayHeading(at)}</li>);
    }
    out.push(
      e.type === "row" ? (
        <TimelineRow key={itemKey(e.h)} h={e.h} self={t.serialId} names={names} runs={runs} took={took.get(itemKey(e.h))} showWho={actorKey(e.h) !== who} />
      ) : (
        <GroupRow key={`g:${e.g.key}`} g={e.g} self={t.serialId} names={names} open={open.has(e.g.key)} more={i === last && more} toggle={toggle} runs={runs} />
      ),
    );
    who = e.type === "row" ? actorKey(e.h) : null;
  });
  return <ol className="ent-events ent-tl-list">{out}</ol>;
}

/** The selected phase's rows straight from the server (its kinds only), so the filter isn't limited to what's loaded. */
function usePhaseRows(serialId: string, phase: Phase | null) {
  const kinds = phase ? phaseKinds(phase) : null;
  const q = useQuery<Page<HistoryItem>>(phase && kinds ? historyPath(serialId) : null, kinds ? { limit: MORE_LIMIT, kinds: kinds.join(",") } : undefined, { types: HISTORY_TYPES });
  const items = useItemsAt(q.data?.items, serialId);
  return { items: useMemo(() => (items && phase ? items.filter((h) => phaseOf(h) === phase) : undefined), [items, phase]), more: !!q.data?.next_cursor, loading: !q.data && q.loading, error: q.data ? null : q.error };
}

/** "This unit went through 35 commissioning runs (soak test). Latest: run 35, passed." */
function RunsNote({ serialId }: { serialId: string }) {
  const cxs = useCommissioningsAt(useSerialCommissionings(serialId), serialId);
  if (cxs.length < 3) return null;
  const latest = cxs[0];
  const how = latest.status === "complete" ? "passed" : latest.status === "failed" ? "failed" : "in progress";
  return <p className="es-tl-note">This unit went through <b>{cxs.length} commissioning runs</b> (a soak test). Latest: run {cxs.length}, {how}.</p>;
}

function TimelineView({ t, params }: { t: Trail; params?: Readonly<Record<string, string>> }) {
  // Names come from the mirror: follow people and agents as they load.
  const names = useTypeVersion("people") + useTypeVersion("agents") + useTypeVersion("sites") + useTypeVersion("functional_locations");
  const runs = useRunNumbers(t.serialId);
  const loaded = useItemsAt(t.items, t.serialId);
  const all = useMemo(() => dedupeStatus(loaded), [loaded]);
  const phased = usePhaseRows(t.serialId, t.phase);
  const raw = useMemo(() => (t.phase ? (phased.items ? dedupeStatus(phased.items) : null) : all), [t.phase, phased.items, all]);
  const folded = useMemo(() => (raw ? foldCycleTimes(dedupeSaid(raw)) : null), [raw]);
  const items = folded?.items ?? null;
  const live = useMemo(() => liveOf(all), [all]);
  const present = useMemo(() => new Set(all.map(phaseOf)), [all]);
  const entries = useMemo(() => (items ? groupCycles(items, live) : []), [items, live]);
  useAutoMore(t, entries, !t.phase);
  // The newest SHOW rows first (DESIGN §3c); a stage picked above shows all of its rows.
  const [showAll, setShowAll] = useState(false);
  const expanded = showAll || !!t.phase;
  // The badge counts the lines History shows (repeats and earlier runs folded), like "Show all N".
  const lines = useMemo(() => (t.phase ? groupCycles(foldCycleTimes(dedupeSaid(all)).items, live).length : entries.length), [t.phase, all, live, entries]);
  const total = `${lines}${t.hasMore ? "+" : ""}`;
  // The chip counts the rows it shows (after the same-moment repeats fold), not the raw records.
  const count = t.phase && items ? `${items.length}${phased.more ? "+" : ""}` : null;
  let body;
  if (t.loading) body = <div className="ent-loading" aria-busy="true" />;
  else if (!all.length) body = <p className={`ent-empty${t.error ? " bad" : ""}`}>{t.error ? "Couldn't load the timeline." : "Nothing has happened to this unit yet."}</p>;
  else
    body = (
      <>
        <RunsNote serialId={t.serialId} />
        <PhaseChips present={present} phase={t.phase} setPhase={t.setPhase} count={count} />
        {t.phase && phased.loading ? (
          <div className="ent-loading" aria-busy="true" />
        ) : t.phase && phased.error ? (
          <p className="ent-empty bad">Couldn't load these events.</p>
        ) : entries.length ? (
          <>
            <Entries t={t} entries={entries} names={names} more={!t.phase && t.hasMore} runs={runs} took={folded?.took ?? NO_TOOK} all={expanded} />
            {entries.length > SHOW && !t.phase && (
              <button type="button" className="btn ghost ent-more-btn" aria-expanded={expanded} onClick={() => setShowAll((v) => !v)}>
                {expanded ? "Show fewer" : `Show all ${entries.length}${t.hasMore ? "+" : ""}`}
              </button>
            )}
          </>
        ) : (
          <p className="ent-empty">Nothing recorded for {PHASES.find((p) => p.id === t.phase)?.label.toLowerCase() ?? "this stage"} yet.</p>
        )}
        {t.phase && phased.more && <p className="ent-tl-foot muted">Showing the newest {MORE_LIMIT}.</p>}
      </>
    );
  // History (DESIGN §3c): collapsed; a lifetime stage picked above opens it filtered to that stage.
  return (
    <Section
      title="History" id={TIMELINE_ANCHOR} card="timeline" className="ent-trail es-tl" sectionRef={t.anchor} openWhen={t.phase}
      count={!t.loading && all.length > 0 ? total : undefined} countLabel={`${total} lines`}
      aside={!t.loading && all.length > 0 ? <CopyTrailLink serialId={t.serialId} params={params} phase={t.phase} /> : undefined}
    >
      {body}
      {!t.loading && !t.phase && (expanded || entries.length <= SHOW) && footer(t)}
    </Section>
  );
}

function Standalone({ params }: { params?: Readonly<Record<string, string>> }) {
  const t = useTrail();
  return t ? <TimelineView t={t} params={params} /> : null;
}

/** The timeline; it shares the rail's trail when one is above it, else loads its own. */
export function SerialTimeline({ serialId, params }: { serialId: string; params?: Readonly<Record<string, string>> }) {
  const t = useTrail();
  if (t?.serialId === serialId) return <TimelineView t={t} params={params} />;
  return (
    <TrailProvider serialId={serialId}>
      <Standalone params={params} />
    </TrailProvider>
  );
}
