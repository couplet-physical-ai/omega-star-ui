// procurement.inbound, Inbound & receiving: what is arriving and what needs someone (receive it,
// inspect it, resolve a hold), by part name and the unit it is for. Opens on "Needs action"; lots
// group under their NetSuite PO when any has one. Receive / Release for use / Put on hold are
// optimistic and resumable; filters live in the tab's params.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, PackageCheck, RefreshCw, Search } from "lucide-react";
import { GateSkeleton, SignInGate, useOsGate, type OsGate } from "../../shell/SignInGate";
import { data, parseOsError, useLookup, useRow, useTable, type Lot, type LotStatus, type Part } from "../../omega/data";
import type { PageProps } from "../types";
import { Code, count, num, quantity, scenarioOf, SimBadge, Status, When } from "../../ui/human";
import { DataTable, type Column } from "./live/DataTable";
import { ErrorCard } from "./live/ErrorCard";
import { ExportMenu } from "./live/ExportMenu";
import { LiveStatus } from "./live/LiveStatus";
import { csvOf, entityPage } from "./live/format";
import { LotPanel } from "./inbound/LotPanel";
import { PoPanel } from "./inbound/PoPanel";
import {
  ACTION_VERB,
  ACTIONS,
  byStageView,
  CHIP_STAGES,
  countStages,
  EXPORT_WIDTHS,
  filterLots,
  groupByPo,
  inboundRows,
  lotWords,
  needsAction,
  NEEDS_ACTION,
  poTitle,
  STAGE_LABEL,
  STAGE_MEANING,
  suppliersOf,
  toTable,
  type LotAction,
  type OrdersRow,
  type PoGroup,
  type StageView,
} from "./inbound/model";
import { saveFile } from "./workbook/files";
import { encodeCsv, tableToXlsx } from "./workbook/xlsx";
import "./InventoryPage.css";
import "./InboundPage.css";

type Open = PageProps["open"];
type LotRow = Extract<OrdersRow, { kind: "lot" }>;
const lotOf = (r: OrdersRow) => (r as LotRow).lot;
const byId = (p: Part) => p.id;
const DOT: Record<LotStatus, string> = { expected: "pending", received: "info", quarantined: "warn", released: "ok", consumed: "", scrapped: "bad" };

interface PageFilter {
  q: string;
  supplier: string;
  stage: StageView;
  hideSim: boolean;
}

const STAGE_PARAM = new Set<string>(["action", "all", ...CHIP_STAGES]);
const filterOf = (p: Record<string, string>): PageFilter => ({
  q: p.q ?? "",
  supplier: p.supplier ?? "",
  stage: STAGE_PARAM.has(p.stage ?? "") ? (p.stage as StageView) : "action",
  hideSim: p.sim === "hide",
});
const paramsOf = (f: PageFilter) => ({ q: f.q, supplier: f.supplier, stage: f.stage === "action" ? "" : f.stage, sim: f.hideSim ? "hide" : "" });
const CLEAR: PageFilter = { q: "", supplier: "", stage: "action", hideSim: false };

function WhatCell({ lot, part, open }: { lot: Lot; part: Part | undefined; open: Open }) {
  const w = lotWords(lot, part);
  return (
    <span className="ord-what">
      <span className="ord-what-name">
        <button type="button" className="lt-link" title="Open the lot's own page (a lot is a batch of one part that arrived together)" onClick={(e) => (e.stopPropagation(), open(entityPage("lot", lot.id)))}>
          {w.name}
        </button>
        {w.unit && <span className="muted ord-unit">for {w.unit}</span>}
      </span>
      <span className="ord-what-sub">
        <Code value={lot.lot_code} truncate="middle" className="ord-code" />
        {w.sim && <SimBadge compact scenario={scenarioOf(lot) ?? scenarioOf(part)} />}
      </span>
    </span>
  );
}

function ArrivedCell({ lot, sim }: { lot: Lot; sim: boolean }) {
  if (!lot.received_at) return null;
  return <When ts={lot.received_at} sim={sim} />;
}

function RowAction({ lot, act, canWrite }: { lot: Lot; act: (lot: Lot, a: LotAction) => void; canWrite: boolean }) {
  const a = (ACTIONS[lot.status] ?? []).find((x) => x !== "quarantine");
  if (!a || !canWrite) return null;
  return (
    <button type="button" className="btn ord-row-act" onClick={(e) => (e.stopPropagation(), act(lot, a))}>
      {a === "release" ? "Release…" : `${ACTION_VERB[a]}…`}
    </button>
  );
}

