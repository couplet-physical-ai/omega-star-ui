import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AlertTriangle, CircleCheck, ClipboardList, ExternalLink, Search, SlidersHorizontal, User, Wrench } from "lucide-react";
import type { PageProps } from "../types";
import { SignInGate, GateSkeleton } from "../../shell/SignInGate";
import { useOsStatus, useWrite, type OsError, type Site } from "../../omega/data";
import { Code, Empty, InlineConfirm, NoMatches, Problem, SavedNote, Segmented, SimBadge, SimNotice, Who, statusWord, type SegmentOption } from "../../ui/human";
import {
  actionLabel,
  actionRequest,
  actionsFor,
  ageWords,
  buildCards,
  buildLanes,
  COLUMN_LABEL,
  COLUMNS,
  dayOf,
  DISPOSITION_LABEL,
  dueWords,
  filterCards,
  isFiltered,
  NO_FILTER,
  siteIsSim,
  siteName,
  siteStatusWords,
  summarise,
  tuesdayPatch,
  type ActionExtra,
  type ActionId,
  type CardKind,
  type Column,
  type Filter,
  type Lane,
  type OpsCard,
  type SeverityFilter,
  type WriteReq,
} from "./board";
import { DispositionDialog } from "./DispositionDialog";
import { useOpsInput, useTuesdayStatus } from "./data";
import { normStatus, tuesdayWritable, TUESDAY_STATUS_LABEL } from "./tuesday";
import "./OpsBoard.css";

const CELL_CAP = 8;
/** New, In work and Planned get full columns; Done (last 30 days) is a count that opens under the row. */
const OPEN_COLUMNS: Column[] = COLUMNS.filter((c) => c !== "done");
const KIND_WORD: Record<CardKind, string> = { fault: "Fault", ncr: "NCR", tuesday: "Tuesday task" };
const KIND_PLURAL: Record<CardKind, string> = { fault: "Faults", ncr: "NCRs", tuesday: "Tuesday tasks" };
const SEVERITIES: [SeverityFilter, string][] = [["all", "Any severity"], ["major", "Major and up"], ["critical", "Critical only"]];
const KIND_ICON = { fault: AlertTriangle, ncr: ClipboardList, tuesday: CircleCheck };
const KIND_VALUES = ["all", "fault", "ncr", "tuesday"] as const;

/** Filters live in the tab params, so each board tab (and a shared link) keeps its own view. */
function filterOf(p: Record<string, string> | undefined): Filter {
  const kind = KIND_VALUES.some((k) => k === p?.kind) ? (p!.kind as Filter["kind"]) : "all";
  const severity = SEVERITIES.some(([s]) => s === p?.severity) ? (p!.severity as SeverityFilter) : "all";
  return { ...NO_FILTER, site: p?.site || "all", kind, severity, mine: p?.mine === "1", search: p?.q ?? "" };
}

/** The search box: typing is instant, the tab param (`q`, for links) follows 300 ms later. */
function useSearch(initial: string, setParams: PageProps["setParams"]) {
  const [q, setQ] = useState(initial);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const set = useCallback(
    (v: string) => {
      setQ(v);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setParams({ q: v }), 300);
    },
    [setParams],
  );
  return [q, set] as const;
}

