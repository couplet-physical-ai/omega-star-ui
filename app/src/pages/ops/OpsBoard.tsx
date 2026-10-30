// Faults & work (ops.board): what needs attention at each site, and who's on it. One kind at a time
// (Faults · NCRs · Tasks), its life as a stage strip, open work grouped by site, one line per item.
// Rules: ~/exowatt/reports/2026-10-19-omegastar-declutter/DESIGN.md §5 ops.board. Model: board.ts + stages.ts.

import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ExternalLink, Search, SlidersHorizontal, User, X } from "lucide-react";
import type { PageProps } from "../types";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { openOutside } from "../../shell/external";
import { navLabel } from "../../shell/nav";
import { useOsStatus, useWrite, type OsError, type Site } from "../../omega/data";
import { errorText, InlineConfirm, MenuButton, SavedNote, Segmented, type MenuItemDef, type SegmentOption } from "../../ui/human";
import { Badge, Empty, ErrorLine, FlowPage, Group, PageHeader, Row, StageStrip, StatusBadge, type Mix } from "../../ui/flow";
import {
  actionLabel,
  actionRequest,
  actionsFor,
  buildCards,
  dayOf,
  DISPOSITION_LABEL,
  dueWords,
  filterCards,
  NO_FILTER,
  siteIsSim,
  siteName,
  tuesdayPatch,
  type ActionExtra,
  type ActionId,
  type CardKind,
  type Filter,
  type OpenTarget,
  type OpsCard,
  type SeverityFilter,
  type WriteReq,
} from "./board";
import { DispositionDialog } from "./DispositionDialog";
import { useOpsInput, useTuesdayStatus } from "./data";
import {
  ago,
  isBlocked,
  isClosed,
  isSerious,
  kindCounts,
  kindFilter,
  lateWords,
  siteGroups,
  stageCounts,
  stageOf,
  STAGES,
  VIEW_HINT,
  VIEW_KINDS,
  VIEW_LABEL,
  viewCards,
  viewKind,
  viewStage,
  type SiteGroup,
} from "./stages";
import { normStatus, tuesdayWritable, TUESDAY_STATUS_LABEL } from "./tuesday";
import { TabChrome } from "../../platform/customize";
import { useTabs } from "../../platform/layout/hooks";
import { SectionList } from "../../platform/sections/SectionList";
import "./OpsBoard.css";

const SEVERITIES: [SeverityFilter, string][] = [["all", "Any severity"], ["major", "Major and up"], ["critical", "Critical only"]];
const NOUN: Record<CardKind, string> = { fault: "fault", ncr: "NCR", tuesday: "task" };
const MINE_TIP = "Tuesday tasks you own, and faults or NCRs you raised or last updated";
const PAGE = "page:ops.board";
/** The kind tabs (ids = the `kind` param), arranged by the layout. */
const TABS_AT = `${PAGE}/section:board`;
const TABS: readonly { id: CardKind; title: string }[] = VIEW_KINDS.map((k) => ({ id: k, title: VIEW_LABEL[k] }));
type Tab = (typeof TABS)[number];

/** The kind the link asks for, unless the layout hides it: then the first tab shown. */
export const shownKind = (want: CardKind, tabs: readonly Tab[]): CardKind => (tabs.length === 0 || tabs.some((t) => t.id === want) ? want : tabs[0].id);

