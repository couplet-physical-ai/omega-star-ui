// Inventory from the Omegastar mirror: parts × stock levels × locations, as rows per part or
// per part and location, with filters, status (Out / Low / OK), export tables, cycle-count
// import plans and the adjust stock move. Pure functions: the page and the page tools share them.

import type { Location, Lot, Part, StockLevel } from "../../../omega/data";
import { numAttr, textAttr } from "../live/format";

export type StockStatus = "OK" | "Low" | "Out";
export const STOCK_STATUSES: StockStatus[] = ["Out", "Low", "OK"];
export type InvView = "part" | "location";

export interface LocQty {
  locationId: string;
  location: Location | null;
  qty: number;
  levels: StockLevel[];
}

interface Base {
  part: Part;
  qty: number;
  reorder: number | null;
  uom: string;
  status: StockStatus;
  updatedAt: string | null;
  levels: StockLevel[];
  /** Lowercased search text, built once per mirror change. */
  text: string;
}
export interface PartRow extends Base {
  key: string;
  locations: LocQty[];
}
export interface LocRow extends Base {
  key: string;
  location: Location | null;
  locationId: string;
}
export type InvRow = PartRow | LocRow;

export interface InvFilter {
  q: string;
  /** A location id ("" = all); a warehouse includes its bins. */
  location: string;
  /** part_class ("" = all). */
  cls: string;
  status: StockStatus | "";
}
export const NO_FILTER: InvFilter = { q: "", location: "", cls: "", status: "" };

export interface InvData {
  parts: readonly Part[];
  levelsByPart: Map<string, StockLevel[]>;
  locById: Map<string, Location>;
  locations: readonly Location[];
}

export const reorderOf = (p: Part) => numAttr(p.attrs?.reorder_point) ?? numAttr(p.attrs?.reorder) ?? numAttr(p.attrs?.min_qty);
export const uomOf = (p: Part) => textAttr(p.attrs?.uom) ?? "ea";
const round = (n: number) => Math.round(n * 1000) / 1000;

export function statusOf(qty: number, reorder: number | null): StockStatus {
  if (qty <= 0) return "Out";
  if (reorder !== null && qty <= reorder) return "Low";
  return "OK";
}

/** The location and everything under it (bins in a warehouse). */
export function locationScope(id: string, locations: readonly Location[]): Set<string> {
  const kids = new Map<string, string[]>();
  for (const l of locations) {
    if (!l.parent_id) continue;
    const list = kids.get(l.parent_id);
    if (list) list.push(l.id);
    else kids.set(l.parent_id, [l.id]);
  }
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    stack.push(...(kids.get(cur) ?? []));
  }
  return out;
}

export const locLabel = (l: Location | null, id: string) => (l ? l.code : `#${id.slice(-6)}`);

function latest(levels: StockLevel[]): string | null {
  let best: string | null = null;
  for (const l of levels) if (!best || l.updated_at > best) best = l.updated_at;
  return best;
}

function byLocation(levels: StockLevel[], locById: Map<string, Location>): LocQty[] {
  const m = new Map<string, LocQty>();
  for (const l of levels) {
    const e = m.get(l.location_id) ?? { locationId: l.location_id, location: locById.get(l.location_id) ?? null, qty: 0, levels: [] };
    e.qty = round(e.qty + Number(l.qty));
    e.levels.push(l);
    m.set(l.location_id, e);
  }
  return [...m.values()].sort((a, b) => b.qty - a.qty || locLabel(a.location, a.locationId).localeCompare(locLabel(b.location, b.locationId)));
}

const partText = (p: Part) => [p.part_number, p.name, p.description, p.part_class].join("\u0001").toLowerCase();
const locText = (l: LocQty) => (l.location ? `${l.location.code}\u0001${l.location.name}` : "").toLowerCase();

function partRow(p: Part, levels: StockLevel[], locById: Map<string, Location>): PartRow {
  const locations = byLocation(levels, locById);
  const qty = round(locations.reduce((n, l) => n + l.qty, 0));
  const reorder = reorderOf(p);
  const text = [partText(p), ...locations.map(locText)].join("\u0001");
  return { key: p.id, part: p, qty, reorder, uom: uomOf(p), status: statusOf(qty, reorder), updatedAt: latest(levels), levels, locations, text };
}

/** One part's row over all its locations (the detail panel). */
export const partRowFor = (p: Part, d: InvData) => partRow(p, d.levelsByPart.get(p.id) ?? [], d.locById);

/** One row per part (all parts; with a location, only parts with a stock record there). */
export function partRows(d: InvData, location = ""): PartRow[] {
  const scope = location ? locationScope(location, d.locations) : null;
  const out: PartRow[] = [];
  for (const p of d.parts) {
    let levels = d.levelsByPart.get(p.id) ?? [];
    if (scope) levels = levels.filter((l) => scope.has(l.location_id));
    if (scope && !levels.length) continue;
    out.push(partRow(p, levels, d.locById));
  }
  return out;
}