export default function OpsBoard({ tab, setParams, open }: PageProps) {
  const params = tab.page.params;
  const filter = filterOf(params);
  const [search, setSearch] = useSearch(filter.search, setParams);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const input = useOpsInput();
  const status = useOsStatus();
  const me = useMemo(() => ({ email: status.account?.email ?? null, personId: status.account?.personId ?? null }), [status.account]);
  const now = useMemo(() => Date.now(), [input]);
  const all = useMemo(() => buildCards(input, me, now), [input, me, now]);
  const clear = () => {
    setSearch("");
    setParams({ kind: "", severity: "", mine: "", site: "", q: "", done: "" });
  };
  const live = { ...filter, search };
  const shown = [live.site !== "all", live.kind !== "all", live.severity !== "all", live.mine].filter(Boolean).length;
  return (
    <div className="page ops-board">
      <div className="toolbar ops-toolbar">
        <Wrench size={16} className="ops-ico" aria-hidden />
        <h1 className="title ops-title">O&amp;M board</h1>
        <div className="spacer" />
        <label className="ops-search">
          <Search aria-hidden />
          <input className="field" type="search" placeholder="Search cards" aria-label="Search cards" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <button type="button" className={`btn ghost ops-filters-btn${shown ? " on" : ""}`} aria-expanded={filtersOpen} aria-controls="ops-filters" onClick={() => setFiltersOpen((o) => !o)}>
          <SlidersHorizontal aria-hidden /><span className="ops-filters-word">Filters</span>{shown ? ` (${shown})` : ""}
        </button>
      </div>
      <SignInGate skeleton={<GateSkeleton rows={10} />}>
        <Board input={input} all={all} now={now} filter={live} params={params ?? {}} setParams={setParams} open={open} onClear={clear} filtersOpen={filtersOpen} />
      </SignInGate>
    </div>
  );
}

interface FilterBarProps {
  filter: Filter;
  sites: readonly Site[];
  counts: Record<CardKind | "all", number>;
  open: boolean;
  setParams: PageProps["setParams"];
}

