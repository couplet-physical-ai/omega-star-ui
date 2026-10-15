import { memo, useCallback, useMemo, useState } from "react";
import type { KeyboardEvent } from "react";
import { AlertTriangle, CircleCheck, ClipboardList, ExternalLink, Search, User, Wrench } from "lucide-react";
import type { PageProps } from "../types";
import { useOsGate, SignInGate, GateSkeleton } from "../../shell/SignInGate";
import { useOsStatus, useWrite, type Site } from "../../omega/data";
import {
  actionLabel,
  actionRequest,
  actionsFor,
  buildCards,
  buildLanes,
  COLUMN_LABEL,
  COLUMNS,
  dayOf,
  filterCards,
  fmtAge,
  fmtDue,
  isFiltered,
  KIND_LABEL,
  NO_FILTER,
  summarise,
  type ActionExtra,
  type ActionId,
  type CardKind,
  type Column,
  type Filter,
  type Lane,
  type OpsCard,
  type SeverityFilter,
} from "./board";
import { DispositionDialog } from "./DispositionDialog";
import { useOpsInput, useTuesdayStatus } from "./data";
import { tuesdayWritable } from "./tuesday";
import "./OpsBoard.css";

const CELL_CAP = 8;
const KINDS: ["all" | CardKind, string][] = [["all", "All"], ["fault", "Faults"], ["ncr", "NCRs"], ["tuesday", "Tuesday"]];
const SEVERITIES: [SeverityFilter, string][] = [["all", "Any severity"], ["major", "Major and up"], ["critical", "Critical only"]];
const KIND_ICON = { fault: AlertTriangle, ncr: ClipboardList, tuesday: CircleCheck };

/** Filters live in the tab params, so each board tab keeps its own view. */
function filterOf(p: Record<string, string> | undefined): Filter {
  const kind = KINDS.some(([k]) => k === p?.kind) ? (p!.kind as Filter["kind"]) : "all";
  const severity = SEVERITIES.some(([s]) => s === p?.severity) ? (p!.severity as SeverityFilter) : "all";
  return { ...NO_FILTER, site: p?.site || "all", kind, severity, mine: p?.mine === "1" };
}

export default function OpsBoard({ tab, setParams, open }: PageProps) {
  const filter = filterOf(tab.page.params);
  const [search, setSearch] = useState("");
  const sample = useOsGate().state === "skipped";
  const input = useOpsInput(sample);
  const clear = () => {
    setSearch("");
    setParams({ kind: "", severity: "", mine: "", site: "" });
  };
  return (
    <div className="page ops-board">
      <Toolbar filter={filter} sites={input.sites} sample={sample} search={search} setSearch={setSearch} setParams={setParams} />
      <SignInGate skeleton={<GateSkeleton rows={10} />}>
        <Board input={input} filter={{ ...filter, search }} sample={sample} open={open} onClear={clear} />
      </SignInGate>
    </div>
  );
}

interface ToolbarProps {
  filter: Filter;
  sites: readonly Site[];
  sample: boolean;
  search: string;
  setSearch(s: string): void;
  setParams: PageProps["setParams"];
}