/** Filters live in the tab params, so each tab (and a shared link) keeps its own view. */
function filterOf(p: Record<string, string> | undefined): Filter {
  const severity = SEVERITIES.some(([s]) => s === p?.severity) ? (p!.severity as SeverityFilter) : "all";
  return { ...NO_FILTER, site: p?.site || "all", severity, mine: p?.mine === "1", search: p?.q ?? "" };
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

/** Made-up records of the kind on screen (and their sites): all → one Sim badge in the header; some → per row; none shown → no badge. */
export function simMix(cards: readonly OpsCard[], sites: readonly Site[], kind: CardKind) {
  const live = cards.filter((c) => c.kind === kind && !isClosed(c));
  const at = new Set(live.map((c) => c.siteId));
  const items = [...live.map((c) => !!c.sim), ...sites.filter((s) => at.has(s.id)).map(siteIsSim)];
  const n = items.filter(Boolean).length;
  return { all: n > 0 && n === items.length, some: n > 0 && n < items.length };
}

const TIP = "Faults, quality issues (NCRs) and Tuesday tasks at each site. Closed ones stay listed for 30 days.";

export default function OpsBoard({ tab, space, setParams, open }: PageProps) {
  const params = tab.page.params ?? {};
  const filter = filterOf(params);
  const [search, setSearch] = useSearch(filter.search, setParams);
  const gate = useOsGate();
  const input = useOpsInput();
  const status = useOsStatus();
  const tuesday = useTuesdayStatus(gate.show);
  const me = useMemo(() => ({ email: status.account?.email ?? null, personId: status.account?.personId ?? null }), [status.account]);
  const now = useMemo(() => Date.now(), [input]);
  const all = useMemo(() => buildCards(input, me, now), [input, me, now]);
  const focus = params.focus ? (all.find((c) => c.key === params.focus) ?? null) : null;
  const tabs = useTabs(TABS_AT, TABS);
  const kind = shownKind(viewKind(params.kind, focus), tabs);
  const stage = viewStage(kind, params.stage, focus);
  const live: Filter = { ...filter, search };
  const sim = useMemo(() => simMix(all, input.sites, kind), [all, input.sites, kind]);
  const serious = all.filter((c) => c.kind === "fault" && !isClosed(c) && isSerious(c)).length;
  const readOnly = kind === "tuesday" && !!tuesday?.enabled && tuesday.identity !== "delegated";
  const url = tuesday?.tuesday_web_url;
  const tip =
    kind === "tuesday"
      ? `Tuesday tasks linked to each site, its units, faults or NCRs.${readOnly ? " Read-only here: change them in Tuesday." : ""}`
      : TIP;
  const toggleMine = () => setParams({ mine: filter.mine ? "" : "1" });
  return (
    <FlowPage className="ops-board">
      <PageHeader
        title={navLabel("ops.board", space?.id)}
        sim={gate.show && sim.all}
        tip={tip}
        badges={gate.show && serious > 0 ? <Badge tone="bad" count={serious} tip="Open faults that are major or critical">serious</Badge> : null}
        actions={
          <>
            <button type="button" className={`btn ops-mine${filter.mine ? " on" : ""}`} aria-pressed={filter.mine} title={MINE_TIP} onClick={toggleMine}>
              <User size={14} aria-hidden /> My items
            </button>
            {kind === "tuesday" && url && (
              <button type="button" className="btn" onClick={() => openOutside(url)}>
                Open Tuesday <ExternalLink size={13} aria-label="opens outside Omega Star" />
              </button>
            )}
          </>
        }
      />
      <SectionList
        address={PAGE}
        render={{
          board: () => (
            <SignInGate skeleton={<GateSkeleton rows={10} />}>
              <Board
                tabs={tabs}
                input={input}
                all={all}
                now={now}
                kind={kind}
                stage={stage}
                filter={live}
                search={search}
                setSearch={setSearch}
                params={params}
                setParams={setParams}
                open={open}
                tuesday={tuesday}
                showSim={sim.some}
              />
            </SignInGate>
          ),
        }}
      />
    </FlowPage>
  );
}

// ---------- writes: an error under the row that failed, "Saved · Undo" over the list ----------

interface Flash {
  id: number;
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
  const name = card.kind === "ncr" ? card.ref : `“${short(cardTitle(card.title))}”`;
  if (a === "ack") return `Acknowledged ${name}: it's now Being handled.`;
  if (a === "close") return `Closed ${name}.`;
  if (a === "disposition") return `Decision saved for ${card.ref}${x?.disposition ? `: ${DISPOSITION_LABEL[x.disposition] ?? x.disposition}` : ""}.`;
  const to = TUESDAY_TARGET_LABEL[a];
  return to ? `${name} is now ${to}.` : "Saved.";
}

interface RunResult {
  ok: boolean;
  error?: OsError;
}

/** One write per click: its error stays under that row (with Retry); success says so over the list, with Undo for Tuesday. */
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
      const was = card.tuesday ? normStatus(card.status) : null;
      const say = (text: string, undo?: () => void) => setFlash({ id: ++seq.current, text, undo });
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
  tabs: readonly Tab[];
  input: ReturnType<typeof useOpsInput>;
  all: OpsCard[];
  now: number;
  kind: CardKind;
  stage: string | null;
  filter: Filter;
  search: string;
  setSearch(v: string): void;
  params: Record<string, string>;
  setParams: PageProps["setParams"];
  open: PageProps["open"];
  tuesday: ReturnType<typeof useTuesdayStatus>;
  showSim: boolean;
}