/** One row per part and location (parts with no stock records have none). */
export function locRows(rows: readonly PartRow[]): LocRow[] {
  const out: LocRow[] = [];
  for (const r of rows)
    for (const l of r.locations) {
      const status = statusOf(l.qty, r.reorder);
      const text = `${partText(r.part)}\u0001${locText(l)}`;
      out.push({ ...r, key: `${r.part.id}:${l.locationId}`, location: l.location, locationId: l.locationId, qty: l.qty, levels: l.levels, status, updatedAt: latest(l.levels), text });
    }
  return out;
}

/** Search and class filter (status is applied separately so the chips can count). */
export function searchRows<R extends InvRow>(rows: readonly R[], f: Pick<InvFilter, "q" | "cls">): R[] {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => (!f.cls || r.part.part_class === f.cls) && words.every((w) => r.text.includes(w)));
}

export function countStatus(rows: readonly InvRow[]): Record<StockStatus, number> {
  const c: Record<StockStatus, number> = { OK: 0, Low: 0, Out: 0 };
  for (const r of rows) c[r.status]++;
  return c;
}

export const byStatus = <R extends InvRow>(rows: readonly R[], s: StockStatus | "") => (s ? rows.filter((r) => r.status === s) : rows.slice());

/** Default order: Out, Low, OK; then part number. */
const RANK: Record<StockStatus, number> = { Out: 0, Low: 1, OK: 2 };
export const defaultOrder = <R extends InvRow>(rows: R[]) =>
  rows.sort((a, b) => RANK[a.status] - RANK[b.status] || a.part.part_number.localeCompare(b.part.part_number, undefined, { numeric: true }));

/** Every filter at once, in the page's default order (page tools use this). */
export function viewRows(d: InvData, f: InvFilter, view: InvView): InvRow[] {
  const parts = partRows(d, f.location);
  const rows: InvRow[] = view === "location" ? locRows(parts) : parts;
  return defaultOrder(byStatus(searchRows(rows, f), f.status));
}

export const classesOf = (parts: readonly Part[]) => [...new Set(parts.map((p) => p.part_class).filter(Boolean))].sort();

export const isLocRow = (r: InvRow): r is LocRow => "locationId" in r;

export function locationsText(r: InvRow): string {
  if (isLocRow(r)) return locLabel(r.location, r.locationId);
  return r.locations.map((l) => `${locLabel(l.location, l.locationId)} ${l.qty}`).join(", ");
}

const PART_HEAD = ["Part no.", "Name", "Class", "Trace", "Locations", "On hand", "UoM", "Reorder point", "Status", "Last change"];
const LOC_HEAD = ["Part no.", "Name", "Class", "Location", "Location name", "On hand", "UoM", "Lots / serials", "Status", "Last change"];

/** The rows as a table (header first) for .xlsx / .csv export. */
export function toTable(rows: readonly InvRow[], view: InvView): (string | number)[][] {
  if (view === "location")
    return [LOC_HEAD, ...rows.map((r) => locLine(r as LocRow))];
  return [PART_HEAD, ...rows.map((r) => partLine(r as PartRow))];
}

const stamp = (iso: string | null) => (iso ? iso.replace("T", " ").slice(0, 16) + "Z" : "");

const partLine = (r: PartRow) => [
  r.part.part_number,
  r.part.name,
  r.part.part_class,
  r.part.trace_level,
  locationsText(r),
  r.qty,
  r.uom,
  r.reorder ?? "",
  r.status,
  stamp(r.updatedAt),
];

const locLine = (r: LocRow) => [
  r.part.part_number,
  r.part.name,
  r.part.part_class,
  locLabel(r.location, r.locationId),
  r.location?.name ?? "",
  r.qty,
  r.uom,
  r.levels.length,
  r.status,
  stamp(r.updatedAt),
];

export const PART_WIDTHS = [150, 260, 110, 80, 260, 90, 50, 90, 60, 130];
export const LOC_WIDTHS = [150, 260, 110, 120, 220, 90, 50, 90, 60, 130];

// ---------- adjust (a stock move) ----------

export interface NewStockMove {
  id: string;
  kind: "adjust";
  lot_id: string | null;
  serial_id: string | null;
  qty: number;
  from_location_id?: string;
  to_location_id?: string;
  reference: string | null;
}

/** The adjust move that sets a stock level to `target` (null when nothing changes). */
export function adjustMove(level: StockLevel, target: number, id: string, reference: string | null): NewStockMove | null {
  const delta = round(target - Number(level.qty));
  if (delta === 0) return null;
  const leg = delta > 0 ? { to_location_id: level.location_id } : { from_location_id: level.location_id };
  return { id, kind: "adjust", lot_id: level.lot_id, serial_id: level.serial_id, qty: Math.abs(delta), ...leg, reference };
}

