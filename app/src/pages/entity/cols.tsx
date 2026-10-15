// Column sets for related-row tables, shared by every entity page that lists them.

import { mirror, type BomLine, type Commissioning, type Fault, type InstalledAsset, type Lot, type Ncr, type PartRevision, type StockLevel, type WorkOrder } from "../../omega/data";
import { EntityChip, qty, StatusPill, when, type Col } from "./parts";

/** A column set minus the columns that repeat the page's own record. */
export const without = <T,>(cols: Col<T>[], ...labels: string[]) => cols.filter((c) => !labels.includes(c.label));

/** BOM lines in find-number order (10, 20, 100). */
export const byFind = (a: BomLine, b: BomLine) => a.find_number.localeCompare(b.find_number, undefined, { numeric: true });

const position = (id: string | null) => (mirror.row("functional_locations", id) as { code?: string } | null)?.code ?? "";

export const revisionCols: Col<PartRevision>[] = [
  { label: "Revision", cell: (r) => <EntityChip type="part_revision" id={r.id} label={`rev ${r.rev}`} /> },
  { label: "Status", cell: (r) => <StatusPill status={r.status} /> },
  { label: "Released", cell: (r) => when(r.released_at) },
  { label: "Notes", cell: (r) => <span className="ent-clip">{r.notes}</span> },
];

export const bomCols: Col<BomLine>[] = [
  { label: "Find", cell: (r) => <span className="mono">{r.find_number}</span> },
  { label: "Part", cell: (r) => <EntityChip type="part" id={r.child_part_id} sub={(mirror.row("parts", r.child_part_id) as { name?: string } | null)?.name} /> },
  { label: "Qty", num: true, cell: (r) => qty(r.qty) },
];

export const usedInCols: Col<BomLine>[] = [
  { label: "Used in", cell: (r) => <EntityChip type="part_revision" id={r.parent_revision_id} /> },
  { label: "Find", cell: (r) => <span className="mono">{r.find_number}</span> },
  { label: "Qty", num: true, cell: (r) => qty(r.qty) },
];

export const stockCols: Col<StockLevel>[] = [
  { label: "Location", cell: (r) => <EntityChip type="location" id={r.location_id} /> },
  { label: "Part", cell: (r) => <EntityChip type="part" id={r.part_id} /> },
  { label: "Lot / serial", cell: (r) => (r.serial_id ? <EntityChip type="serial" id={r.serial_id} /> : <EntityChip type="lot" id={r.lot_id} />) },
  { label: "On hand", num: true, cell: (r) => qty(r.qty) },
];

export const lotCols: Col<Lot>[] = [
  { label: "Lot", cell: (r) => <EntityChip type="lot" id={r.id} label={r.lot_code} /> },
  { label: "Supplier", cell: (r) => r.supplier ?? "" },
  { label: "Status", cell: (r) => <StatusPill status={r.status} /> },
  { label: "Received", cell: (r) => when(r.received_at) },
  { label: "Qty", num: true, cell: (r) => qty(r.qty_received) },
];

export const workOrderCols: Col<WorkOrder>[] = [
  { label: "Work order", cell: (r) => <EntityChip type="work_order" id={r.id} label={r.wo_number} /> },
  { label: "Status", cell: (r) => <StatusPill status={r.status} /> },
  { label: "Serial", cell: (r) => <EntityChip type="serial" id={r.serial_id} /> },
  { label: "Completed", cell: (r) => when(r.completed_at) },
];

export const faultCols: Col<Fault>[] = [
  { label: "Fault", cell: (r) => <EntityChip type="fault" id={r.id} label={r.code ?? "Fault"} /> },
  { label: "Title", cell: (r) => <span className="ent-clip">{r.title}</span> },
  { label: "Severity", cell: (r) => <StatusPill status={r.severity} /> },
  { label: "Status", cell: (r) => <StatusPill status={r.status} /> },
  { label: "Occurred", cell: (r) => when(r.occurred_at) },
];

export const ncrCols: Col<Ncr>[] = [
  { label: "NCR", cell: (r) => <EntityChip type="ncr" id={r.id} label={r.ncr_number} /> },
  { label: "Title", cell: (r) => <span className="ent-clip">{r.title}</span> },
  { label: "Severity", cell: (r) => <StatusPill status={r.severity} /> },
  { label: "Status", cell: (r) => <StatusPill status={r.status} /> },
];

export const commissioningCols: Col<Commissioning>[] = [
  { label: "Commissioning", cell: (r) => <EntityChip type="commissioning" id={r.id} label={position(r.functional_location_id) || "Open"} /> },
  { label: "Serial", cell: (r) => <EntityChip type="serial" id={r.serial_id} /> },
  { label: "Status", cell: (r) => <StatusPill status={r.status} /> },
  { label: "Checklist", num: true, cell: (r) => `${r.checklist.filter((c) => c.status === "pass").length}/${r.checklist.length}` },
];

export const installedCols: Col<InstalledAsset>[] = [
  { label: "Position", cell: (r) => <EntityChip type="installed_asset" id={r.id} label={position(r.functional_location_id) || "Asset"} /> },
  { label: "Serial", cell: (r) => <EntityChip type="serial" id={r.serial_id} /> },
  { label: "Site", cell: (r) => <EntityChip type="site" id={r.site_id} /> },
  { label: "Installed", cell: (r) => when(r.valid_from) },
  { label: "Removed", cell: (r) => (r.valid_to ? when(r.valid_to) : <span className="pill ok">In place</span>) },
];
