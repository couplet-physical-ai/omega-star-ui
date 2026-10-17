// Column sets for related-row tables, shared by every entity page that lists them. Names lead
// (parts, locations, sites), statuses read in the glossary's words, quantities carry their unit.

import { mirror, type BomLine, type Commissioning, type Fault, type InstalledAsset, type Lot, type Ncr, type PartRevision, type StockLevel, type WorkOrder } from "../../omega/data";
import { Code, quantity } from "../../ui/human";
import { revWords } from "./frame/title";
import { unitOfPart } from "./fields";
import { DateCell, EntityChip, StatusPill, type Col } from "./parts";

/** Old column names callers may still pass to `without` (the "Serial" columns now read "Unit"). */
const ALIAS: Record<string, string> = { Serial: "Unit", Checklist: "Checks passed" };
/** A column set minus the columns that repeat the page's own record. */
export const without = <T,>(cols: Col<T>[], ...labels: string[]) => {
  const drop = new Set(labels.flatMap((l) => [l, ALIAS[l] ?? l]));
  return cols.filter((c) => !drop.has(c.label));
};

/** BOM lines in find-number order (10, 20, 100). */
export const byFind = (a: BomLine, b: BomLine) => a.find_number.localeCompare(b.find_number, undefined, { numeric: true });

/** Newest first by a timestamp column (nulls last). */
export const newest = <T,>(at: (r: T) => string | null | undefined) => (a: T, b: T) => (at(b) ?? "").localeCompare(at(a) ?? "");

/** Code order with numbers compared as numbers (WO-…-0005 before WO-…-0017). */
export const byCode = <T,>(code: (r: T) => string | null | undefined) => (a: T, b: T) => (code(a) ?? "").localeCompare(code(b) ?? "", undefined, { numeric: true });

const position = (id: string | null) => (mirror.row("functional_locations", id) as { code?: string } | null)?.code ?? "";
const partOf = (id: string | null) => mirror.row("parts", id) as { part_number?: string; name?: string } | null;
const revPart = (revId: string | null) => (mirror.row("part_revisions", revId) as { part_id?: string } | null)?.part_id ?? null;

/** Long revision names (hash-named SIM- revs) keep their head and tail. */
const revLabel = (rev: string) => `rev ${revWords(rev)}`;
/** A revision's notes without the producer's hashes and ids ("MODELED illustrative; sha256:…; source …" → "Modeled illustrative"). */
const noteWords = (n: string | null | undefined) =>
  (n ?? "").split(/;\s*/).filter((p) => p && !/\b(sha256|source|basis|nonce|uuid|epoch)\b/i.test(p)).join("; ").replace(/^[A-Z]{3,}\b/, (w) => w[0] + w.slice(1).toLowerCase());

/** A quantity in its part's unit: "55,580.4 m", "−1" (negatives keep the kit's minus sign). */
export const qtyOf = (n: unknown, partId: string | null | undefined) => (typeof n === "number" ? quantity(n, unitOfPart(partId)) : String(n ?? ""));

/** Find numbers that only repeat the child's part number add nothing (hidden then). */
const findAdds = (r: BomLine) => !!r.find_number && r.find_number !== partOf(r.child_part_id)?.part_number;

export const revisionCols: Col<PartRevision>[] = [
  { label: "Revision", cell: (r) => <EntityChip type="part_revision" id={r.id} label={revLabel(r.rev)} /> },
  { label: "Status", cell: (r) => <StatusPill entity="part_revision" status={r.status} /> },
  { label: "Released", cell: (r) => <DateCell iso={r.released_at} /> },
  { label: "Notes", cell: (r) => <span className="ent-clip" title={r.notes ?? undefined}>{noteWords(r.notes)}</span> },
];

export const bomCols: Col<BomLine>[] = [
  { label: "Find", cell: (r) => (findAdds(r) ? <span className="mono ent-findno">{r.find_number}</span> : null), same: (r) => (findAdds(r) ? r.find_number : "") },
  { label: "Part", cell: (r) => <EntityChip type="part" id={r.child_part_id} code /> },
  { label: "Qty", num: true, cell: (r) => qtyOf(r.qty, r.child_part_id) },
];

