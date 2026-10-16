// A serial's audit trail (OS 3.2): who did what, when, newest first. Who is a person, or an agent
// (a "sim" badge for simulators); what is the event and the record it touched; when is relative
// and absolute. Filter by lifecycle phase; older pages load on the history cursor. Earlier
// commissioning cycles fold into one row per run, and identical status rows show once.

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, ChevronRight, Link as LinkIcon, Link2, QrCode, UserRound } from "lucide-react";
import { mirror, useOsStatus, useTypeVersion, type Agent, type HistoryItem, type Person } from "../../omega/data";
import { useNow } from "../../omega/replay/clock";
import { dedupeStatus, groupCycles, groupLabel, liveOf, rowsShown, spanText, type CycleGroup, type TimelineEntry } from "./cycles";
import { canonicalUrl, entityTypeOf, words } from "./kinds";
import { PHASES, phaseOf, statusOf, type Phase } from "./lifecycle";
import { EntityChip, when } from "./parts";
import { itemKey, TrailProvider, useTrail, type Trail } from "./trail";

/** The fragment a timeline link carries; opening one lands at the top of the serial (no jump). */
export const TIMELINE_ANCHOR = "timeline";

/** Fold-heavy first pages load on until this many plain rows show… */
const MIN_ROWS = 12;
/** …but at most this many extra pages on their own. */
const AUTO_PAGES = 3;
const DAY = 86400;
const YEAR = 365 * DAY;
/** [below this many seconds, count in units of, label] */
const SPANS: [number, number, string][] = [[3600, 60, "min"], [DAY, 3600, "h"], [7 * DAY, DAY, "d"], [30 * DAY, 7 * DAY, "wk"], [YEAR, 30 * DAY, "mo"]];

/** "3 h ago", "2 d ago", "5 wk ago": always relative (the absolute time sits beside it). */
export function relative(iso: string, now = Date.now()): string {
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (Number.isNaN(s)) return "";
  if (s < 60) return "just now";
  for (const [below, unit, label] of SPANS) if (s < below) return `${Math.floor(s / unit)} ${label} ago`;
  return `${Math.floor(s / YEAR)} yr ago`;
}

const sentence = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);

/** "Status -> in_transit" reads as the activity panel does: "Status changed to in transit". */
export function titleOf(h: HistoryItem): string {
  const status = statusOf(h);
  return status ? `Status changed to ${words(status).toLowerCase()}` : sentence(h.title);
}

export interface Who {
  kind: "person" | "agent" | "sim" | "system";
  name: string;
  /** The person an agent acted for. */
  forName: string | null;
}

const personName = (id: string | null | undefined) => {
  const p = mirror.row("people", id) as Person | null;
  return p ? p.name || p.email : null;
};

/** The row's actor, or (an older server) whoever its person_id / agent_id name in the mirror. */
export function whoOf(h: HistoryItem): Who {
  const a = h.actor;
  if (a) {
    const name = a.name || (a.kind === "system" ? "System" : a.kind === "sim" ? "Simulator" : "Someone");
    return { kind: a.kind, name, forName: a.on_behalf_of ?? null };
  }
  const agent = mirror.row("agents", h.agent_id) as Agent | null;
  const person = personName(h.person_id);
  if (agent) return { kind: agent.kind === "sim" ? "sim" : "agent", name: agent.name, forName: person };
  if (person) return { kind: "person", name: person, forName: null };
  return { kind: h.agent_id ? "agent" : h.person_id ? "person" : "system", name: h.agent_id || h.person_id ? "Someone" : "System", forName: null };
}

function WhoLabel({ who }: { who: Who }) {
  if (who.kind === "system") return <span className="ent-who sys">System</span>;
  const Icon = who.kind === "person" ? UserRound : Bot;
  return (
    <span className="ent-who">
      <Icon size={12} aria-hidden />
      <span className="ent-who-name">{who.name}</span>
      {who.kind === "sim" && <span className="ent-sim" title="A simulator recorded this">sim</span>}
      {who.forName && <span className="ent-who-for">for {who.forName}</span>}
    </span>
  );
}

const STATIC_ICONS: Record<string, typeof QrCode> = { provisioning: QrCode, ems_link: Link2 };

/** The record an event touched: an entity chip that opens it, or a plain chip for kinds without a page. */
function RefChip({ h, self }: { h: HistoryItem; self: string }) {
  if (h.ref.id === self) return null;
  const type = entityTypeOf(h.ref.kind);
  if (type) return <EntityChip type={type} id={h.ref.id} label={h.ref.code && h.ref.code.length <= 24 ? h.ref.code : undefined} />;
  if (!h.ref.code || h.ref.code === h.kind || h.ref.kind === "genealogy_event") return null;
  const Icon = STATIC_ICONS[h.ref.kind];
  return (
    <span className="ent-chip ent-chip-static" title={h.ref.title || h.ref.kind}>
      {Icon && <Icon size={13} aria-hidden />}
      <span className="ent-chip-code">{h.ref.code}</span>
    </span>
  );
}