/** Site, kind, severity and "My items": inline on a wide board, a panel under the toolbar when narrow. */
function FilterBar({ filter, sites, counts, open, setParams }: FilterBarProps) {
  const set = (p: Partial<Record<keyof Filter, string>>) => setParams(p as Record<string, string>);
  const kinds: SegmentOption<Filter["kind"]>[] = [
    { value: "all", label: "All", count: counts.all },
    ...(["fault", "ncr", "tuesday"] as const).map((k) => ({ value: k, label: KIND_PLURAL[k], count: counts[k] })),
  ];
  const named = [...sites].sort((a, b) => siteName(a).localeCompare(siteName(b)));
  return (
    <div id="ops-filters" className={`ops-filterbar${open ? " open" : ""}`} role="group" aria-label="Filters">
      <label className="ops-filter">
        <span>Site</span>
        <select className="field ops-site" value={filter.site} onChange={(e) => set({ site: e.target.value === "all" ? "" : e.target.value })}>
          <option value="all">All sites</option>
          {named.map((s) => (
            <option key={s.id} value={s.id} title={s.code}>{siteName(s)}</option>
          ))}
          <option value="none">Not tied to a site</option>
        </select>
      </label>
      <Segmented label="Kind" options={kinds} value={filter.kind} keepZero onChange={(kind) => set({ kind: kind === "all" ? "" : kind })} />
      <label className="ops-filter">
        <span>Severity</span>
        <select className="field" value={filter.severity} onChange={(e) => set({ severity: e.target.value === "all" ? "" : e.target.value })}>
          {SEVERITIES.map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </label>
      <MineToggle on={filter.mine} onToggle={() => set({ mine: filter.mine ? "" : "1" })} />
    </div>
  );
}

const MINE_TIP = "Tuesday tasks you own, and faults or NCRs you raised or last updated";

function MineToggle({ on, onToggle }: { on: boolean; onToggle(): void }) {
  return (
    <button type="button" className={`btn ops-mine${on ? " on" : ""}`} aria-pressed={on} title={MINE_TIP} onClick={onToggle}>
      <User aria-hidden /> My items
    </button>
  );
}

// ---------- writes: errors on the card that failed, "Saved · Undo" in its lane ----------

interface Flash {
  id: number;
  lane: string;
  text: string;
  undo?: () => void;
}
interface CardError {
  error: OsError;
  retry(): void;
}

const short = (t: string) => (t.length > 48 ? `${t.slice(0, 46).trimEnd()}…` : t);
const TUESDAY_TARGET_LABEL: Partial<Record<ActionId, string>> = { plan: "Not started", start: "In progress", block: "Blocked", finish: "Done" };

function doneText(card: OpsCard, a: ActionId, x: ActionExtra | undefined): string {
  const name = card.kind === "ncr" ? card.ref : `“${short(card.title)}”`;
  if (a === "ack") return `Acknowledged ${name}: it's now under In work.`;
  if (a === "close") return `Closed ${name}. It's under Done (last 30 days).`;
  if (a === "disposition") return `Decision saved for ${card.ref}${x?.disposition ? `: ${DISPOSITION_LABEL[x.disposition] ?? x.disposition}` : ""}.`;
  const to = TUESDAY_TARGET_LABEL[a];
  return to ? `${name} is now ${to}.` : "Saved.";
}

interface RunResult {
  ok: boolean;
  error?: OsError;
}

/** One write per click: its error stays on that card (with Retry); success says so in the lane, with Undo for Tuesday. */
function useBoardActions() {
  const { write } = useWrite();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, CardError>>({});
  const [flash, setFlash] = useState<Flash | null>(null);
  const seq = useRef(0);
  const send = useCallback(
    async (card: OpsCard, req: () => WriteReq, ok: () => void): Promise<RunResult> => {
      setBusy(card.key);
      setErrors(({ [card.key]: _gone, ...rest }) => rest);
      try {
        const r = req();
        await write(r.method, r.path, r.body, { optimistic: r.optimistic });
        ok();
        return { ok: true };
      } catch (e) {
        const error = e as OsError;
        setErrors((m) => ({ ...m, [card.key]: { error, retry: () => void send(card, req, ok) } }));
        return { ok: false, error };
      } finally {
        setBusy(null);
      }
    },
    [write],
  );
  const run = useCallback(
    (card: OpsCard, a: ActionId, extra?: ActionExtra): Promise<RunResult> => {
      const lane = card.siteId ?? "none";
      const was = card.tuesday ? normStatus(card.status) : null;
      const say = (text: string, undo?: () => void) => setFlash({ id: ++seq.current, lane, text, undo });
      const undo = card.tuesday && was ? () => void send(card, () => tuesdayPatch(card.tuesday!, { status: was }), () => say(`Undone: back to ${TUESDAY_STATUS_LABEL[was]}.`)) : undefined;
      return send(card, () => actionRequest(card, a, extra), () => say(doneText(card, a, extra), undo));
    },
    [send],
  );
  const dismiss = useCallback((key: string) => setErrors(({ [key]: _gone, ...rest }) => rest), []);
  const clearFlash = useCallback(() => setFlash(null), []);
  return { run, busy, errors, dismiss, flash, clearFlash };
}

// ---------- the board ----------

interface BoardProps {
  input: ReturnType<typeof useOpsInput>;
  all: OpsCard[];
  now: number;
  filter: Filter;
  params: Record<string, string>;
  setParams: PageProps["setParams"];
  open: PageProps["open"];
  onClear(): void;
  filtersOpen: boolean;
}

function kindCounts(cards: readonly OpsCard[], f: Filter): Record<CardKind | "all", number> {
  const base = filterCards(cards, { ...f, kind: "all" }).filter((c) => c.column !== "done");
  return { all: base.length, fault: base.filter((c) => c.kind === "fault").length, ncr: base.filter((c) => c.kind === "ncr").length, tuesday: base.filter((c) => c.kind === "tuesday").length };
}

function Board({ input, all, now, filter, params, setParams, open, onClear, filtersOpen }: BoardProps) {
  const tuesday = useTuesdayStatus(true);
  const writable = tuesdayWritable(tuesday);
  const visible = useMemo(() => filterCards(all, filter), [all, filter]);
  const lanes = useMemo(() => buildLanes(visible, input.sites, filter.site), [visible, input.sites, filter.site]);
  const summary = useMemo(() => summarise(all), [all]);
  const counts = useMemo(() => kindCounts(all, filter), [all, filter]);
  const actions = useBoardActions();
  const disposing = params.dispose ? (all.find((c) => c.kind === "ncr" && c.id === params.dispose) ?? null) : null;
  const onAction = useCallback((c: OpsCard, a: ActionId) => (a === "disposition" ? setParams({ dispose: c.id }) : void actions.run(c, a)), [actions.run, setParams]);
  const sim = useMemo(() => simCount(all, input.sites), [all, input.sites]);
  const body = useRef<HTMLDivElement>(null);
  const lit = useFocusCard(body, params.focus, all.length > 0);
  const ctx: CardCtx = {
    today: dayOf(now), now, writable, onAction, open, busy: actions.busy, errors: actions.errors, dismiss: actions.dismiss,
    showSim: sim.count > 0 && sim.count < sim.total, flash: actions.flash, clearFlash: actions.clearFlash,
    done: params.done || doneLaneOf(all, params.focus), toggleDone: (id: string) => setParams({ done: params.done === id ? "" : id }), lit,
  };
  return (
    <div className="ops-body" ref={body}>
      <p className="ops-lede">What needs attention at each site.</p>
      <FilterBar filter={filter} sites={input.sites} counts={counts} open={filtersOpen} setParams={setParams} />
      <SummaryStrip summary={summary} filter={filter} onClear={onClear} />
      <SimNotice count={sim.count} total={sim.total} noun="record" className="ops-simnote" />
      <TuesdayNote tuesday={tuesday} cards={all} filter={filter} open={open} />
      <Lanes lanes={lanes} all={all} filter={filter} hasSites={input.sites.length > 0} ctx={ctx} onClear={onClear} />
      {disposing && <DispositionDialog key={disposing.key} card={disposing} onClose={() => setParams({ dispose: "" })} onSubmit={(x) => actions.run(disposing, "disposition", x)} />}
    </div>
  );
}

/** A focused card that is already done opens its lane's Done list, so the link still lands on it. */
function doneLaneOf(all: readonly OpsCard[], focus: string | undefined): string {
  const c = focus ? all.find((x) => x.key === focus) : undefined;
  return c?.column === "done" ? (c.siteId ?? "none") : "";
}

/** Tab param `focus` = a card key ("fault:<id>", "ncr:<id>"): scroll to that card once and light it briefly. */
function useFocusCard(body: RefObject<HTMLDivElement | null>, focus: string | undefined, ready: boolean): string {
  const [lit, setLit] = useState("");
  useEffect(() => {
    const el = focus && ready ? body.current?.querySelector<HTMLElement>(`[data-card="${focus.replace(/"/g, "")}"]`) : null;
    if (!el || !focus) return;
    el.scrollIntoView?.({ block: "center", behavior: "smooth" });
    el.querySelector<HTMLElement>(".ops-card-title")?.focus({ preventScroll: true });
    setLit(focus);
    const t = setTimeout(() => setLit(""), 2400);
    return () => clearTimeout(t);
  }, [body, focus, ready]);
  return lit;
}

/** Made-up records on the board (cards, and the sites they sit at): marked once, at the top, when they all are. */
function simCount(cards: readonly OpsCard[], sites: readonly Site[]) {
  const live = cards.filter((c) => c.column !== "done");
  const items = [...live.map((c) => !!c.sim), ...sites.map(siteIsSim)];
  return { count: items.filter(Boolean).length, total: items.length };
}

const ONLY: Record<CardKind, string> = { fault: "faults", ncr: "NCRs", tuesday: "Tuesday tasks" };

/** Counts over the whole board, never just the filtered cards; a filter says so next to them. */
function SummaryStrip({ summary, filter, onClear }: { summary: ReturnType<typeof summarise>; filter: Filter; onClear(): void }) {
  const stat = (n: number, one: string, many: string, tone = "") => (
    <span className={`ops-stat${n > 0 && tone ? ` ${tone}` : ""}`}>
      <b className="num">{n}</b> {n === 1 ? one : many}
    </span>
  );
  const parts = [filter.kind !== "all" && `${ONLY[filter.kind]} only`, filter.severity !== "all" && SEVERITIES.find(([v]) => v === filter.severity)?.[1].toLowerCase(), filter.mine && "my items", filter.search.trim() && `matching “${filter.search.trim()}”`].filter(Boolean);
  return (
    <div className="ops-summary" aria-label="Open work on every site">
      {stat(summary.faults, "open fault", "open faults", "warn")}
      {stat(summary.critical, "critical", "critical", "bad")}
      {stat(summary.ncrs, "open NCR", "open NCRs", "warn")}
      <span className="ops-stat">
        <b className="num">{summary.planned}</b> {summary.planned === 1 ? "Tuesday task" : "Tuesday tasks"}
        {summary.overdue > 0 && <span className="ops-late"> ({summary.overdue} overdue)</span>}
      </span>
      {(parts.length > 0 || isFiltered(filter)) && (
        <span className="ops-showing">
          Showing {parts.join(", ") || "filtered cards"} ·{" "}
          <button type="button" className="ops-link" onClick={onClear}>Clear</button>
        </span>
      )}
    </div>
  );
}

/** Why Tuesday cards have no buttons, said once, and only when Tuesday cards are on the board. */
function TuesdayNote({ tuesday, cards, filter, open }: { tuesday: ReturnType<typeof useTuesdayStatus>; cards: readonly OpsCard[]; filter: Filter; open: PageProps["open"] }) {
  const any = cards.some((c) => c.kind === "tuesday") || filter.kind === "tuesday";
  if (!any) return null;
  if (!tuesday?.enabled) return <p className="ops-tnote">Tuesday isn't connected, so planned work can't show here.</p>;
  if (tuesday.identity === "delegated") return null;
  const url = tuesday.tuesday_web_url;
  return (
    <p className="ops-tnote">
      View only: change Tuesday tasks in Tuesday.{" "}
      {url && (
        <button type="button" className="ops-link" onClick={() => open({ kind: "app", params: { url } })}>
          Open Tuesday <ExternalLink aria-hidden />
        </button>
      )}
    </p>
  );
}

interface LanesProps {
  lanes: Lane[];
  all: readonly OpsCard[];
  filter: Filter;
  hasSites: boolean;
  ctx: CardCtx;
  onClear(): void;
}

const hasCards = (l: Lane) => COLUMNS.some((c) => l.columns[c].length > 0);
const hasOpen = (l: Lane) => OPEN_COLUMNS.some((c) => l.columns[c].length > 0);

/** The empty board in words: no data of that kind anywhere is not the same as a filter hiding it. */
function emptyState(all: readonly OpsCard[], f: Filter, onClear: () => void) {
  const open = all.filter((c) => c.column !== "done");
  if (f.kind !== "all" && !open.some((c) => c.kind === f.kind)) {
    const title = f.kind === "ncr" ? "No open NCRs at any site" : f.kind === "fault" ? "No open faults at any site" : "No Tuesday tasks are linked to a site yet";
    const body = f.kind === "tuesday" ? "Link a task from a site, fault or NCR page (Tuesday tasks › Link existing) and it shows here." : "When one is reported, it appears in its site's row under New.";
    return <Empty title={title} action={<button type="button" className="btn" onClick={onClear}>Show everything</button>}>{body}</Empty>;
  }
  return <NoMatches onClear={onClear} what="Nothing" />;
}

function Lanes({ lanes, all, filter, hasSites, ctx, onClear }: LanesProps) {
  const [showHealthy, setShowHealthy] = useState(false);
  if (!hasSites && !lanes.length) return <Empty title="No sites yet">Sites, faults and NCRs appear here as soon as they're recorded in Omega Star.</Empty>;
  const busy = lanes.filter(hasCards);
  const quiet = lanes.filter((l) => !hasCards(l));
  if (isFiltered(filter) && !busy.length) return emptyState(all, filter, onClear);
  const single = filter.site !== "all";
  const rows = single || showHealthy ? lanes : busy;
  return (
    <>
      {rows.length > 0 && (
        <div className="ops-grid" role="table" aria-label="O&M board: sites and their work by status">
          <div className="ops-grid-head" role="row">
            <span role="columnheader" className="ops-lane-col">Site</span>
            {OPEN_COLUMNS.map((c) => (
              <span role="columnheader" key={c}>{COLUMN_LABEL[c]}</span>
            ))}
            <span role="columnheader" className="ops-done-col" title={COLUMN_LABEL.done}>Done</span>
          </div>
          {rows.map((l) => (
            <LaneRow key={l.id} lane={l} ctx={ctx} />
          ))}
        </div>
      )}
      {!single && quiet.length > 0 && !isFiltered(filter) && <HealthySummary quiet={quiet} none={!busy.length} shown={showHealthy} onToggle={() => setShowHealthy((s) => !s)} />}
      {!single && isFiltered(filter) && quiet.length > 0 && <p className="ops-hidden muted">{quiet.length === 1 ? "1 site has" : `${quiet.length} sites have`} nothing matching these filters.</p>}
    </>
  );
}

/** Sites with nothing open, in one line, instead of a full empty row each. */
function HealthySummary({ quiet, none, shown, onToggle }: { quiet: Lane[]; none: boolean; shown: boolean; onToggle(): void }) {
  const names = quiet.map((l) => (l.site ? siteName(l.site) : "No site"));
  const n = quiet.length;
  const lead = none ? `Nothing open at any site. ${n === 1 ? "1 site is" : `All ${n} sites are`} quiet` : `${n === 1 ? "1 other site has" : `${n} other sites have`} nothing open`;
  return (
    <div className="ops-healthy" role="status">
      <CircleCheck aria-hidden className="ops-healthy-icon" />
      <span className="ops-healthy-text">
        {lead}: {names.join(" · ")}
      </span>
      <button type="button" className="btn ghost ops-healthy-btn" aria-expanded={shown} onClick={onToggle}>
        {shown ? "Hide quiet sites" : "Show them"}
      </button>
    </div>
  );
}

function LaneHead({ lane, ctx }: { lane: Lane; ctx: CardCtx }) {
  const s = lane.site;
  const tone = lane.worst ?? (lane.open ? "minor" : "ok");
  const late = lane.overdue;
  return (
    <div className="ops-lane-head" role="rowheader">
      <span className={`ops-health ${tone}`} aria-hidden />
      <div className="ops-lane-name">
        {s ? (
          <button type="button" className="ops-site-name" onClick={() => ctx.open({ kind: "os.entity", params: { type: "site", id: s.id } })}>
            {siteName(s)}
          </button>
        ) : (
          <span className="ops-site-name plain">Not tied to a site</span>
        )}
        {s && (siteName(s) !== s.code || (ctx.showSim && siteIsSim(s))) && (
          <span className="ops-site-code">
            {siteName(s) !== s.code && <Code value={s.code} truncate="middle" />}
            {ctx.showSim && siteIsSim(s) && <SimBadge compact />}
          </span>
        )}
        <span className="ops-lane-meta">
          {[s && siteStatusWords(s.status), lane.open ? `${lane.open} open` : "Nothing open"].filter(Boolean).join(" · ")}
          {late > 0 && <span className="ops-overdue"> · {late === 1 ? "1 task late" : `${late} tasks late`}</span>}
        </span>
      </div>
    </div>
  );
}

function LaneRow({ lane, ctx }: { lane: Lane; ctx: CardCtx }) {
  const done = lane.columns.done;
  const expanded = ctx.done === lane.id && done.length > 0;
  const flash = ctx.flash && ctx.flash.lane === lane.id ? ctx.flash : null;
  return (
    <div className={`ops-lane${hasOpen(lane) ? "" : " quiet"}`} role="row" aria-label={lane.site ? siteName(lane.site) : "Not tied to a site"}>
      <LaneHead lane={lane} ctx={ctx} />
      {OPEN_COLUMNS.map((c) => (
        <Cell key={c} column={c} cards={lane.columns[c]} ctx={ctx} />
      ))}
      <div className="ops-cell done-count" role="cell" data-label={COLUMN_LABEL.done}>
        {done.length > 0 ? (
          <button type="button" className={`btn ghost ops-done-btn${expanded ? " on" : ""}`} aria-expanded={expanded} onClick={() => ctx.toggleDone(lane.id)}>
            {done.length} done <span aria-hidden>{expanded ? "▾" : "›"}</span>
            <span className="ops-sr"> in the last 30 days</span>
          </button>
        ) : (
          <span className="ops-done-none" title="Nothing finished here in the last 30 days">—</span>
        )}
      </div>
      {expanded && (
        <div className="ops-done-row" role="cell" aria-label={COLUMN_LABEL.done}>
          <span className="ops-done-h">{COLUMN_LABEL.done}</span>
          <div className="ops-done-cards">
            {done.map((c) => (
              <Card key={c.key} card={c} ctx={ctx} />
            ))}
          </div>
        </div>
      )}
      {flash && (
        <div className="ops-flash" role="cell">
          <SavedNote key={flash.id} text={flash.text} onUndo={flash.undo} onDone={ctx.clearFlash} />
        </div>
      )}
    </div>
  );
}

function Cell({ column, cards, ctx }: { column: Column; cards: OpsCard[]; ctx: CardCtx }) {
  const [all, setAll] = useState(false);
  const shown = all ? cards : cards.slice(0, CELL_CAP);
  return (
    <div className={`ops-cell ${column}`} role="cell" aria-label={COLUMN_LABEL[column]} data-label={COLUMN_LABEL[column]}>
      {shown.map((c) => (
        <Card key={c.key} card={c} ctx={ctx} />
      ))}
      {cards.length > shown.length && (
        <button type="button" className="btn ghost ops-more" onClick={() => setAll(true)}>
          Show {cards.length - shown.length} more
        </button>
      )}
    </div>
  );
}

interface CardCtx {
  today: string;
  now: number;
  writable: boolean;
  onAction: ((c: OpsCard, a: ActionId) => void) | null;
  open: PageProps["open"];
  busy: string | null;
  errors: Record<string, CardError>;
  dismiss(key: string): void;
  /** Mark simulated cards and sites one by one (only when the board mixes real and made-up records). */
  showSim: boolean;
  flash: Flash | null;
  clearFlash(): void;
  /** The lane whose Done cards are open (tab param `done`). */
  done: string;
  toggleDone(id: string): void;
  /** The card a link just landed on (tab param `focus`), lit for a moment. */
  lit: string;
}

/** "Due tomorrow", "Overdue 3 days", "Open 24 h": when, in words. */
function whenText(card: OpsCard, ctx: CardCtx): { text: string; tone: string } {
  if (card.due) return { text: dueWords(card.due, ctx.today), tone: card.overdue ? "overdue" : "" };
  if (card.kind === "tuesday") return { text: "No due date", tone: "" };
  if (card.column === "done") return { text: "", tone: "" };
  return { text: ageWords(card.openedAt, ctx.now), tone: "" };
}

/** The title without the producer's "(simulated …)" tail: the Simulated mark says it once. */
/** "Drainage swale (sim)" → "Drainage swale"; "5 spot(s)" → "5 spots", "1 spot(s)" → "1 spot" (R3 P2 15, until the server pluralises). */
export const cardTitle = (t: string) =>
  (t.replace(/\s*\((?:sim|simulated|simulation)\b[^)]*\)\s*$/i, "").trim() || t).replace(/\b(\d+)\s+([A-Za-z]+)\(s\)/g, (_m, n: string, w: string) => `${n} ${n === "1" ? w : `${w}s`}`);