export const usedInCols: Col<BomLine>[] = [
  { label: "Used in", cell: (r) => <EntityChip type="part" id={revPart(r.parent_revision_id)} code /> },
  { label: "Revision", cell: (r) => <EntityChip type="part_revision" id={r.parent_revision_id} label={revLabel((mirror.row("part_revisions", r.parent_revision_id) as { rev?: string } | null)?.rev ?? "")} /> },
  { label: "Qty", num: true, cell: (r) => qtyOf(r.qty, r.child_part_id) },
];

export const stockCols: Col<StockLevel>[] = [
  { label: "Location", cell: (r) => <EntityChip type="location" id={r.location_id} /> },
  { label: "Part", cell: (r) => <EntityChip type="part" id={r.part_id} /> },
  { label: "Lot / serial", cell: (r) => (r.serial_id ? <EntityChip type="serial" id={r.serial_id} /> : <EntityChip type="lot" id={r.lot_id} />) },
  { label: "On hand", num: true, cell: (r) => <span className={Number(r.qty) < 0 ? "ent-neg" : undefined}>{qtyOf(Number(r.qty), r.part_id)}</span> },
];

export const lotCols: Col<Lot>[] = [
  { label: "Lot", cell: (r) => <EntityChip type="lot" id={r.id} label={r.lot_code} /> },
  { label: "Supplier", cell: (r) => r.supplier ?? "", same: (r) => r.supplier ?? "" },
  { label: "Status", cell: (r) => <StatusPill entity="lot" status={r.status} /> },
  { label: "Received", cell: (r) => <DateCell iso={r.received_at} /> },
  { label: "Qty", num: true, cell: (r) => qtyOf(r.qty_received, r.part_id) },
];

export const workOrderCols: Col<WorkOrder>[] = [
  { label: "Work order", cell: (r) => <EntityChip type="work_order" id={r.id} label={r.wo_number} /> },
  { label: "Status", cell: (r) => <StatusPill entity="work_order" status={r.status} /> },
  { label: "Unit", cell: (r) => <EntityChip type="serial" id={r.serial_id} /> },
  { label: "Completed", cell: (r) => <DateCell iso={r.completed_at} /> },
];

export const faultCols: Col<Fault>[] = [
  { label: "Fault", cell: (r) => <EntityChip type="fault" id={r.id} label={r.code ?? "Fault"} /> },
  { label: "Title", cell: (r) => <span className="ent-clip">{r.title}</span> },
  { label: "Severity", cell: (r) => <StatusPill entity="fault" status={r.severity} /> },
  { label: "Status", cell: (r) => <StatusPill entity="fault" status={r.status} /> },
  { label: "Occurred", cell: (r) => <DateCell iso={r.occurred_at} /> },
];

export const ncrCols: Col<Ncr>[] = [
  { label: "NCR", cell: (r) => <EntityChip type="ncr" id={r.id} label={r.ncr_number} /> },
  { label: "Title", cell: (r) => <span className="ent-clip">{r.title}</span> },
  { label: "Severity", cell: (r) => <StatusPill entity="ncr" status={r.severity} /> },
  { label: "Status", cell: (r) => <StatusPill entity="ncr" status={r.status} /> },
];

export const commissioningCols: Col<Commissioning>[] = [
  { label: "Commissioning", cell: (r) => <EntityChip type="commissioning" id={r.id} label={position(r.functional_location_id) || "Open"} /> },
  { label: "Unit", cell: (r) => <EntityChip type="serial" id={r.serial_id} /> },
  { label: "Status", cell: (r) => <StatusPill entity="commissioning" status={r.status} /> },
  { label: "Checks passed", num: true, cell: (r) => `${r.checklist.filter((c) => c.status === "pass").length} of ${r.checklist.length}` },
];

export const installedCols: Col<InstalledAsset>[] = [
  { label: "Position", cell: (r) => <EntityChip type="installed_asset" id={r.id} label={position(r.functional_location_id) || "Asset"} /> },
  { label: "Unit", cell: (r) => <EntityChip type="serial" id={r.serial_id} /> },
  { label: "Site", cell: (r) => <EntityChip type="site" id={r.site_id} /> },
  { label: "Installed", cell: (r) => <DateCell iso={r.valid_from} /> },
  { label: "Removed", cell: (r) => (r.valid_to ? <DateCell iso={r.valid_to} /> : <StatusPill status="installed" entity="installed_asset" label="In place" />) },
];

/** A code cell that copies, middle-truncated when long. */
export const codeCell = (v: string | null | undefined) => (v ? <Code value={v} truncate={v.length > 22 ? "middle" : undefined} /> : null);