function Provenance({ h }: { h: HistoryItem }) {
  const p = h.provenance;
  const text = p?.scenario || p?.source;
  if (!text) return null;
  const title = [p?.source && `Source: ${p.source}`, p?.scenario && `Scenario: ${p.scenario}`].filter(Boolean).join(" · ");
  return <span className="ent-prov" title={title}>{text}</span>;
}

/** `names` changes when people or agents do, so memoized rows pick up names that arrive later. */
const TimelineRow = memo(function TimelineRow({ h, self }: { h: HistoryItem; self: string; names: number }) {
  const at = when(h.at, true);
  const now = useNow();
  return (
    <li className="ent-event ent-tl">
      <span className="ent-event-dot" aria-hidden />
      <div className="ent-event-body">
        <div className="ent-tl-what">
          <span className="ent-event-title">{titleOf(h)}</span>
          <RefChip h={h} self={self} />
        </div>
        <div className="ent-event-meta">
          <WhoLabel who={whoOf(h)} />
          <Provenance h={h} />
        </div>
      </div>
      <time className="ent-tl-when" dateTime={h.at} title={at}>
        <span>{relative(h.at, now)}</span>
        <span className="ent-tl-abs">{at}</span>
      </time>
    </li>
  );
});

/** One shared actor / provenance across a run, else null. */
function sharedWho(items: readonly HistoryItem[]): Who | null {
  const first = whoOf(items[0]);
  return items.every((h) => { const w = whoOf(h); return w.kind === first.kind && w.name === first.name; }) ? first : null;
}
function sharedProv(items: readonly HistoryItem[]): string | null {
  const texts = new Set(items.map((h) => h.provenance?.scenario || h.provenance?.source).filter(Boolean));
  return texts.size === 1 ? ([...texts][0] as string) : null;
}

interface GroupProps {
  g: CycleGroup;
  self: string;
  names: number;
  open: boolean;
  /** The run reaches the last loaded row and older pages remain. */
  more: boolean;
  toggle(key: string): void;
}

/** Earlier cycles, folded: what, how many, who, when; expands in place. Memoized like rows (`names`). */
const GroupRow = memo(function GroupRow({ g, self, names, open, more, toggle }: GroupProps) {
  const who = sharedWho(g.items);
  const prov = sharedProv(g.items);
  const label = groupLabel(g, more);
  const span = spanText(g.oldest, g.newest);
  const flip = () => toggle(g.key);
  const now = useNow();
  return (
    <li className="ent-event ent-tl ent-tl-group" data-open={open || undefined}>
      <span className="ent-event-dot" aria-hidden />
      <div className="ent-event-body">
        <button type="button" className="ent-tl-fold" aria-expanded={open} onClick={flip}>
          <ChevronRight size={14} className="ent-tl-chev" aria-hidden />
          <span className="ent-event-title">{label}</span>{" "}
          <span className="ent-tl-span">· {span}</span>
        </button>
        <div className="ent-event-meta">
          <span className="ent-tl-n">{g.items.length}{more ? "+" : ""} events</span>
          {who && <WhoLabel who={who} />}
          {prov && <span className="ent-prov" title={prov}>{prov}</span>}
        </div>
      </div>
      <time className="ent-tl-when" dateTime={g.newest} title={span}>
        <span>{relative(g.newest, now)}</span>
      </time>
      {open && (
        <div className="ent-tl-sub">
          <ol className="ent-events ent-tl-list" aria-label={label}>
            {g.items.map((h) => <TimelineRow key={itemKey(h)} h={h} self={self} names={names} />)}
          </ol>
          <button type="button" className="btn ghost ent-tl-fold-end" aria-label="Collapse the earlier cycles" onClick={flip}>Collapse</button>
        </div>
      )}
    </li>
  );
});

function PhaseChips({ counts, total, phase, setPhase }: { counts: Map<Phase, number>; total: number; phase: Phase | null; setPhase(p: Phase | null): void }) {
  return (
    <div className="ent-filter" role="group" aria-label="Phase">
      <button type="button" className={`ent-f${!phase ? " on" : ""}`} aria-pressed={!phase} onClick={() => setPhase(null)}>
        All <span>{total}</span>
      </button>
      {PHASES.filter((p) => counts.get(p.id) || phase === p.id).map((p) => (
        <button key={p.id} type="button" className={`ent-f${phase === p.id ? " on" : ""}`} aria-pressed={phase === p.id} onClick={() => setPhase(phase === p.id ? null : p.id)}>
          {p.label} <span>{counts.get(p.id) ?? 0}</span>
        </button>
      ))}
    </div>
  );
}