function Board({ tabs, input, all, now, kind, stage, filter, search, setSearch, params, setParams, open, tuesday, showSim }: BoardProps) {
  const writable = tuesdayWritable(tuesday);
  const counts = useMemo(() => kindCounts(all, filter), [all, filter]);
  const stages = useMemo(() => stageCounts(filterCards(all, kindFilter(filter, kind)), kind), [all, kind, filter]);
  const shown = useMemo(() => viewCards(all, kind, filter, stage), [all, kind, filter, stage]);
  const groups = useMemo(() => siteGroups(shown, input.sites), [shown, input.sites]);
  const actions = useBoardActions();
  const disposing = params.dispose ? (all.find((c) => c.kind === "ncr" && c.id === params.dispose) ?? null) : null;
  const onAction = useCallback((c: OpsCard, a: ActionId) => (a === "disposition" ? setParams({ dispose: c.id }) : void actions.run(c, a)), [actions.run, setParams]);
  const body = useRef<HTMLDivElement>(null);
  const lit = useFocusCard(body, params.focus, shown.length > 0);
  const filtered = filter.site !== "all" || (kind !== "tuesday" && filter.severity !== "all") || filter.mine || filter.search.trim() !== "";
  const clear = () => {
    setSearch("");
    setParams({ severity: "", mine: "", site: "", q: "" });
  };
  const ctx: RowCtx = { today: dayOf(now), now, writable, onAction, open, busy: actions.busy, errors: actions.errors, dismiss: actions.dismiss, showSim, lit, stage };
  const label = tabs.find((t) => t.id === kind)?.title ?? VIEW_LABEL[kind];
  const kinds: SegmentOption<CardKind>[] = tabs.map((t) => ({ value: t.id, label: tabLabel(t), count: counts[t.id], hint: VIEW_HINT[t.id] }));
  return (
    <div className="ops-body" ref={body}>
      <Segmented label="Kind" className="ops-kinds" options={kinds} value={kind} keepZero onChange={(k) => setParams({ kind: k, stage: "", dispose: "" })} />
      <StageStrip
        label={`${label} by stage`}
        noun={NOUN[kind]}
        stages={stages.map((s) => ({ key: s.key, label: s.label, hint: s.hint, count: s.count, attention: s.attention, attentionLabel: s.attentionLabel, attentionTone: s.attentionTone }))}
        value={stage}
        onSelect={(k) => setParams({ stage: k ?? "" })}
        noClear
        tools={
          <div className="ops-tools">
            {stage && (
              <button type="button" className="btn ghost ops-showopen" onClick={() => setParams({ stage: "" })}>
                <X size={13} aria-hidden /> Show open
              </button>
            )}
            <label className="ops-search">
              <Search aria-hidden />
              <input type="search" className="field" placeholder={`Search ${label.toLowerCase()}`} aria-label={`Search ${label.toLowerCase()}`} value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <FilterMenu kind={kind} filter={filter} sites={input.sites} hasOrphans={all.some((c) => !c.siteId)} setParams={setParams} />
          </div>
        }
      />
      {actions.flash && (
        <div className="ops-flash">
          <SavedNote key={actions.flash.id} text={actions.flash.text} onUndo={actions.flash.undo} onDone={actions.clearFlash} />
        </div>
      )}
      <List kind={kind} groups={groups} all={all} stage={stage} filtered={filtered} hasSites={input.sites.length > 0} tuesday={tuesday} focus={params.focus} ctx={ctx} onClear={clear} />
      {disposing && <DispositionDialog key={disposing.key} card={disposing} onClose={() => setParams({ dispose: "" })} onSubmit={(x) => actions.run(disposing, "disposition", x)} />}
    </div>
  );
}