/**
 * A status pill that isn't a tab stop: a card already has its title, actions and owner to tab through
 * (R3 P2 14). Same words and tone as the kit's Status; the meaning is the hover title.
 */
function CardStatus({ entity, value, field, label, className }: { entity: string; value: string | null | undefined; field?: string; label?: string; className?: string }) {
  if (!value && !label) return null;
  const w = statusWord(entity, value ?? "", field);
  return (
    <span className={`pill h-status${w.tone !== "neutral" ? ` ${w.tone}` : ""}${className ? ` ${className}` : ""}`} title={w.meaning || undefined}>
      <span className="h-dot" aria-hidden />
      {label ?? w.label}
    </span>
  );
}

const Card = memo(function Card({ card, ctx }: { card: OpsCard; ctx: CardCtx }) {
  const Icon = KIND_ICON[card.kind];
  const w = whenText(card, ctx);
  const title = cardTitle(card.title);
  const go = () => card.open && ctx.open(card.open);
  const statusEntity = card.kind === "tuesday" ? "tuesday" : card.kind;
  return (
    <article className={`ops-card ${card.kind} sev-${card.severity ?? "none"}${card.column === "done" ? " done" : ""}${ctx.lit === card.key ? " is-focus" : ""}`} data-card={card.key}>
      <div className="ops-card-top">
        <span className="ops-kind"><Icon aria-hidden /> {KIND_WORD[card.kind]}</span>
        {card.severity && <CardStatus entity={card.kind === "ncr" ? "ncr" : "fault"} field="severity" value={card.severity} className="ops-sev" />}
        {ctx.showSim && card.sim && <SimBadge compact />}
      </div>
      <h3 className="ops-card-h">
        <button type="button" className="ops-card-title" title={card.title} onClick={go} disabled={!card.open}>
          {title}
          {card.kind === "tuesday" && <ExternalLink className="ops-ext" aria-label="opens in Tuesday" />}
        </button>
      </h3>
      {card.kind === "tuesday" && (card.tracks || card.board) && (
        <div className="ops-card-sub" title={[card.tracks, card.board].filter(Boolean).join(" · ")}>
          {[card.tracks, card.board].filter(Boolean).join(" · ")}
        </div>
      )}
      <div className="ops-card-meta">
        <CardStatus entity={statusEntity} value={card.status} label={card.statusLabel} />
        {w.text && <span className={`ops-when ${w.tone}`}>{w.text}</span>}
        {card.reporter && (
          <span className="ops-who" title={`${card.kind === "tuesday" ? "Owner" : "Reported by"}`}>
            <span className="ops-sr">{card.kind === "tuesday" ? "Owner: " : "Reported by: "}</span>
            <Who actor={card.reporter} compact />
          </span>
        )}
      </div>
      <CardActions card={card} ctx={ctx} />
    </article>
  );
});