function CopyTrailLink({ serialId }: { serialId: string }) {
  const serverUrl = useOsStatus().serverUrl;
  const [done, setDone] = useState(false);
  const url = `${canonicalUrl(serverUrl, "serial", serialId)}#${TIMELINE_ANCHOR}`;
  const copy = useCallback(() => {
    void navigator.clipboard?.writeText(url).then(() => {
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    });
  }, [url]);
  return (
    <button type="button" className="btn ghost icon ent-tl-copy" onClick={copy} title={done ? "Copied" : `Copy a link to this timeline (${url})`} aria-label="Copy a link to this timeline">
      {done ? <Check /> : <LinkIcon />}
    </button>
  );
}

function footer(t: Trail, shown: number) {
  if (t.loadingMore) return <p className="ent-tl-foot muted" aria-busy="true">Loading older events…</p>;
  if (t.moreError) return <p className="ent-tl-foot bad">Couldn't load older events: {t.moreError} <button type="button" className="btn ghost" onClick={t.more}>Retry</button></p>;
  if (!t.hasMore) return null;
  return (
    <p className="ent-tl-foot">
      <button type="button" className="btn" onClick={t.more}>Load older events</button>
      {t.phase && !shown && <span className="muted">None in this phase among the newest {t.items.length}.</span>}
    </p>
  );
}

/** A first screen of folded cycles loads older pages (a few, by itself) until the story shows. */
function useAutoMore(t: Trail, entries: readonly TimelineEntry[]) {
  const spent = useRef(0);
  useEffect(() => void (spent.current = 0), [t.serialId]);
  const folded = entries.some((e) => e.type === "group");
  const short = rowsShown(entries) < MIN_ROWS || entries[entries.length - 1]?.type === "group";
  const want = folded && short && t.hasMore;
  const idle = !t.loading && !t.loadingMore && !t.moreError;
  const { more } = t;
  // `loaded` too: a fast page can land in the same render that marked it busy.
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

function Entries({ t, entries, names }: { t: Trail; entries: readonly TimelineEntry[]; names: number }) {
  const { open, toggle } = useFolds();
  const last = entries.length - 1;
  return (
    <ol className="ent-events ent-tl-list">
      {entries.map((e, i) =>
        e.type === "row" ? (
          <TimelineRow key={itemKey(e.h)} h={e.h} self={t.serialId} names={names} />
        ) : (
          <GroupRow key={`g:${e.g.key}`} g={e.g} self={t.serialId} names={names} open={open.has(e.g.key)} more={i === last && t.hasMore} toggle={toggle} />
        ),
      )}
    </ol>
  );
}

function TimelineView({ t }: { t: Trail }) {
  // Names come from the mirror for older servers: follow people and agents as they load.
  const names = useTypeVersion("people") + useTypeVersion("agents");
  const items = useMemo(() => dedupeStatus(t.items), [t.items]);
  const live = useMemo(() => liveOf(items), [items]);
  const tagged = useMemo(() => items.map((h) => ({ h, phase: phaseOf(h) })), [items]);
  const counts = useMemo(() => {
    const m = new Map<Phase, number>();
    for (const { phase } of tagged) m.set(phase, (m.get(phase) ?? 0) + 1);
    return m;
  }, [tagged]);
  const entries = useMemo(() => groupCycles((t.phase ? tagged.filter((x) => x.phase === t.phase) : tagged).map((x) => x.h), live), [tagged, t.phase, live]);
  useAutoMore(t, entries);
  const total = `${items.length}${t.hasMore ? "+" : ""}`;
  let body;
  if (t.loading) body = <div className="ent-loading" aria-busy="true" />;
  else if (!items.length) body = <p className={`ent-empty${t.error ? " bad" : ""}`}>{t.error ? `Couldn't load: ${t.error.message}` : "No history yet."}</p>;
  else
    body = (
      <>
        <PhaseChips counts={counts} total={items.length} phase={t.phase} setPhase={t.setPhase} />
        {entries.length ? <Entries t={t} entries={entries} names={names} /> : !t.hasMore && <p className="ent-empty">Nothing in this phase.</p>}
      </>
    );
  return (
    <section className="ent-section ent-trail" ref={t.anchor} aria-label="Timeline">
      <header>
        <h2>Timeline</h2>
        {!t.loading && items.length > 0 && <span className="ent-count">{total}</span>}
        <span className="spacer" />
        <CopyTrailLink serialId={t.serialId} />
      </header>
      {body}
      {!t.loading && footer(t, entries.length)}
    </section>
  );
}

function Standalone() {
  const t = useTrail();
  return t ? <TimelineView t={t} /> : null;
}

/** The timeline; it shares the rail's trail when one is above it, else loads its own. */
export function SerialTimeline({ serialId }: { serialId: string }) {
  const t = useTrail();
  if (t?.serialId === serialId) return <TimelineView t={t} />;
  return (
    <TrailProvider serialId={serialId}>
      <Standalone />
    </TrailProvider>
  );
}