function tabLabel(t: Tab) {
  return (
    <TabChrome address={`${TABS_AT}/tab:${t.id}`} node={{ id: t.id, kind: "tab", title: t.title }}>
      {t.title}
    </TabChrome>
  );
}

/** Site, severity: one quiet menu (the strip is the status filter; search sits beside it). */
function FilterMenu({ kind, filter, sites, hasOrphans, setParams }: { kind: CardKind; filter: Filter; sites: readonly Site[]; hasOrphans: boolean; setParams: PageProps["setParams"] }) {
  const named = [...sites].sort((a, b) => siteName(a).localeCompare(siteName(b)));
  const site = (id: string, label: string, separator?: boolean): MenuItemDef => ({ key: `site:${id}`, label, checked: filter.site === id, separator, onSelect: () => setParams({ site: id === "all" ? "" : id }) });
  const items: MenuItemDef[] = [
    site("all", "All sites"),
    ...named.map((s) => site(s.id, siteName(s))),
    ...(hasOrphans ? [site("none", "Not tied to a site")] : []),
    ...(kind === "tuesday"
      ? []
      : SEVERITIES.map(([v, l], i): MenuItemDef => ({ key: `sev:${v}`, label: l, checked: filter.severity === v, separator: i === 0, onSelect: () => setParams({ severity: v === "all" ? "" : v }) }))),
  ];
  const on = (filter.site !== "all" ? 1 : 0) + (kind !== "tuesday" && filter.severity !== "all" ? 1 : 0);
  return (
    <MenuButton
      label={on ? `Filter, ${on} on` : "Filter"}
      menuLabel="Filter"
      buttonClass={`btn ghost ops-filter${on ? " on" : ""}`}
      align="end"
      button={
        <>
          <SlidersHorizontal size={14} aria-hidden /> Filter{on ? <Badge count={on} plain /> : null}
        </>
      }
      items={items}
    />
  );
}

/** Tab param `focus` = a card key ("fault:<id>", "ncr:<id>"): scroll to that row once and light it briefly. */
function useFocusCard(body: RefObject<HTMLDivElement | null>, focus: string | undefined, ready: boolean): string {
  const [lit, setLit] = useState("");
  useEffect(() => {
    const el = focus && ready ? body.current?.querySelector<HTMLElement>(`[data-card="${focus.replace(/"/g, "")}"]`) : null;
    if (!el || !focus) return;
    el.scrollIntoView?.({ block: "center", behavior: "smooth" });
    el.querySelector<HTMLElement>(".f-row")?.focus({ preventScroll: true });
    setLit(focus);
    const t = setTimeout(() => setLit(""), 2400);
    return () => clearTimeout(t);
  }, [body, focus, ready]);
  return lit;
}

interface ListProps {
  kind: CardKind;
  groups: SiteGroup[];
  all: readonly OpsCard[];
  stage: string | null;
  filtered: boolean;
  hasSites: boolean;
  tuesday: ReturnType<typeof useTuesdayStatus>;
  focus: string | undefined;
  ctx: RowCtx;
  onClear(): void;
}

const NONE_OPEN: Record<CardKind, string> = { fault: "No open faults at any site", ncr: "No open NCRs at any site", tuesday: "No open Tuesday tasks at any site" };