function CardActions({ card, ctx }: { card: OpsCard; ctx: CardCtx }) {
  const acts = ctx.onAction ? actionsFor(card, ctx.writable) : [];
  const err = ctx.errors[card.key];
  if (!acts.length && !err) return null;
  const busy = ctx.busy === card.key;
  return (
    <>
      {acts.length > 0 && (
        <div className="ops-card-actions">
          {acts.map((a) =>
            a === "close" ? (
              <InlineConfirm
                key={a}
                label={actionLabel(card, a)}
                question={card.kind === "ncr" ? "Close this NCR? It moves to Done." : "Close this fault? It moves to Done."}
                confirmLabel={card.kind === "ncr" ? "Close NCR" : "Close fault"}
                busy={busy}
                className="ops-act"
                onConfirm={() => ctx.onAction?.(card, a)}
              />
            ) : (
              <button key={a} type="button" className="btn ops-act" disabled={busy} onClick={() => ctx.onAction?.(card, a)}>
                {actionLabel(card, a)}
              </button>
            ),
          )}
        </div>
      )}
      {err && (
        <div className="ops-card-error">
          <Problem error={err.error} writing what={card.kind === "ncr" ? "this NCR" : card.kind === "fault" ? "this fault" : "this task"} title="That change didn't go through" onRetry={err.retry} />
          <button type="button" className="btn ghost ops-err-dismiss" onClick={() => ctx.dismiss(card.key)}>Dismiss</button>
        </div>
      )}
    </>
  );
}

