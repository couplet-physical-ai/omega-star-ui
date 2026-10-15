// procurement.inbound, Inbound & receiving: Omegastar lots by NetSuite PO reference, with Receive /
// Release / Quarantine through the lot endpoints (optimistic), and each part's InvenTree warehouse
// stock beside it (read-only). Purchasing and payment are done in NetSuite / Zip.

import { useCallback, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Download, PackageCheck, Search } from "lucide-react";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { useLookup, useRow, useTable, type Lot, type Part } from "../../omega/data";
import type { PageProps } from "../types";
import { DataTable, type Column } from "./live/DataTable";
import { warehouseColumns } from "./live/Warehouse";
import { csvOf, entityPage, fmtDate, fmtQty, relTime } from "./live/format";
import { LotPanel, StagePill } from "./inbound/LotPanel";
import { PoPanel } from "./inbound/PoPanel";
import {
  ACTION_LABEL,
  ACTIONS,
  CHIP_STAGES,
  countStages,
  EXPORT_WIDTHS,
  filterLots,
  flatten,
  groupByPo,
  NO_FILTER,
  STAGE_LABEL,
  STAGE_TONE,
  suppliersOf,
  toTable,
  type LotAction,
  type OrdersFilter,
  type OrdersRow,
  type PoGroup,
} from "./inbound/model";
import { saveFile } from "./workbook/files";
import { encodeCsv, tableToXlsx } from "./workbook/xlsx";
import "./InboundPage.css";

type Open = PageProps["open"];
type LotRow = Extract<OrdersRow, { kind: "lot" }>;
const lotOf = (r: OrdersRow) => (r as LotRow).lot;
const byId = (p: Part) => p.id;

function lotColumns(open: Open, parts: Map<string, Part>, act: (lot: Lot, a: LotAction) => void): Column<OrdersRow>[] {
  return [
    {
      key: "lot",
      label: "Lot",
      width: "minmax(150px, 0.9fr)",
      cell: (r) => (
        <button type="button" className="lt-link mono ord-lot" onClick={(e) => (e.stopPropagation(), open(entityPage("lot", lotOf(r).id)))}>
          {lotOf(r).lot_code}
        </button>
      ),
    },
    { key: "part", label: "Part", width: "minmax(220px, 1.5fr)", cell: (r) => <PartCell part={parts.get(lotOf(r).part_id)} open={open} /> },
    { key: "supplier", label: "Supplier", width: "minmax(130px, 0.8fr)", cell: (r) => lotOf(r).supplier ?? <span className="muted">—</span> },
    { key: "slot", label: "Supplier lot", width: "120px", cell: (r) => <span className="mono muted">{lotOf(r).supplier_lot ?? "—"}</span> },
    { key: "qty", label: "Qty", width: "80px", num: true, cell: (r) => fmtQty(Number(lotOf(r).qty_received)) },
    { key: "received", label: "Received", width: "110px", cell: (r) => <span className="muted">{fmtDate(lotOf(r).received_at)}</span> },
    { key: "stage", label: "Stage", width: "112px", cell: (r) => <StagePill lot={lotOf(r)} /> },
    ...warehouseColumns<OrdersRow>((r) => ({ partId: lotOf(r).part_id, partNumber: parts.get(lotOf(r).part_id)?.part_number ?? "" })),
    { key: "act", label: "", width: "190px", cell: (r) => <RowActions lot={lotOf(r)} act={act} /> },
  ];
}

function PartCell({ part, open }: { part: Part | undefined; open: Open }) {
  if (!part) return <span className="muted">Unknown part</span>;
  return (
    <span className="ord-part">
      <button type="button" className="lt-link mono" onClick={(e) => (e.stopPropagation(), open(entityPage("part", part.id)))}>
        {part.part_number}
      </button>
      <span className="muted">{part.name}</span>
    </span>
  );
}

function RowActions({ lot, act }: { lot: Lot; act: (lot: Lot, a: LotAction) => void }) {
  return (
    <span className="ord-row-acts">
      {(ACTIONS[lot.status] ?? []).map((a) => (
        <button key={a} type="button" className="btn ghost" onClick={(e) => (e.stopPropagation(), act(lot, a))}>
          {ACTION_LABEL[a]}
        </button>
      ))}
    </span>
  );
}