/** The empty list in one line: no data of that kind is not the same as a filter hiding it. */
function emptyLine({ kind, all, stage, filtered, hasSites, onClear }: ListProps) {
  if (!hasSites && !all.length) return <Empty>No sites yet. Faults and NCRs show here once they're recorded.</Empty>;
  if (filtered) return <Empty action={<button type="button" className="btn ghost" onClick={onClear}>Clear filters</button>}>Nothing matches these filters.</Empty>;
  if (stage) return <Empty>{STAGES[kind].find((s) => s.key === stage)!.empty}</Empty>;
  if (kind === "tuesday" && !all.some((c) => c.kind === "tuesday")) return <Empty>No Tuesday tasks are linked to a site yet.</Empty>;
  return <Empty good>{NONE_OPEN[kind]}</Empty>;
}

function List(p: ListProps) {
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const { groups, focus, ctx } = p;
  if (p.kind === "tuesday" && p.tuesday && !p.tuesday.enabled) return <Empty>Tuesday isn't connected, so planned work can't show here.</Empty>;
  if (!groups.length) return emptyLine(p);
  const anyAttention = groups.some((g) => g.attention);
  const focusSite = focus ? groups.find((g) => g.cards.some((c) => c.key === focus))?.id : undefined;
  const auto = (g: SiteGroup, i: number) => g.attention || g.id === focusSite || groups.length <= 2 || (!anyAttention && i === 0) || (p.filtered && groups.length <= 4);
  return (
    <div className="f-glist ops-list" role="region" aria-label={`${VIEW_LABEL[p.kind]} by site`}>
      {groups.map((g, i) => (
        <Group
          key={g.id}
          label={g.label}
          count={g.cards.length}
          mix={groupMix(g, p.kind)}
          badge={g.status ? <Badge plain tip="Where this site is in its life">{g.status}</Badge> : undefined}
          attention={g.attention}
          open={opened[g.id] ?? auto(g, i)}
          onOpenChange={(v) => setOpened((m) => ({ ...m, [g.id]: v }))}
        >
          <ul className="f-rows">
            {g.cards.map((c) => (
              <CardRow key={c.key} card={c} ctx={ctx} />
            ))}
          </ul>
          {g.site && (
            <button type="button" className="btn ghost f-rows-more ops-site-link" onClick={() => ctx.open({ kind: "os.entity", params: { type: "site", id: g.site!.id } })}>
              Open {g.label}
            </button>
          )}
        </Group>
      ))}
    </div>
  );
}

function groupMix(g: SiteGroup, kind: CardKind): Mix[] {
  if (kind === "tuesday") return [{ label: "blocked", count: g.blocked, tone: "bad" }, { label: "late", count: g.late, tone: "warn" }];
  return [{ label: "critical", count: g.critical, tone: "bad" }, { label: "major", count: g.major, tone: "warn" }];
}

// ---------- rows ----------

interface RowCtx {
  today: string;
  now: number;
  writable: boolean;
  onAction: ((c: OpsCard, a: ActionId) => void) | null;
  open: PageProps["open"];
  busy: string | null;
  errors: Record<string, CardError>;
  dismiss(key: string): void;
  /** Mark simulated rows one by one (only when the page mixes real and made-up records). */
  showSim: boolean;
  /** The row a link just landed on (tab param `focus`), lit for a moment. */
  lit: string;
  /** The picked stage (rows then skip saying it). */
  stage: string | null;
}

/** "Drainage swale (sim)" → "Drainage swale"; "5 spot(s)" → "5 spots", "1 spot(s)" → "1 spot" (R3 P2 15, until the server pluralises). */
export const cardTitle = (t: string) =>
  (t.replace(/\s*\((?:sim|simulated|simulation)\b[^)]*\)\s*$/i, "").trim() || t).replace(/\b(\d+)\s+([A-Za-z]+)\(s\)/g, (_m, n: string, w: string) => `${n} ${n === "1" ? w : `${w}s`}`);

const closedAt = (c: OpsCard) => Date.parse(c.fault?.closed_at ?? c.ncr?.closed_at ?? c.tuesday?.item.updated_at ?? "") || null;

