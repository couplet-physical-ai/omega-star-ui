// Inbound & receiving: Omegastar lots grouped by NetSuite PO reference, expected → received →
// released / quarantined. Pure functions the page and page tools share.

import type { Location, Lot, LotStatus, Part, StockLevel } from "../../../omega/data";
import { explainCode, isSimulated, statusWord } from "../../../ui/human";
import { partName, unitOfCode } from "../live/places";

export const STAGES: LotStatus[] = ["expected", "received", "quarantined", "released", "consumed", "scrapped"];
/** The stages with a filter chip (scrapped shows under All when there are none). */
export const CHIP_STAGES: LotStatus[] = ["expected", "received", "quarantined", "released", "consumed", "scrapped"];
/** What someone still has to do something about: receive it, inspect it, or resolve the hold. */
export const NEEDS_ACTION: LotStatus[] = ["expected", "received", "quarantined"];

/** The glossary's words: On hold, Ready to use, Used in a build. */
export const STAGE_LABEL: Record<LotStatus, string> = {
  expected: statusWord("lot", "expected").label,
  received: statusWord("lot", "received").label,
  quarantined: statusWord("lot", "quarantined").label,
  released: statusWord("lot", "released").label,
  consumed: statusWord("lot", "consumed").label,
  scrapped: statusWord("lot", "scrapped").label,
};
/** A stage's one-line meaning (chip and pill tooltips). */
export const STAGE_MEANING: Record<LotStatus, string> = {
  expected: "Ordered, not here yet.",
  received: "Here, waiting for inspection.",
  quarantined: "Kept out of builds until someone releases it.",
  released: "Inspected; can be used in builds.",
  consumed: "Built into a unit.",
  scrapped: "Thrown away.",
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
/** What the page's buttons say (the tools keep receive / release / quarantine). */
export const ACTION_VERB: Record<LotAction, string> = { receive: "Receive", release: "Release for use", quarantine: "Put on hold" };
export const ACTION_STATUS: Record<LotAction, LotStatus> = { receive: "received", release: "released", quarantine: "quarantined" };

export const NO_PO = "(no PO)";
/** "PO-10442" stays as is; a bare "10442" reads "PO 10442". */
export const poTitle = (ref: string) => (/^PO\b/i.test(ref) ? ref : `PO ${ref}`);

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
// Record time, not happened time: a simulation's received_at can be days ahead of today.
const lastOf = (l: Lot) => l.updated_at;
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
  Number(!a.po) - Number(!b.po) || Number(isOpen(b)) - Number(isOpen(a)) || (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.key.localeCompare(b.key);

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

// ---------- the page's view ----------

/** The page's stage filter: what needs action (default), one stage, or everything. */
export type StageView = "action" | "all" | LotStatus;

export const inView = (l: Lot, v: StageView) => (v === "all" ? true : v === "action" ? NEEDS_ACTION.includes(l.status) : l.status === v);

/** Lots of one stage view; the selected lot stays so acting on it doesn't pull it out from under the panel. */
export const byStageView = (lots: readonly Lot[], v: StageView, keep: string | null) => lots.filter((l) => inView(l, v) || l.id === keep);

export const needsAction = (c: Record<LotStatus, number>) => NEEDS_ACTION.reduce((n, s) => n + c[s], 0);

/** Lots and POs, one row each; ungrouped (a flat list) when no lot in view has a PO. */
export function inboundRows(groups: readonly PoGroup[], collapsed: ReadonlySet<string>): OrdersRow[] {
  if (groups.every((g) => !g.po)) return groups.flatMap((g) => g.lots.map((lot) => ({ kind: "lot" as const, key: lot.id, lot, group: g })));
  return flatten(groups, collapsed);
}

/** "Wiring harness kit" + "P3 #0094": a lot by its part's name and the unit it is for. */
export function lotWords(lot: Lot, part: Part | undefined): { name: string; unit: string; sim: boolean } {
  const name = part ? partName(part) : explainCode(lot.lot_code)?.short.split(" · ")[0] ?? "Unknown part";
  return { name, unit: unitOfCode(lot.lot_code) || unitOfAttrs(lot), sim: isSimulated(lot) || (!!part && isSimulated(part)) };
}

// QR-sim lots name their unit only in attrs (for_serial "P3-QRSIM-0001", case "X04R1-P3-SIM-0094/harness").
function unitOfAttrs(lot: Lot): string {
  const a = (lot.attrs ?? {}) as Record<string, unknown>;
  for (const v of [a.for_serial, a.serial, a.case]) {
    const m = typeof v === "string" ? /\b[A-Z][\w-]* #\d+/.exec(explainCode(v)?.short ?? "") : null;
    if (m) return m[0];
  }
  return "";
}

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

const HEAD = ["PO ref", "Lot", "Part no.", "Part", "Supplier", "Supplier lot", "Qty", "Received at", "Status"];
export const EXPORT_WIDTHS = [110, 220, 140, 240, 160, 120, 70, 140, 110];

export function toTable(lots: readonly Lot[], parts: Map<string, Part>): (string | number)[][] {
  return [HEAD, ...lots.map((l) => lotLine(l, parts.get(l.part_id)))];
}

const txt = (v: string | null | undefined) => v ?? "";

function lotLine(l: Lot, p: Part | undefined): (string | number)[] {
  const qty = Number(l.qty_received) || 0;
  return [txt(l.netsuite_po_ref), l.lot_code, txt(p?.part_number), txt(p?.name), txt(l.supplier), txt(l.supplier_lot), qty, txt(l.received_at), STAGE_LABEL[l.status] ?? l.status];
}