function PoHeader({ g, collapsed, toggle }: { g: PoGroup; collapsed: boolean; toggle(): void }) {
  return (
    <>
      <button type="button" className="btn icon ghost ord-chev" aria-label={collapsed ? `Expand ${g.key}` : `Collapse ${g.key}`} aria-expanded={!collapsed} onClick={(e) => (e.stopPropagation(), toggle())}>
        {collapsed ? <ChevronRight aria-hidden /> : <ChevronDown aria-hidden />}
      </button>
      <b className="mono ord-po">{g.po ?? "No PO ref"}</b>
      <span className="ord-sup">{g.suppliers.join(", ") || "—"}</span>
      <span className="muted">
        {g.lots.length} lot{g.lots.length === 1 ? "" : "s"}
      </span>
      <span className="ord-mix">
        {CHIP_STAGES.filter((s) => g.counts[s]).map((s) => (
          <span key={s}>
            <span className={`lt-dot ${STAGE_TONE[s]}`} /> {g.counts[s]} {STAGE_LABEL[s].toLowerCase()}
          </span>
        ))}
      </span>
      <span className="spacer" />
      <span className="muted">{relTime(g.lastAt)}</span>
    </>
  );
}

function useInboundView(filter: OrdersFilter, collapsed: Set<string>) {
  const lots = useTable("lots");
  const parts = useLookup("parts", byId);
  const searched = useMemo(() => filterLots(lots, { ...filter, stage: "" }, parts), [lots, filter, parts]);
  const counts = useMemo(() => countStages(searched), [searched]);
  const shown = useMemo(() => (filter.stage ? searched.filter((l) => l.status === filter.stage) : searched), [searched, filter.stage]);
  const groups = useMemo(() => groupByPo(shown), [shown]);
  const rows = useMemo(() => flatten(groups, collapsed), [groups, collapsed]);
  const suppliers = useMemo(() => suppliersOf(lots), [lots]);
  return { lots, parts, counts, shown, groups, rows, suppliers };
}

type Note = { text: string; bad?: boolean } | null;

// With the side panel open the table drops what the panel shows, so it fits without scrolling.
const PANEL_HIDES = ["slot", "received", "it-sup"];

function useSelection(initial: string | null, setParams: PageProps["setParams"]) {
  const [sel, setSel] = useState<string | null>(initial);
  const [action, setAction] = useState<LotAction | null>(null);
  const select = useCallback(
    (key: string | null, a: LotAction | null = null) => {
      setSel(key);
      setAction(a);
      setParams({ sel: key ?? "" });
    },
    [setParams],
  );
  const isPo = !!sel?.startsWith("po:");
  return { sel, action, setAction, select, lotId: isPo ? null : sel, poKey: isPo ? sel : null };
}

function useCollapsed() {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const toggle = useCallback((key: string) => setCollapsed((c) => (c.has(key) ? new Set([...c].filter((k) => k !== key)) : new Set([...c, key]))), []);
  return [collapsed, toggle] as const;
}

export default function InboundPage({ tab, setParams, open }: PageProps) {
  const [filter, setFilter] = useState<OrdersFilter>(NO_FILTER);
  const [collapsed, toggle] = useCollapsed();
  const s = useSelection(tab.page.params?.sel || null, setParams);
  const v = useInboundView(filter, collapsed);
  const selLot = useRow("lots", s.lotId);
  const selGroup = s.poKey ? v.groups.find((g) => `po:${g.key}` === s.poKey) : undefined;
  const { select } = s;
  const act = useCallback((lot: Lot, a: LotAction) => select(lot.id, a), [select]);
  const panel = !!(s.lotId || s.poKey);
  const columns = useMemo(() => lotColumns(open, v.parts, act).filter((c) => !panel || !PANEL_HIDES.includes(c.key)), [open, v.parts, act, panel]);

  return (
    <div className="page ord">
      <Toolbar lots={v.shown} parts={v.parts} />
      <SignInGate skeleton={<GateSkeleton rows={10} />}>
        <div className="ord-body">
          <Filters filter={filter} setFilter={setFilter} counts={v.counts} suppliers={v.suppliers} total={v.lots.length} />
          <div className="lt-main">
            <DataTable
              label="Inbound lots"
              rows={v.rows}
              columns={columns}
              rowKey={(r) => r.key}
              selected={s.sel}
              onSelect={(r) => select(r.key)}
              onOpen={(r) => (r.kind === "lot" ? open(entityPage("lot", r.lot.id)) : toggle(r.group.key))}
              groupRow={(r) => (r.kind === "po" ? <PoHeader g={r.group} collapsed={collapsed.has(r.group.key)} toggle={() => toggle(r.group.key)} /> : null)}
              rowClass={(r) => (r.kind === "lot" ? `ord-lotrow st-${r.lot.status}` : "")}
              minWidth={panel ? 1000 : 1460}
              empty={<Empty total={v.lots.length} clear={() => setFilter(NO_FILTER)} />}
            />
            {selLot && <LotPanel lot={selLot} action={s.action} setAction={s.setAction} open={open} onClose={() => select(null)} />}
            {!selLot && selGroup && <PoPanel g={selGroup} parts={v.parts} onPick={(id) => select(id)} onClose={() => select(null)} />}
          </div>
          <Foot groups={v.groups} counts={countStages(v.shown)} lots={v.shown.length} />
        </div>
      </SignInGate>
    </div>
  );
}