/** One badge: severity for faults and NCRs; late / blocked (else the status, when no stage is picked) for tasks. */
function rowBadge(c: OpsCard, ctx: RowCtx) {
  if (c.kind !== "tuesday") return c.severity ? <StatusBadge entity={c.kind === "ncr" ? "ncr" : "fault"} field="severity" value={c.severity} plain /> : null;
  if (c.overdue && c.due) return <Badge tone="warn" plain>{lateWords(c.due, ctx.today)}</Badge>;
  if (isBlocked(c)) return <Badge tone="bad" plain>Blocked</Badge>;
  return ctx.stage ? null : <StatusBadge entity="tuesday" value={c.status} label={c.statusLabel} plain />;
}

/** One fact: how long ago (open), the stage when it isn't picked, the decision, or the due day. */
function rowFact(c: OpsCard, ctx: RowCtx): string {
  if (isClosed(c)) return c.kind === "tuesday" ? "Done" : `Closed ${ago(closedAt(c), ctx.now)}`;
  if (c.kind === "tuesday") return c.overdue ? (c.board ?? "") : c.due ? dueWords(c.due, ctx.today) : "No due date";
  if (c.kind === "ncr" && c.status === "dispositioned") return c.statusLabel;
  const st = stageOf(c);
  if (!ctx.stage && st && st !== STAGES[c.kind][0]) return st.label;
  return ago(c.openedAt, ctx.now);
}

/** Hover text: the code, the status and, for tasks, what it tracks. */
function rowHint(c: OpsCard): string {
  const parts = c.kind === "tuesday" ? [c.tracks, c.board, `${c.statusLabel} · ${c.owner}`, "Opens in Tuesday"] : [c.ref, c.statusLabel, c.title !== cardTitle(c.title) ? c.title : null];
  return parts.filter(Boolean).join(" · ");
}

function go(target: OpenTarget | null, open: PageProps["open"]) {
  if (!target) return;
  // Tuesday is its own Exowatt app: its items open outside Omega Star.
  if (target.kind === "app") openOutside(target.params.url);
  else open(target);
}

const CardRow = memo(function CardRow({ card, ctx }: { card: OpsCard; ctx: RowCtx }) {
  const err = ctx.errors[card.key];
  const title = cardTitle(card.title);
  const outside = card.open?.kind === "app";
  return (
    <li data-card={card.key} className={`ops-row${ctx.lit === card.key ? " is-focus" : ""}`}>
      <Row
        title={title}
        badge={rowBadge(card, ctx)}
        fact={rowFact(card, ctx)}
        sim={ctx.showSim && !!card.sim}
        hint={rowHint(card)}
        external={!!outside}
        onOpen={card.open ? () => go(card.open, ctx.open) : undefined}
        actions={<RowActions card={card} ctx={ctx} />}
      />
      {err && (
        <div className="ops-row-error">
          <ErrorLine error={err.error} onRetry={err.retry}>
            That change didn't go through: {errorText(err.error, { what: card.kind === "ncr" ? "this NCR" : card.kind === "fault" ? "this fault" : "this task", writing: true }).title.replace(/\.$/, "")}.
          </ErrorLine>
          <button type="button" className="btn ghost ops-err-dismiss" onClick={() => ctx.dismiss(card.key)}>Dismiss</button>
        </div>
      )}
    </li>
  );
});

function RowActions({ card, ctx }: { card: OpsCard; ctx: RowCtx }) {
  const acts = ctx.onAction ? actionsFor(card, ctx.writable) : [];
  if (!acts.length) return null;
  const busy = ctx.busy === card.key;
  return (
    <>
      {acts.map((a) =>
        a === "close" ? (
          <InlineConfirm
            key={a}
            label={actionLabel(card, a)}
            question={card.kind === "ncr" ? "Close this NCR?" : "Close this fault?"}
            confirmLabel={card.kind === "ncr" ? "Close NCR" : "Close fault"}
            busy={busy}
            className="ghost"
            onConfirm={() => ctx.onAction?.(card, a)}
          />
        ) : (
          <button key={a} type="button" className="btn ghost" disabled={busy} onClick={() => ctx.onAction?.(card, a)}>
            {actionLabel(card, a)}
          </button>
        ),
      )}
    </>
  );
}