function Toolbar({ filter, sites, sample, search, setSearch, setParams }: ToolbarProps) {
  const set = (p: Partial<Record<keyof Filter, string>>) => setParams(p as Record<string, string>);
  return (
    <div className="toolbar ops-toolbar">
      <Wrench size={16} className="ops-ico" />
      <span className="title">O&amp;M board</span>
      <select className="field ops-site" aria-label="Site" value={filter.site} onChange={(e) => set({ site: e.target.value })}>
        <option value="all">All sites</option>
        {sites.map((s) => (
          <option key={s.id} value={s.id}>{`${s.code} · ${s.name}`}</option>
        ))}
        <option value="none">No site</option>
      </select>
      <Seg value={filter.kind} options={KINDS} label="Kind" onChange={(kind) => set({ kind })} />
      <select className="field" aria-label="Severity" value={filter.severity} onChange={(e) => set({ severity: e.target.value })}>
        {SEVERITIES.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
      <MineToggle on={filter.mine} onToggle={() => set({ mine: filter.mine ? "" : "1" })} />
      <label className="ops-search">
        <Search aria-hidden />
        <input className="field" placeholder="Filter cards" aria-label="Filter cards" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <div className="spacer" />
      {sample && <span className="pill accent">Sample data</span>}
    </div>
  );
}

const MINE_TIP = "Tuesday items you own, and faults and NCRs you last updated";

function MineToggle({ on, onToggle }: { on: boolean; onToggle(): void }) {
  const cls = on ? "btn ghost ops-mine on" : "btn ghost ops-mine";
  return (
    <button className={cls} aria-pressed={on} title={MINE_TIP} onClick={onToggle}>
      <User /> Mine
    </button>
  );
}

interface SegProps {
  value: string;
  options: [string, string][];
  label: string;
  onChange(v: string): void;
}

function Seg({ value, options, label, onChange }: SegProps) {
  return (
    <div className="ops-seg" role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} className={`btn ghost${value === v ? " on" : ""}`} aria-pressed={value === v} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

interface BoardProps {
  input: ReturnType<typeof useOpsInput>;
  filter: Filter;
  sample: boolean;
  open: PageProps["open"];
  onClear(): void;
}

function useBoardActions(sample: boolean) {
  const { write, retry, clearError, pending, error } = useWrite();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    (card: OpsCard, a: ActionId, extra?: ActionExtra) => {
      const req = actionRequest(card, a, extra);
      setBusy(card.key);
      write(req.method, req.path, req.body, { optimistic: req.optimistic })
        .catch(() => {})
        .finally(() => setBusy(null));
    },
    [write],
  );
  return { run: sample ? null : run, retry, clearError, pending, error, busy };
}

function Board({ input, filter, sample, open, onClear }: BoardProps) {
  const status = useOsStatus();
  const tuesday = useTuesdayStatus(!sample);
  const writable = !sample && tuesdayWritable(tuesday);
  const me = useMemo(() => ({ email: status.account?.email ?? null, personId: status.account?.personId ?? null }), [status.account]);
  const now = useMemo(() => Date.now(), [input]);
  const all = useMemo(() => buildCards(input, me, now), [input, me, now]);
  const visible = useMemo(() => filterCards(all, filter), [all, filter]);
  const lanes = useMemo(() => buildLanes(visible, input.sites, filter.site), [visible, input.sites, filter.site]);
  const summary = useMemo(() => summarise(visible), [visible]);
  const actions = useBoardActions(sample);
  const [disposing, setDisposing] = useState<OpsCard | null>(null);
  const onAction = useCallback(
    (c: OpsCard, a: ActionId) => (a === "disposition" ? setDisposing(c) : actions.run?.(c, a)),
    [actions.run],
  );
  const ctx: CardCtx = { today: dayOf(now), now, writable, onAction: actions.run ? onAction : null, open, busy: actions.busy };

  return (
    <div className="ops-body">
      {sample && <div className="ops-banner" role="note">Sample data: these sites, faults and Tuesday items are made up. Sign in to see the real board.</div>}
      {actions.error && <WriteError message={actions.error.message} onRetry={() => void actions.retry().catch(() => {})} onDismiss={actions.clearError} />}
      <SummaryStrip summary={summary} tuesday={tuesday} sample={sample} />
      <Lanes lanes={lanes} filtered={isFiltered(filter)} hasSites={input.sites.length > 0} ctx={ctx} onClear={onClear} />
      {disposing && (
        <DispositionDialog
          card={disposing}
          onClose={() => setDisposing(null)}
          onSubmit={(x) => {
            actions.run?.(disposing, "disposition", x);
            setDisposing(null);
          }}
        />
      )}
    </div>
  );
}

function WriteError({ message, onRetry, onDismiss }: { message: string; onRetry(): void; onDismiss(): void }) {
  return (
    <div className="ops-error" role="alert">
      <span>That change did not go through: {message}</span>
      <button className="btn" onClick={onRetry}>Retry</button>
      <button className="btn ghost" onClick={onDismiss}>Dismiss</button>
    </div>
  );
}

function tuesdayNote(t: ReturnType<typeof useTuesdayStatus>, sample: boolean): string | null {
  if (sample) return null;
  if (!t?.enabled) return "Tuesday not connected: planned work appears once the server links it";
  return t.identity === "delegated" ? null : "Tuesday is read-only here: status changes happen in Tuesday";
}

function SummaryStrip({ summary, tuesday, sample }: { summary: ReturnType<typeof summarise>; tuesday: ReturnType<typeof useTuesdayStatus>; sample: boolean }) {
  const note = tuesdayNote(tuesday, sample);
  const stat = (n: number, label: string, tone = "") => (
    <span className={`ops-stat ${n > 0 ? tone : ""}`}>
      <b className="num">{n}</b> {label}
    </span>
  );
  return (
    <div className="ops-summary">
      {stat(summary.faults, summary.faults === 1 ? "open fault" : "open faults", "warn")}
      {stat(summary.critical, "critical", "bad")}
      {stat(summary.ncrs, summary.ncrs === 1 ? "open NCR" : "open NCRs")}
      {stat(summary.planned, "planned or in work in Tuesday")}
      {stat(summary.overdue, "overdue", "bad")}
      {note && <span className="ops-note muted">{note}</span>}
    </div>
  );
}

interface LanesProps {
  lanes: Lane[];
  filtered: boolean;
  hasSites: boolean;
  ctx: CardCtx;
  onClear(): void;
}

function Lanes({ lanes, filtered, hasSites, ctx, onClear }: LanesProps) {
  const shown = filtered ? lanes.filter(hasCards) : lanes;
  const hidden = lanes.length - shown.length;
  if (!hasSites && !lanes.length) return <Empty title="No sites yet" body="Sites, faults and NCRs appear here as soon as they are recorded in Omegastar." />;
  if (!shown.length) return <Empty title="Nothing matches these filters" body="Try another site, kind or severity." action={<button className="btn" onClick={onClear}>Clear filters</button>} />;
  return (
    <div className="ops-grid" role="table" aria-label="O&M board">
      <div className="ops-grid-head" role="row">
        <span role="columnheader" className="ops-lane-col">Site</span>
        {COLUMNS.map((c) => (
          <span role="columnheader" key={c}>{COLUMN_LABEL[c]}</span>
        ))}
      </div>
      {shown.map((l) => (hasCards(l) ? <LaneRow key={l.id} lane={l} ctx={ctx} /> : <HealthyRow key={l.id} lane={l} />))}
      {hidden > 0 && <div className="ops-hidden muted">{hidden === 1 ? "1 site has" : `${hidden} sites have`} nothing matching these filters.</div>}
    </div>
  );
}

const hasCards = (l: Lane) => COLUMNS.some((c) => l.columns[c].length > 0);

function Empty({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="empty ops-empty">
      <h2>{title}</h2>
      <p>{body}</p>
      {action}
    </div>
  );
}

function LaneHead({ lane }: { lane: Lane }) {
  const s = lane.site;
  return (
    <div className="ops-lane-head" role="rowheader">
      <span className={`ops-health ${lane.worst ?? (lane.open ? "minor" : "ok")}`} aria-hidden />
      <div className="ops-lane-name">
        <span className="mono">{s?.code ?? "No site"}</span>
        <span className="muted">{s?.name ?? "Not tied to a site"}</span>
      </div>
      <div className="ops-lane-meta muted">
        {s && <span className="ops-site-status">{s.status}</span>}
        <span>{lane.open} open</span>
        {lane.overdue > 0 && <span className="ops-overdue">{lane.overdue} overdue</span>}
      </div>
    </div>
  );
}

function HealthyRow({ lane }: { lane: Lane }) {
  return (
    <div className="ops-lane healthy" role="row">
      <LaneHead lane={lane} />
      <div className="ops-healthy-note" role="cell">
        <CircleCheck aria-hidden /> Healthy: no open faults or NCRs, nothing planned in Tuesday.
      </div>
    </div>
  );
}

function LaneRow({ lane, ctx }: { lane: Lane; ctx: CardCtx }) {
  return (
    <div className="ops-lane" role="row" aria-label={lane.site?.code ?? "No site"}>
      <LaneHead lane={lane} />
      {COLUMNS.map((c) => (
        <Cell key={c} column={c} cards={lane.columns[c]} ctx={ctx} />
      ))}
    </div>
  );
}

function Cell({ column, cards, ctx }: { column: Column; cards: OpsCard[]; ctx: CardCtx }) {
  const [all, setAll] = useState(false);
  const shown = all ? cards : cards.slice(0, CELL_CAP);
  return (
    <div className={`ops-cell ${column}`} role="cell" aria-label={COLUMN_LABEL[column]}>
      {shown.map((c) => (
        <Card key={c.key} card={c} ctx={ctx} />
      ))}
      {cards.length > shown.length && (
        <button className="btn ghost ops-more" onClick={() => setAll(true)}>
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
}

function when(card: OpsCard, ctx: CardCtx): { text: string; tone: string } {
  if (card.due) return { text: `Due ${fmtDue(card.due, ctx.today)}`, tone: card.overdue ? "overdue" : "" };
  if (card.kind === "tuesday") return { text: "No due date", tone: "" };
  return { text: fmtAge(card.openedAt, ctx.now), tone: "" };
}

const Card = memo(function Card({ card, ctx }: { card: OpsCard; ctx: CardCtx }) {
  const Icon = KIND_ICON[card.kind];
  const w = when(card, ctx);
  const go = () => card.open && ctx.open(card.open);
  const onKey = (e: KeyboardEvent) => {
    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      go();
    }
  };
  return (
    <article
      className={`ops-card ${card.kind} sev-${card.severity ?? "none"}${card.column === "done" ? " done" : ""}`}
      tabIndex={0}
      role="button"
      aria-label={`${KIND_LABEL[card.kind]} ${card.ref}: ${card.title}`}
      data-card={card.key}
      onClick={go}
      onKeyDown={onKey}
    >
      <div className="ops-card-top">
        <span className="ops-kind"><Icon aria-hidden /> {KIND_LABEL[card.kind]}</span>
        <span className="mono ops-ref">{card.ref}</span>
        {card.severity && <span className={`ops-sev ${card.severity}`}>{card.severity}</span>}
        {card.kind === "tuesday" && <ExternalLink className="ops-ext" aria-label="Opens in Tuesday" />}
      </div>
      <div className="ops-card-title">{card.title}</div>
      <div className="ops-card-meta">
        <span className={`ops-status ${card.column}`}>{card.statusLabel}</span>
        {w.text && <span className={`ops-when ${w.tone}`}>{w.text}</span>}
        {card.owner && <span className="ops-owner" title="Owner, or who last updated it">{card.owner}</span>}
      </div>
      <CardActions card={card} ctx={ctx} />
    </article>
  );
});

function CardActions({ card, ctx }: { card: OpsCard; ctx: CardCtx }) {
  const acts = ctx.onAction ? actionsFor(card, ctx.writable) : [];
  if (!acts.length) return null;
  return (
    <div className="ops-card-actions">
      {acts.map((a) => (
        <button
          key={a}
          className="btn ghost"
          disabled={ctx.busy === card.key}
          onClick={(e) => {
            e.stopPropagation();
            ctx.onAction?.(card, a);
          }}
        >
          {actionLabel(card, a)}
        </button>
      ))}
    </div>
  );
}