export function parseQty(raw: string): number | null {
  const s = raw.replace(/,/g, "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? round(n) : null;
}

// ---------- cycle-count import ----------

export interface CountLine {
  level: StockLevel;
  part: Part;
  location: Location | null;
  from: number;
  to: number;
}
export interface CountPlan {
  lines: CountLine[];
  unchanged: number;
  problems: string[];
}

type Cell = string | number | boolean | null;
const PART_COLS = ["part no.", "part no", "part", "part number", "item", "sku", "ipn"];
const LOC_COLS = ["location", "location code", "bin", "warehouse"];
const LOT_COLS = ["lot", "lot code", "batch"];
const QTY_COLS = ["counted", "count", "on hand", "onhand", "qty", "quantity", "qty on hand"];

interface Lookup {
  partByNumber: Map<string, Part>;
  locByCode: Map<string, Location>;
  lotByCode: Map<string, Lot>;
}

export function countLookup(d: InvData, lots: readonly Lot[]): Lookup {
  const locByCode = new Map<string, Location>();
  for (const l of d.locations) {
    locByCode.set(l.name.toLowerCase(), l);
    locByCode.set(l.code.toLowerCase(), l);
  }
  return {
    partByNumber: new Map(d.parts.map((p) => [p.part_number.toLowerCase(), p])),
    locByCode,
    lotByCode: new Map(lots.map((l) => [l.lot_code.toLowerCase(), l])),
  };
}

const cellText = (v: Cell | undefined) => (v === null || v === undefined ? "" : String(v).trim());

/** Match a counted table (header row first) to stock levels: the adjustments it implies. */
export function planCounts(table: Cell[][], d: InvData, lots: readonly Lot[]): CountPlan {
  const head = (table[0] ?? []).map((h) => cellText(h).toLowerCase());
  const col = (names: string[]) => head.findIndex((h) => names.includes(h));
  const ci = { part: col(PART_COLS), loc: col(LOC_COLS), lot: col(LOT_COLS), qty: col(QTY_COLS) };
  if (ci.part < 0 || ci.qty < 0) throw new Error('The first row needs a "Part no." column and a "Counted" (or "On hand") column.');
  const look = countLookup(d, lots);
  const plan: CountPlan = { lines: [], unchanged: 0, problems: [] };
  table.slice(1).forEach((row, i) => countRow(row, i + 2, ci, d, look, plan));
  return plan;
}

function countRow(row: Cell[], n: number, ci: Record<"part" | "loc" | "lot" | "qty", number>, d: InvData, look: Lookup, plan: CountPlan) {
  const pn = cellText(row[ci.part]);
  if (!pn) return;
  const to = parseQty(cellText(row[ci.qty]));
  const part = look.partByNumber.get(pn.toLowerCase());
  if (!part) return void plan.problems.push(`Row ${n}: no part ${pn}`);
  if (to === null) return void plan.problems.push(`Row ${n}: ${pn} needs a count ≥ 0`);
  const found = findLevel(part, ci.loc >= 0 ? cellText(row[ci.loc]) : "", ci.lot >= 0 ? cellText(row[ci.lot]) : "", d, look);
  if (typeof found === "string") return void plan.problems.push(`Row ${n}: ${found}`);
  if (Number(found.qty) === to) return void plan.unchanged++;
  plan.lines.push({ level: found, part, location: d.locById.get(found.location_id) ?? null, from: Number(found.qty), to });
}

/** The one stock level a count line means, or why it can't be told. */
export function findLevel(part: Part, locText: string, lotText: string, d: InvData, look: Lookup): StockLevel | string {
  let levels = d.levelsByPart.get(part.id) ?? [];
  if (locText) {
    const loc = look.locByCode.get(locText.toLowerCase());
    if (!loc) return `no location ${locText}`;
    levels = levels.filter((l) => l.location_id === loc.id);
  }
  if (lotText) {
    const lot = look.lotByCode.get(lotText.toLowerCase());
    levels = levels.filter((l) => l.lot_id === lot?.id);
  }
  if (levels.length === 1) return levels[0];
  const where = `${part.part_number}${locText ? ` at ${locText}` : ""}${lotText ? ` lot ${lotText}` : ""}`;
  if (!levels.length) return `${where} has no stock record; receive it first`;
  return `${where} has ${levels.length} stock records; give its Location and Lot`;
}

/** Stock levels of a part grouped for the detail panel (biggest first). */
export const levelsOf = (r: InvRow) => [...r.levels].sort((a, b) => Number(b.qty) - Number(a.qty));