function Toolbar({ lots, parts }: { lots: Lot[]; parts: Map<string, Part> }) {
  const gate = useOsGate();
  const [note, setNote] = useState<Note>(null);
  const exportAs = async (ext: "xlsx" | "csv") => {
    const table = toTable(lots, parts);
    try {
      const name = `Inbound lots ${new Date().toISOString().slice(0, 10)}.${ext}`;
      const where = await saveFile(name, ext === "csv" ? encodeCsv(csvOf(table)) : tableToXlsx("Inbound lots", table, EXPORT_WIDTHS));
      if (where) setNote({ text: `Exported ${lots.length} lots to ${where}` });
    } catch (e) {
      setNote({ text: `Couldn't export: ${e instanceof Error ? e.message : String(e)}`, bad: true });
    }
  };
  return (
    <div className="toolbar">
      <PackageCheck className="ord-icon" aria-hidden />
      <span className="title">Inbound &amp; receiving</span>
      <span className="muted ord-subtitle">Omegastar lots by NetSuite PO · purchasing and payment stay in NetSuite / Zip</span>
      <div className="spacer" />
      {note && <span className={"pill" + (note.bad ? " bad" : "")}>{note.text}</span>}
      <button className="btn" disabled={!gate.signedIn} onClick={() => void exportAs("csv")} title="The lots in this view, as .csv">
        <Download /> .csv
      </button>
      <button className="btn" disabled={!gate.signedIn} onClick={() => void exportAs("xlsx")} title="The lots in this view, as .xlsx">
        <Download /> Export .xlsx
      </button>
    </div>
  );
}

function Empty({ total, clear }: { total: number; clear(): void }) {
  if (!total)
    return (
      <div className="empty">
        <h2>Nothing inbound yet</h2>
        <p>Lots registered against a NetSuite PO show up here as expected, then received, released or quarantined. This page updates live.</p>
      </div>
    );
  return (
    <div className="empty">
      <h2>No lots match</h2>
      <p>Try another search, supplier or stage.</p>
      <button className="btn" onClick={clear}>
        Clear filters
      </button>
    </div>
  );
}

interface FiltersProps {
  filter: OrdersFilter;
  setFilter(f: OrdersFilter): void;
  counts: Record<Lot["status"], number>;
  suppliers: string[];
  total: number;
}

function Filters({ filter, setFilter, counts, suppliers, total }: FiltersProps) {
  return (
    <div className="lt-filters">
      <div className="lt-search">
        <Search aria-hidden />
        <input className="field" type="search" placeholder="Search PO, lot, part, supplier…" aria-label="Search lots" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
      </div>
      <select className="field" aria-label="Supplier" value={filter.supplier} onChange={(e) => setFilter({ ...filter, supplier: e.target.value })}>
        <option value="">All suppliers</option>
        {suppliers.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <div className="lt-chips" role="group" aria-label="Stage">
        <button className={"lt-chip" + (filter.stage === "" ? " on" : "")} aria-pressed={filter.stage === ""} onClick={() => setFilter({ ...filter, stage: "" })}>
          All <span className="muted">{total}</span>
        </button>
        {CHIP_STAGES.map((s) => (
          <button key={s} className={"lt-chip" + (filter.stage === s ? " on" : "")} aria-pressed={filter.stage === s} onClick={() => setFilter({ ...filter, stage: s })}>
            <span className={`lt-dot ${STAGE_TONE[s]}`} />
            {STAGE_LABEL[s]} <span className="muted">{counts[s]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const plural = (n: number, word: string) => `${fmtQty(n)} ${word}${n === 1 ? "" : "s"}`;

function Foot({ groups, counts, lots }: { groups: PoGroup[]; counts: Record<Lot["status"], number>; lots: number }) {
  return (
    <div className="lt-foot">
      <span>
        {plural(lots, "lot")} · {plural(groups.length, "PO")}
      </span>
      <span>
        <span className="lt-dot pending" /> {counts.expected} expected · <span className="lt-dot warn" /> {counts.received} awaiting inspection · <span className="lt-dot bad" /> {counts.quarantined} quarantined
      </span>
      <span className="spacer" />
      <span className="muted lt-hint">
        Click a lot code to open it · <kbd>Enter</kbd> opens a lot or folds a PO
      </span>
    </div>
  );
}
