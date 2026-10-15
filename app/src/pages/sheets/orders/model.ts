// Inbound & receiving: Omegastar lots grouped by their NetSuite PO reference, through
// expected → received → released / quarantined. Pure functions the page and page tools share.
// Purchasing and payment happen in NetSuite / Zip; only the PO reference is kept on each lot.

import type { Location, Lot, LotStatus, Part, StockLevel } from "../../../omega/data";

export const STAGES: LotStatus[] = ["expected", "received", "quarantined", "released", "consumed", "scrapped"];
/** The stages with a filter chip (consumed / scrapped show under All). */
export const CHIP_STAGES: LotStatus[] = ["expected", "received", "quarantined", "released"];

export const STAGE_LABEL: Record<LotStatus, string> = {
  expected: "Expected",
  received: "Received",
  quarantined: "Quarantined",
  released: "Released",
  consumed: "Consumed",
  scrapped: "Scrapped",
};
export const STAGE_TONE: Record<LotStatus, string> = { expected: "pending", received: "warn", quarantined: "bad", released: "ok", consumed: "", scrapped: "" };

export type LotAction = "receive" | "release" | "quarantine";
export const ACTIONS: Record<LotStatus, LotAction[]> = {
  expected: ["receive"],
  received: ["release", "quarantine"],
  quarantined: ["release"],
  released: ["quarantine"],
  consumed: [],
  scrapped: [],
};
export const ACTION_LABEL: Record<LotAction, string> = { receive: "Receive", release: "Release", quarantine: "Quarantine" };
export const ACTION_STATUS: Record<LotAction, LotStatus> = { receive: "received", release: "released", quarantine: "quarantined" };

export const NO_PO = "(no PO)";
export const poKey = (l: Lot) => l.netsuite_po_ref?.trim() || NO_PO;

export interface PoGroup {
  key: string;
  po: string | null;
  suppliers: string[];
  lots: Lot[];
  counts: Record<LotStatus, number>;
  qty: number;
  lastAt: string | null;
}

export type OrdersRow = { kind: "po"; key: string; group: PoGroup } | { kind: "lot"; key: string; lot: Lot; group: PoGroup };

export interface OrdersFilter {
  q: string;
  stage: LotStatus | "";
  supplier: string;
}
export const NO_FILTER: OrdersFilter = { q: "", stage: "", supplier: "" };

const emptyCounts = (): Record<LotStatus, number> => ({ expected: 0, received: 0, quarantined: 0, released: 0, consumed: 0, scrapped: 0 });
const lastOf = (l: Lot) => l.received_at && l.received_at > l.updated_at ? l.received_at : l.updated_at;
const rank = (s: LotStatus) => STAGES.indexOf(s);