interface ColOpts {
  open: Open;
  parts: Map<string, Part>;
  act: (lot: Lot, a: LotAction) => void;
  canWrite: boolean;
  supplier: boolean;
  narrow: "full" | "panel" | "compact";
}

function lotColumns({ open, parts, act, canWrite, supplier, narrow }: ColOpts): Column<OrdersRow>[] {
  const sim = (l: Lot) => lotWords(l, parts.get(l.part_id)).sim;
  const what: Column<OrdersRow> = { key: "what", label: "What arrived", width: "minmax(200px, 2.4fr)", cell: (r) => <WhatCell lot={lotOf(r)} part={parts.get(lotOf(r).part_id)} open={open} />, title: (r) => lotOf(r).lot_code };
  const status: Column<OrdersRow> = { key: "stage", label: "Status", width: "132px", cell: (r) => <Status entity="lot" value={lotOf(r).status} /> };
  if (narrow === "compact") return [what, status];
  const qty: Column<OrdersRow> = { key: "qty", label: "Qty", width: "64px", num: true, cell: (r) => quantity(Number(lotOf(r).qty_received)) };
  if (narrow === "panel") return [what, status, qty];
  const arrived: Column<OrdersRow> = { key: "received", label: "Arrived", width: "112px", cell: (r) => <ArrivedCell lot={lotOf(r)} sim={sim(lotOf(r))} /> };
  const sup: Column<OrdersRow> = { key: "supplier", label: "Supplier", width: "minmax(110px, 0.9fr)", cell: (r) => lotOf(r).supplier ?? "" };
  const action: Column<OrdersRow> = { key: "act", label: "", width: "112px", cell: (r) => <RowAction lot={lotOf(r)} act={act} canWrite={canWrite} /> };
  return [what, status, qty, arrived, ...(supplier ? [sup] : []), action];
}

function PoHeader({ g, collapsed, toggle }: { g: PoGroup; collapsed: boolean; toggle(): void }) {
  const label = g.po ? poTitle(g.po) : "Not linked to a NetSuite PO";
  return (
    <>
      <button type="button" className="btn icon ghost ord-chev" aria-label={collapsed ? `Expand ${label}` : `Collapse ${label}`} aria-expanded={!collapsed} onClick={(e) => (e.stopPropagation(), toggle())}>
        {collapsed ? <ChevronRight aria-hidden /> : <ChevronDown aria-hidden />}
      </button>
      <b className={"ord-po" + (g.po ? "" : " none")}>{label}</b>
      {g.po && g.suppliers.length > 0 && <span className="ord-sup">{g.suppliers.join(", ")}</span>}
      <span className="muted">{count(g.lots.length, "lot")}</span>
      <span className="ord-mix">
        {NEEDS_ACTION.filter((s) => g.counts[s]).map((s) => (
          <span key={s}>
            <span className={`lt-dot ${DOT[s]}`} /> {num(g.counts[s])} {STAGE_LABEL[s].toLowerCase()}
          </span>
        ))}
      </span>
      <span className="spacer" />
      {g.lastAt && <When ts={g.lastAt} prefix="updated" />}
    </>
  );
}

function useInboundView(filter: PageFilter, collapsed: Set<string>, keep: string | null) {
  const lots = useTable("lots");
  const parts = useLookup("parts", byId);
  const searched = useMemo(() => {
    const base = filterLots(lots, { q: filter.q, supplier: filter.supplier, stage: "" }, parts);
    return filter.hideSim ? base.filter((l) => !lotWords(l, parts.get(l.part_id)).sim) : base;
  }, [lots, filter.q, filter.supplier, filter.hideSim, parts]);
  const counts = useMemo(() => countStages(searched), [searched]);
  const shown = useMemo(() => byStageView(searched, filter.stage, keep), [searched, filter.stage, keep]);
  const groups = useMemo(() => groupByPo(shown), [shown]);
  const rows = useMemo(() => inboundRows(groups, collapsed), [groups, collapsed]);
  const suppliers = useMemo(() => suppliersOf(lots), [lots]);
  const shownSuppliers = useMemo(() => suppliersOf(shown).length, [shown]);
  const allGroups = useMemo(() => groupByPo(lots), [lots]);
  const simShare = useMemo(() => (lots.length ? lots.filter((l) => lotWords(l, parts.get(l.part_id)).sim).length / lots.length : 0), [lots, parts]);
  return { lots, parts, searched, counts, shown, groups, allGroups, rows, suppliers, shownSuppliers, simShare };
}