/** Lots that pass the filters (part number / name come from `parts`). */
export function filterLots(lots: readonly Lot[], f: OrdersFilter, parts: Map<string, Part>): Lot[] {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return lots.filter((l) => {
    if (f.stage && l.status !== f.stage) return false;
    if (f.supplier && (l.supplier ?? "") !== f.supplier) return false;
    if (!words.length) return true;
    const p = parts.get(l.part_id);
    const hay = [l.lot_code, l.netsuite_po_ref, l.supplier, l.supplier_lot, p?.part_number, p?.name].join("\u0001").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function countStages(lots: readonly Lot[]): Record<LotStatus, number> {
  const c = emptyCounts();
  for (const l of lots) c[l.status] = (c[l.status] ?? 0) + 1;
  return c;
}

/** POs with open work first (expected, received or quarantined lots), lots without a PO last, then by latest activity. */
export function groupByPo(lots: readonly Lot[]): PoGroup[] {
  const m = new Map<string, PoGroup>();
  for (const l of lots) addLot(m, l);
  const groups = [...m.values()];
  for (const g of groups) g.lots.sort((a, b) => rank(a.status) - rank(b.status) || a.lot_code.localeCompare(b.lot_code, undefined, { numeric: true }));
  return groups.sort(byAttention);
}

function addLot(m: Map<string, PoGroup>, l: Lot) {
  const key = poKey(l);
  let g = m.get(key);
  if (!g) m.set(key, (g = { key, po: key === NO_PO ? null : key, suppliers: [], lots: [], counts: emptyCounts(), qty: 0, lastAt: null }));
  g.lots.push(l);
  g.counts[l.status]++;
  g.qty += Number(l.qty_received) || 0;
  if (l.supplier && !g.suppliers.includes(l.supplier)) g.suppliers.push(l.supplier);
  const at = lastOf(l);
  if (!g.lastAt || at > g.lastAt) g.lastAt = at;
}

const byAttention = (a: PoGroup, b: PoGroup) =>
  Number(isOpen(b)) - Number(isOpen(a)) || Number(!a.po) - Number(!b.po) || (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.key.localeCompare(b.key);

export const isOpen = (g: PoGroup) => g.counts.expected + g.counts.received + g.counts.quarantined > 0;

/** Header row per PO, then its lots unless collapsed. */
export function flatten(groups: readonly PoGroup[], collapsed: ReadonlySet<string>): OrdersRow[] {
  const out: OrdersRow[] = [];
  for (const g of groups) {
    out.push({ kind: "po", key: `po:${g.key}`, group: g });
    if (!collapsed.has(g.key)) for (const lot of g.lots) out.push({ kind: "lot", key: lot.id, lot, group: g });
  }
  return out;
}

export const suppliersOf = (lots: readonly Lot[]) => [...new Set(lots.map((l) => l.supplier).filter((s): s is string => !!s))].sort();

// ---------- writes ----------

export interface ReceiveInput {
  qty: number;
  locationId: string;
  note: string;
}

/** Where a lot is usually received: a bin (or warehouse) already holding this part, else the first bin. */
export function defaultReceiveLocation(lot: Lot, levels: readonly StockLevel[], locations: readonly Location[]): string {
  const stocking = new Set(["bin", "warehouse"]);
  const kindOf = new Map(locations.map((l) => [l.id, l.kind]));
  const held = levels.find((l) => l.part_id === lot.part_id && Number(l.qty) > 0 && stocking.has(kindOf.get(l.location_id) ?? ""));
  if (held) return held.location_id;
  return (locations.find((l) => l.kind === "bin") ?? locations.find((l) => l.kind === "warehouse") ?? locations[0])?.id ?? "";
}

/** Locations a lot can be received into: bins and warehouses first. */
export function receiveLocations(locations: readonly Location[]): Location[] {
  const order: Record<string, number> = { bin: 0, warehouse: 1, station: 2, site: 3, vehicle: 4 };
  return [...locations].sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || a.code.localeCompare(b.code));
}

export interface WriteSpec {
  method: "POST" | "PATCH";
  path: string;
  body: Record<string, unknown>;
  lot?: Lot;
}

/** A receipt: the receive stock move, the status, then received_at / qty_received on the lot. */
export function receiveWrites(lot: Lot, r: ReceiveInput, moveId: string, now: string): WriteSpec[] {
  const ref = lot.netsuite_po_ref || lot.lot_code;
  const received: Lot = { ...lot, status: "received", received_at: now, qty_received: r.qty, updated_at: now };
  return [
    { method: "POST", path: "/stock-moves", body: { id: moveId, kind: "receive", lot_id: lot.id, qty: r.qty, to_location_id: r.locationId, reference: ref, occurred_at: now } },
    { method: "POST", path: `/lots/${lot.id}/status`, body: { status: "received", note: r.note || null }, lot: received },
    { method: "PATCH", path: `/lots/${lot.id}`, body: { received_at: now, qty_received: r.qty }, lot: received },
  ];
}

export function statusWrite(lot: Lot, status: LotStatus, note: string, now: string): WriteSpec {
  return { method: "POST", path: `/lots/${lot.id}/status`, body: { status, note: note || null }, lot: { ...lot, status, updated_at: now } };
}

export function parseReceiveQty(raw: string): number | null {
  const n = Number(raw.replace(/,/g, "").trim());
  return raw.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
}

// ---------- export ----------

const HEAD = ["PO ref", "Lot", "Part no.", "Part", "Supplier", "Supplier lot", "Qty", "Received at", "Stage"];
export const EXPORT_WIDTHS = [110, 140, 140, 240, 160, 120, 70, 140, 90];

export function toTable(lots: readonly Lot[], parts: Map<string, Part>): (string | number)[][] {
  return [HEAD, ...lots.map((l) => lotLine(l, parts.get(l.part_id)))];
}

const txt = (v: string | null | undefined) => v ?? "";

function lotLine(l: Lot, p: Part | undefined): (string | number)[] {
  const qty = Number(l.qty_received) || 0;
  return [txt(l.netsuite_po_ref), l.lot_code, txt(p?.part_number), txt(p?.name), txt(l.supplier), txt(l.supplier_lot), qty, txt(l.received_at), STAGE_LABEL[l.status] ?? l.status];
}