function useSelection(params: Record<string, string>, setParams: PageProps["setParams"]) {
  const [sel, setSel] = useState<string | null>(params.sel || null);
  const [action, setActionState] = useState<LotAction | null>(params.action && ["receive", "release", "quarantine"].includes(params.action) ? (params.action as LotAction) : null);
  const setAction = useCallback(
    (a: LotAction | null) => {
      setActionState(a);
      setParams({ action: a ?? "" });
    },
    [setParams],
  );
  const select = useCallback(
    (key: string | null, a: LotAction | null = null) => {
      setSel(key);
      setActionState(a);
      setParams({ sel: key ?? "", action: a ?? "" });
    },
    [setParams],
  );
  const isPo = !!sel?.startsWith("po:");
  return { sel, action, setAction, select, lotId: isPo ? null : sel, poKey: isPo ? sel : null };
}

function useCollapsed(initial: string | undefined, setParams: PageProps["setParams"]) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set((initial ?? "").split("|").filter(Boolean)));
  const toggle = useCallback(
    (key: string) =>
      setCollapsed((c) => {
        const next = c.has(key) ? new Set([...c].filter((k) => k !== key)) : new Set([...c, key]);
        setParams({ fold: [...next].join("|") });
        return next;
      }),
    [setParams],
  );
  return [collapsed, toggle] as const;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(1200);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 1200));
    ro.observe(el);
    setW(el.clientWidth || 1200);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const syncErrorOf = (g: OsGate) => (g.signedIn && g.status.online && g.status.error ? parseOsError(g.status.error) : null);

/** The next lot after `id` (wrapping) that still needs someone. */
function nextNeeding(rows: readonly OrdersRow[], id: string): string | null {
  const lots = rows.filter((r): r is LotRow => r.kind === "lot");
  const i = lots.findIndex((r) => r.lot.id === id);
  const order = [...lots.slice(i + 1), ...lots.slice(0, Math.max(0, i))];
  return order.find((r) => NEEDS_ACTION.includes(r.lot.status))?.lot.id ?? null;
}

export default function InboundPage({ tab, setParams, open }: PageProps) {
  const params = tab.page.params ?? {};
  const [filter, setFilterState] = useState<PageFilter>(() => filterOf(params));
  const setFilter = (f: PageFilter) => {
    setFilterState(f);
    setParams(paramsOf(f));
  };
  const [collapsed, toggle] = useCollapsed(params.fold, setParams);
  const s = useSelection(params, setParams);
  const v = useInboundView(filter, collapsed, s.lotId);
  const gate = useOsGate();
  const [rootRef, width] = useWidth();
  const selLot = useRow("lots", s.lotId);
  const selGroup = s.poKey ? v.allGroups.find((g) => g.po && `po:${g.key}` === s.poKey) : undefined;
  const { select } = s;
  const act = useCallback((lot: Lot, a: LotAction) => select(lot.id, a), [select]);
  const panel = !!(selLot || selGroup);
  const sheet = width < 900;
  const narrow = width < 640 ? "compact" : panel && !sheet ? "panel" : "full";
  const columns = useMemo(() => lotColumns({ open, parts: v.parts, act, canWrite: gate.signedIn, supplier: v.shownSuppliers > 1, narrow }), [open, v.parts, act, gate.signedIn, v.shownSuppliers, narrow]);
  const syncError = syncErrorOf(gate);
  const next = selLot ? nextNeeding(v.rows, selLot.id) : null;
  const grouped = v.groups.some((g) => g.po);
  const pickGroup = (g: PoGroup) => (g.po ? select(`po:${g.key}`) : toggle(g.key));

  return (
    <div className={"page ord" + (width < 640 ? " narrow" : "") + (narrow === "panel" ? " ord-panel-open" : "")} ref={rootRef}>
      <Toolbar lots={v.shown} parts={v.parts} gate={gate} syncError={!!syncError} />
      <SignInGate skeleton={<GateSkeleton rows={10} />}>
        <div className="ord-body">
          <Lede counts={v.counts} filter={filter} setFilter={setFilter} simShare={v.simShare} total={v.lots.length} />
          <Filters filter={filter} setFilter={setFilter} counts={v.counts} suppliers={v.suppliers} total={v.searched.length} />
          {syncError && <ErrorCard error={syncError} since={gate.status.lastSyncAt} onRetry={() => void data.syncNow()} />}
          <div className="lt-main">
            <DataTable
              label="Inbound lots"
              rows={v.rows}
              columns={columns}
              rowKey={(r) => r.key}
              selected={s.sel}
              onSelect={(r) => (r.kind === "lot" ? select(r.key) : pickGroup(r.group))}
              onOpen={(r) => (r.kind === "lot" ? open(entityPage("lot", r.lot.id)) : toggle(r.group.key))}
              groupRow={(r) => (r.kind === "po" ? <PoHeader g={r.group} collapsed={collapsed.has(r.group.key)} toggle={() => toggle(r.group.key)} /> : null)}
              rowClass={(r) => (r.kind === "lot" ? `ord-lotrow st-${r.lot.status}${grouped ? " in-group" : ""}` : "")}
              rowHeight={48}
              empty={<Empty total={v.lots.length} searched={v.searched.length} filter={filter} setFilter={setFilter} />}
            />
            {selLot && <LotPanel lot={selLot} action={s.action} setAction={s.setAction} open={open} onClose={() => select(null)} canWrite={gate.signedIn} onNext={next ? () => select(next) : undefined} sheet={sheet} />}
            {!selLot && selGroup && <PoPanel g={selGroup} parts={v.parts} onPick={(id) => select(id)} onClose={() => select(null)} onShowAll={() => (setFilter({ ...filter, q: selGroup.po ?? "", stage: "action" }), select(null))} sheet={sheet} />}
          </div>
          <Foot shown={v.shown.length} searched={v.searched.length} counts={v.counts} filter={filter} setFilter={setFilter} stale={!!syncError} />
        </div>
      </SignInGate>
    </div>
  );
}

function Toolbar({ lots, parts, gate, syncError }: { lots: Lot[]; parts: Map<string, Part>; gate: OsGate; syncError: boolean }) {
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const exportAs = async (ext: "xlsx" | "csv") => {
    const table = toTable(lots, parts);
    try {
      const name = `Inbound lots ${new Date().toISOString().slice(0, 10)}.${ext}`;
      const where = await saveFile(name, ext === "csv" ? encodeCsv(csvOf(table)) : tableToXlsx("Inbound lots", table, EXPORT_WIDTHS));
      if (where) setNote({ text: `Exported ${count(lots.length, "lot")} to ${where}` });
    } catch (e) {
      setNote({ text: `Couldn't export: ${e instanceof Error ? e.message : String(e)}`, bad: true });
    }
  };
  return (
    <div className="toolbar ord-toolbar">
      <PackageCheck className="ord-icon" aria-hidden />
      <h1 className="title ord-h1">Inbound &amp; receiving</h1>
      {note ? (
        <span className={"pill ord-note" + (note.bad ? " bad" : "")} role="status" title={note.text}>
          {note.text}
        </span>
      ) : (
        <LiveStatus gate={gate} error={syncError} />
      )}
      <div className="spacer" />
      {gate.signedIn && (
        <>
          <button className="btn ghost icon" title="Load the latest from Omega Star now" aria-label="Refresh from Omega Star" onClick={() => void data.syncNow()}>
            <RefreshCw className={gate.status.syncing ? "lt-spin" : undefined} />
          </button>
          <ExportMenu
            title="The lots in this view"
            items={[
              { label: "Spreadsheet (.xlsx)", run: () => void exportAs("xlsx") },
              { label: "CSV (.csv)", run: () => void exportAs("csv") },
            ]}
          />
        </>
      )}
    </div>
  );
}

interface LedeProps {
  counts: Record<LotStatus, number>;
  filter: PageFilter;
  setFilter(f: PageFilter): void;
  simShare: number;
  total: number;
}

/** "2 lots waiting for inspection · 1 on hold · 3 expected": each clause picks its chip. */
function Lede({ counts, filter, setFilter, simShare, total }: LedeProps) {
  const open: [StageView, string][] = [
    ["received", `${count(counts.received, "lot")} waiting for inspection`],
    ["quarantined", `${num(counts.quarantined)} on hold`],
    ["expected", `${num(counts.expected)} expected`],
  ];
  const idle: [StageView, string][] = [
    ["action", "Nothing needs action right now"],
    ...(counts.consumed ? [["consumed", `${num(counts.consumed)} used in builds`] as [StageView, string]] : []),
    ...(counts.released ? [["released", `${num(counts.released)} ready to use`] as [StageView, string]] : []),
  ];
  const clauses = needsAction(counts) ? open : idle;
  return (
    <div className="inv-summary">
      <p className="inv-lede">
        {clauses.map(([s, t], i) => (
          <span key={s}>
            {i > 0 && <span className="inv-sep"> · </span>}
            {s === "action" ? (
              t
            ) : (
              <button type="button" className={"inv-clause" + (filter.stage === s ? " on" : "")} onClick={() => setFilter({ ...filter, stage: s })}>
                {t}
              </button>
            )}
          </span>
        ))}
      </p>
      {filter.hideSim ? (
        <p className="inv-sim">
          Simulated deliveries are hidden.{" "}
          <button type="button" className="lt-link" onClick={() => setFilter({ ...filter, hideSim: false })}>
            Show them
          </button>
        </p>
      ) : simShare > 0.5 ? (
        <p className="inv-sim">
          <SimBadge /> {simShare === 1 ? `All ${num(total)} lots are` : "Most lots are"} simulated deliveries (manufacturing rehearsals).{" "}
          <button type="button" className="lt-link" onClick={() => setFilter({ ...filter, hideSim: true })}>
            Hide simulated
          </button>
        </p>
      ) : null}
    </div>
  );
}

function Empty({ total, searched, filter, setFilter }: { total: number; searched: number; filter: PageFilter; setFilter(f: PageFilter): void }) {
  if (!total)
    return (
      <div className="empty">
        <h2>Nothing arriving yet</h2>
        <p>Expected deliveries appear here when a NetSuite PO is linked. Purchasing and payment stay in NetSuite and Zip.</p>
      </div>
    );
  if (filter.stage === "action" && searched && !filter.q && !filter.supplier)
    return (
      <div className="empty">
        <h2>Nothing waiting</h2>
        <p>Every lot that arrived has been inspected.</p>
        <button className="btn" onClick={() => setFilter({ ...filter, stage: "all" })}>
          See all {count(searched, "lot")}
        </button>
      </div>
    );
  return (
    <div className="empty">
      <h2>No lots match</h2>
      <p>Try another search, supplier or status.</p>
      <button className="btn" onClick={() => setFilter(CLEAR)}>
        Clear filters
      </button>
    </div>
  );
}

interface FiltersProps {
  filter: PageFilter;
  setFilter(f: PageFilter): void;
  counts: Record<LotStatus, number>;
  suppliers: string[];
  total: number;
}

function Filters({ filter, setFilter, counts, suppliers, total }: FiltersProps) {
  const chip = (stage: StageView, label: string, n: number, dot: string | null, title?: string) => (
    <button key={stage} className={"lt-chip" + (filter.stage === stage ? " on" : "")} aria-pressed={filter.stage === stage} title={title} onClick={() => setFilter({ ...filter, stage })}>
      {dot !== null && <span className={`lt-dot ${dot}`} />}
      {label} <span className="muted">{num(n)}</span>
    </button>
  );
  return (
    <div className="lt-filters">
      <div className="lt-search">
        <Search aria-hidden />
        <input className="field" type="search" placeholder="Search part, lot or PO" aria-label="Search lots" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
      </div>
      {suppliers.length > 1 && (
        <select className="field" aria-label="Supplier" value={filter.supplier} onChange={(e) => setFilter({ ...filter, supplier: e.target.value })}>
          <option value="">All suppliers</option>
          {suppliers.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      )}
      <div className="lt-chips" role="group" aria-label="Status">
        {chip("action", "Needs action", needsAction(counts), null, "Expected, received or on hold: someone still has to do something")}
        {CHIP_STAGES.filter((s) => s !== "scrapped" || counts.scrapped > 0).map((s) => chip(s, STAGE_LABEL[s], counts[s], DOT[s], STAGE_MEANING[s]))}
        {chip("all", "All", total, null)}
      </div>
    </div>
  );
}

interface FootProps {
  shown: number;
  searched: number;
  counts: Record<LotStatus, number>;
  filter: PageFilter;
  setFilter(f: PageFilter): void;
  stale: boolean;
}

function Foot({ shown, searched, counts, filter, setFilter, stale }: FootProps) {
  const done: [number, string][] = [
    [counts.released, "ready to use"],
    [counts.consumed, "used in builds"],
    [counts.scrapped, "scrapped"],
  ];
  const hidden = filter.stage === "action" ? done.filter(([n]) => n > 0).map(([n, t]) => `${num(n)} ${t}`).join(", ") : "";
  return (
    <div className="lt-foot">
      <span>{count(shown, "lot")} shown</span>
      {hidden && (
        <button type="button" className="lt-link inv-never" onClick={() => setFilter({ ...filter, stage: "all" })}>
          {hidden} hidden
        </button>
      )}
      {stale && searched > 0 && <span className="inv-neg">Showing the last loaded data</span>}
      <span className="spacer" />
      <span className="muted lt-hint">
        <kbd>↑</kbd>
        <kbd>↓</kbd> select · <kbd>Enter</kbd> opens a lot or folds a PO
      </span>
    </div>
  );
}
