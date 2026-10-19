// Inventory rows from the Omegastar mirror (per part or per part × location), filters, status,
// export tables, count-import plans and adjust moves. Pure functions the page and tools share.

import type { Location, Lot, Part, StockLevel } from "../../../omega/data";
import { isSimulated, statusWord, type Tone } from "../../../ui/human";
import { numAttr, textAttr } from "../live/format";
import { partName, placeName, rootOf, runOf, runWords, siteLabel } from "../live/places";

export type StockStatus = "OK" | "Low" | "Out";
export const STOCK_STATUSES: StockStatus[] = ["Out", "Low", "OK"];
export type InvView = "part" | "location";

/** What the page shows, finer than the tools' Out / Low / OK: a negative level is never netted away. */
export type StockState = "check" | "low" | "out" | "ok" | "none";
/** The status chips, in the page's order ("none" is behind the footer's "Show never-stocked parts"). */
export const STOCK_STATES: StockState[] = ["check", "low", "out", "ok"];
export const STATE_WORD: Record<StockState, { label: string; tone: Tone; meaning: string }> = {
  check: { label: "Check count", tone: "warn", meaning: "A location shows less than zero: more left it than was ever recorded there. Count it." },
  low: { label: "Running low", tone: "warn", meaning: "At or under the part's reorder point." },
  out: { label: "Out of stock", tone: "bad", meaning: "Was stocked before; none on hand now." },
  ok: { label: "In stock", tone: "ok", meaning: "On hand, above the reorder point." },
  none: { label: "Not stocked", tone: "neutral", meaning: "Never received into any location." },
};
const STATE_RANK: Record<StockState, number> = { check: 0, out: 1, low: 2, ok: 3, none: 4 };

export interface LocQty {
  locationId: string;
  location: Location | null;
  qty: number;
  levels: StockLevel[];
}

interface Base {
  part: Part;
  /** Net of every level (what the tools report); the page shows onHand and short instead. */
  qty: number;
  reorder: number | null;
  uom: string;
  status: StockStatus;
  updatedAt: string | null;
  levels: StockLevel[];
  /** Lowercased search text, built once per mirror change. */
  text: string;
  /** The positive levels added up: what is physically recorded somewhere. */
  onHand: number;
  /** How far below zero the negative levels go, added up (0 when none is). */
  short: number;
  state: StockState;
  sim: boolean;
  /** The part's name in words (sim markers dropped). */
  name: string;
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

/** On hand (positive levels) and short (negative levels, as a positive number). */
export function splitLevels(levels: readonly StockLevel[]): { onHand: number; short: number } {
  let onHand = 0;
  let short = 0;
  for (const l of levels) {
    const q = Number(l.qty);
    if (q > 0) onHand += q;
    else if (q < 0) short -= q;
  }
  return { onHand: round(onHand), short: round(short) };
}

/** A place where a part's levels go below zero: what to count there. */
export interface ShortPlace {
  locationId: string;
  /** The levels below zero here, worst first. */
  levels: StockLevel[];
  /** How far below zero they go, added up (a positive number). */
  short: number;
  /** How many of them are single units (serials): those are counted Here / Not here. */
  units: number;
}

/** Levels below zero grouped by place, the most short first (R1 #2: one place, not one level, per line). */
export function shortPlaces(levels: readonly StockLevel[]): ShortPlace[] {
  const m = new Map<string, ShortPlace>();
  for (const l of levels) {
    const q = Number(l.qty);
    if (!(q < 0)) continue;
    const e = m.get(l.location_id) ?? { locationId: l.location_id, levels: [], short: 0, units: 0 };
    e.levels.push(l);
    e.short = round(e.short - q);
    if (l.serial_id) e.units++;
    m.set(l.location_id, e);
  }
  for (const e of m.values()) e.levels.sort((a, b) => Number(a.qty) - Number(b.qty));
  return [...m.values()].sort((a, b) => b.short - a.short || b.levels.length - a.levels.length);
}

/**
 * The callout's sentence for the worst place: "12 units left Shipping bay D7 without being recorded
 * there." for serials, "3 m more left Rack A than were ever recorded there." for quantities.
 */
export function shortSentence(p: ShortPlace, where: string, unit: string, others: number): string {
  const q = (n: number) => `${n.toLocaleString("en-US")}${unit ? ` ${unit}` : ""}`;
  const head =
    p.units === p.levels.length
      ? `${p.units.toLocaleString("en-US")} ${p.units === 1 ? "unit" : "units"} left ${where} without being recorded there.`
      : `${q(p.short)} more left ${where} than ${p.short === 1 && !unit ? "was" : "were"} ever recorded there.`;
  return others ? `${head} Also short at ${others.toLocaleString("en-US")} other ${others === 1 ? "place" : "places"}.` : head;
}

/** Check count (any level below zero), Not stocked (no levels), Out of stock, Low, In stock. */
export function stateOf(levels: readonly StockLevel[], onHand: number, short: number, reorder: number | null): StockState {
  if (short > 0) return "check";
  if (!levels.length) return "none";
  if (onHand <= 0) return "out";
  if (reorder !== null && onHand <= reorder) return "low";
  return "ok";
}

/** "Cable", "Component", "Kit" ("simulated" is provenance, not a class: the Simulated filter covers it). */
export const classLabel = (cls: string) => (cls === "simulated" ? "Not classified" : statusWord("part_class", cls).label);

/** "By batch", "Individually", "Batch and serial", "No unit tracking". */
export const traceLabel = (t: string) => statusWord("trace_level", t).label;

/** A unit for people: "" for each / ea / pcs (the number stands alone), else the part's unit. */
export const unitOf = (r: { uom: string }) => (/^(ea|each|pcs?|units?)$/i.test(r.uom) ? "" : r.uom);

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

/** "Rack slot A8U": a location by name (its code is for tooltips and chips). */
export const locName = (l: Location | null, id: string) => placeName(l, id);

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

const partText = (p: Part) => [p.part_number, p.name, partName(p), p.description, p.part_class].join("\u0001").toLowerCase();
const locText = (l: LocQty) => (l.location ? `${l.location.code}\u0001${l.location.name}\u0001${placeName(l.location)}` : "").toLowerCase();

/** The display fields every row carries (on hand, short, state, sim, name) for a set of levels. */
function human(p: Part, levels: StockLevel[], reorder: number | null) {
  const { onHand, short } = splitLevels(levels);
  return { onHand, short, state: stateOf(levels, onHand, short, reorder), sim: isSimulated(p), name: partName(p) };
}

function partRow(p: Part, levels: StockLevel[], locById: Map<string, Location>): PartRow {
  const locations = byLocation(levels, locById);
  const qty = round(locations.reduce((n, l) => n + l.qty, 0));
  const reorder = reorderOf(p);
  const text = [partText(p), ...locations.map(locText)].join("\u0001");
  return { key: p.id, part: p, qty, reorder, uom: uomOf(p), status: statusOf(qty, reorder), updatedAt: latest(levels), levels, locations, text, ...human(p, levels, reorder) };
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
      const h = human(r.part, l.levels, r.reorder);
      out.push({ ...r, key: `${r.part.id}:${l.locationId}`, location: l.location, locationId: l.locationId, qty: l.qty, levels: l.levels, status, updatedAt: latest(l.levels), text, ...h });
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

// ---------- the page's view (finer states, simulated toggle) ----------

export interface PageFilter {
  q: string;
  location: string;
  cls: string;
  state: StockState | "";
  /** Hide parts a simulation made up. */
  hideSim: boolean;
  /** Show never-stocked parts (hidden by default unless their chip is picked). */
  never: boolean;
}
export const NO_PAGE_FILTER: PageFilter = { q: "", location: "", cls: "", state: "", hideSim: false, never: false };

/** Search, class and simulated (the state chips count over this). */
export const pageSearch = <R extends InvRow>(rows: readonly R[], f: PageFilter): R[] => searchRows(rows, f).filter((r) => !f.hideSim || !r.sim);

export function countStates(rows: readonly InvRow[]): Record<StockState, number> {
  const c: Record<StockState, number> = { check: 0, low: 0, out: 0, ok: 0, none: 0 };
  for (const r of rows) c[r.state]++;
  return c;
}

/** Per state, how many distinct parts and places the rows cover (the By location summary counts parts, not rows). */
export function spreadStates(rows: readonly InvRow[]): Record<StockState, { parts: number; places: number }> {
  const parts = new Map<StockState, Set<string>>();
  const places = new Map<StockState, Set<string>>();
  for (const r of rows) {
    (parts.get(r.state) ?? parts.set(r.state, new Set()).get(r.state)!).add(r.part.id);
    if ("locationId" in r) (places.get(r.state) ?? places.set(r.state, new Set()).get(r.state)!).add(r.locationId);
  }
  const of = (s: StockState) => ({ parts: parts.get(s)?.size ?? 0, places: places.get(s)?.size ?? 0 });
  return { check: of("check"), low: of("low"), out: of("out"), ok: of("ok"), none: of("none") };
}

/** The state chip (or, with none picked, everything but never-stocked unless asked). */
export const byState = <R extends InvRow>(rows: readonly R[], f: PageFilter): R[] =>
  f.state ? rows.filter((r) => r.state === f.state) : rows.filter((r) => f.never || r.state !== "none");

/** Check count first, then out, low, in stock, never stocked; then by name. */
export const stateOrder = <R extends InvRow>(rows: R[]) =>
  rows.sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || a.name.localeCompare(b.name, undefined, { numeric: true }) || a.part.part_number.localeCompare(b.part.part_number));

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

const PAGE_PART_HEAD = ["Part", "Part no.", "On hand", "Short (below zero)", "Unit", "Where", "Status", "Reorder at", "Class", "Tracked", "Simulated", "Updated"];
const PAGE_LOC_HEAD = ["Part", "Part no.", "Location", "Location code", "On hand", "Short (below zero)", "Unit", "Batches / units", "Status", "Updated"];
const yes = (b: boolean) => (b ? "Yes" : "No");

/** The page's export: names first, the finer status, short kept apart from on hand (codes stay as columns). */
export function pageTable(rows: readonly InvRow[], view: InvView): (string | number)[][] {
  if (view === "location") return [PAGE_LOC_HEAD, ...rows.map((r) => pageLocLine(r as LocRow))];
  return [PAGE_PART_HEAD, ...rows.map((r) => pagePartLine(r as PartRow))];
}

const wherePlain = (r: PartRow) => r.locations.map((l) => `${locName(l.location, l.locationId)} ${l.qty}`).join(", ");
const pagePartLine = (r: PartRow) => [
  r.name, r.part.part_number, r.onHand, r.short, unitOf(r), wherePlain(r), STATE_WORD[r.state].label, r.reorder ?? "", classLabel(r.part.part_class), traceLabel(r.part.trace_level), yes(r.sim), stamp(r.updatedAt),
];
const pageLocLine = (r: LocRow) => [
  r.name, r.part.part_number, locName(r.location, r.locationId), locLabel(r.location, r.locationId), r.onHand, r.short, unitOf(r), r.levels.length, STATE_WORD[r.state].label, stamp(r.updatedAt),
];
export const PAGE_PART_WIDTHS = [240, 150, 80, 90, 50, 300, 100, 80, 110, 120, 80, 130];
export const PAGE_LOC_WIDTHS = [240, 150, 220, 200, 80, 90, 50, 90, 100, 130];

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
  if (!part) return void plan.problems.push(`Row ${n} · we don't know part "${pn}"`);
  const name = partName(part);
  if (to === null) return void plan.problems.push(`Row ${n} · ${name} needs a counted number (0 or more)`);
  const locText = ci.loc >= 0 ? cellText(row[ci.loc]) : "";
  const m = matchLevels(part, locText, ci.lot >= 0 ? cellText(row[ci.lot]) : "", d, look);
  if (m === null) return void plan.problems.push(`Row ${n} · we don't know location "${locText}"`);
  if (m.length !== 1) return void plan.problems.push(`Row ${n} · ${countProblem(name, m.length, locText)}`);
  const found = m[0];
  if (Number(found.qty) === to) return void plan.unchanged++;
  plan.lines.push({ level: found, part, location: d.locById.get(found.location_id) ?? null, from: Number(found.qty), to });
}

const countProblem = (name: string, k: number, locText: string) =>
  k ? `${name} is in ${k} places${locText ? ` at ${locText}` : ""}. Add a Location (and Lot) column.` : `${name} has never been stocked${locText ? ` at ${locText}` : ""}. Receive it on Inbound first.`;

/** The stock levels a count line could mean (a warehouse covers its bins); null for an unknown location. */
function matchLevels(part: Part, locText: string, lotText: string, d: InvData, look: Lookup): StockLevel[] | null {
  let levels = d.levelsByPart.get(part.id) ?? [];
  if (locText) {
    const loc = look.locByCode.get(locText.toLowerCase());
    if (!loc) return null;
    const scope = locationScope(loc.id, d.locations);
    levels = levels.filter((l) => scope.has(l.location_id));
  }
  if (lotText) {
    const lot = look.lotByCode.get(lotText.toLowerCase());
    levels = levels.filter((l) => l.lot_id === lot?.id);
  }
  return levels;
}

/** The one stock level a count line means (a warehouse covers its bins), or why it can't be told. */
export function findLevel(part: Part, locText: string, lotText: string, d: InvData, look: Lookup): StockLevel | string {
  const levels = matchLevels(part, locText, lotText, d, look);
  if (levels === null) return `no location ${locText}`;
  if (levels.length === 1) return levels[0];
  const where = `${part.part_number}${locText ? ` at ${locText}` : ""}${lotText ? ` lot ${lotText}` : ""}`;
  if (!levels.length) return `${where} has no stock record; receive it first`;
  return `${where} has ${levels.length} stock records; give its Location and Lot`;
}

/** A blank count sheet: the columns the import reads, one row per stock level in view. */
export function countSheet(rows: readonly InvRow[], locById: Map<string, Location>, lotCode: (id: string | null) => string): (string | number)[][] {
  const out: (string | number)[][] = [["Part no.", "Location", "Lot", "Counted", "Part", "Location name", "On record"]];
  for (const r of rows)
    for (const l of r.levels) {
      const loc = locById.get(l.location_id) ?? null;
      out.push([r.part.part_number, loc?.code ?? "", lotCode(l.lot_id), "", r.name, placeName(loc, l.location_id), Number(l.qty)]);
    }
  return out;
}
export const COUNT_SHEET_WIDTHS = [170, 230, 230, 80, 240, 220, 80];

/** Stock levels of a part grouped for the detail panel (biggest first). */
export const levelsOf = (r: InvRow) => [...r.levels].sort((a, b) => Number(b.qty) - Number(a.qty));


// ---------- the page's process strip and groups (declutter) ----------

/** The strip's stages (`stage=` in the tab's params; the space Dashboard links to them). */
export type InvStage = "check" | "out" | "low" | "in_stock";
export const INV_STAGES: InvStage[] = ["check", "out", "low", "in_stock"];
export const STAGE_STATE: Record<InvStage, StockState> = { check: "check", out: "out", low: "low", in_stock: "ok" };
const STAGE_OF: Partial<Record<StockState, InvStage>> = { check: "check", out: "out", low: "low", ok: "in_stock" };
/** A row state's stage ("" for never stocked: that's a Filter option, not a stage). */
export const stageOfState = (s: StockState | ""): InvStage | "" => (s ? STAGE_OF[s] ?? "" : "");
/** `stage=` first; an older tab's `status=` (check / low / out / ok / none) still opens the same rows. */
export function stateFromParams(p: Readonly<Record<string, string>>): StockState | "" {
  const st = p.stage;
  if (st !== undefined) return (INV_STAGES as string[]).includes(st) ? STAGE_STATE[st as InvStage] : "";
  const s = p.status ?? "";
  return s === "check" || s === "low" || s === "out" || s === "ok" || s === "none" ? s : "";
}

const plural = (w: string) => (/(s|sh|ch|x)$/i.test(w) ? `${w}es` : /[^aeiou]y$/i.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);

/** The family a part groups under: its own `attrs.family`, else what its name says it is, else its class. */
export function familyOf(p: Part): string {
  const own = textAttr(p.attrs?.family);
  if (own) return own;
  const name = partName(p);
  const n = `${name} ${p.part_number}`;
  if (p.part_class === "kit" || /\bkits?\b/i.test(name) || /-KIT(-|$)/i.test(p.part_number)) return "Kits";
  if (/sub-?assembl/i.test(name)) return "Sub-assemblies";
  if (/^p3 (unit|assembly)\b|black box|thermal module/i.test(name)) return "P3 units";
  if (p.part_class === "cable" || /\b(cables?|harness(es)?|wire)\b/i.test(name) || /\bCBL\b/.test(n)) return "Cables & harnesses";
  if (/\b(fresnel|optics?|lens panels?)\b/i.test(name)) return "Optics";
  if (!p.part_class || p.part_class === "simulated") return "Other parts";
  return plural(classLabel(p.part_class));
}

export interface InvGroup<R extends InvRow = InvRow> {
  key: string;
  label: string;
  rows: R[];
  /** Rows per state, for the header's mix badges. */
  counts: Record<StockState, number>;
  /** The group's worst state rank (check 0 … none 4): attention groups first. */
  worst: number;
}

const ATTENTION: StockState[] = ["check", "out", "low"];
export const needsLook = (g: Pick<InvGroup, "counts">) => ATTENTION.some((s) => g.counts[s] > 0);

/** By part: part families. By location: the site a place sits in ("Austin warehouse"). */
export function groupKeyOf(r: InvRow, locById: Map<string, Location>): string {
  if (!isLocRow(r)) return familyOf(r.part);
  if (!r.location) return "Unknown place";
  return siteLabel(rootOf(r.location, locById));
}

/** Rows (already in the page's order) bucketed into groups, worst first, then by name; rows keep their order. */
export function groupRowsOf<R extends InvRow>(rows: readonly R[], locById: Map<string, Location>): InvGroup<R>[] {
  const m = new Map<string, InvGroup<R>>();
  for (const r of rows) {
    const key = groupKeyOf(r, locById);
    let g = m.get(key);
    if (!g) m.set(key, (g = { key, label: key, rows: [], counts: { check: 0, low: 0, out: 0, ok: 0, none: 0 }, worst: 9 }));
    g.rows.push(r);
    g.counts[r.state]++;
    g.worst = Math.min(g.worst, STATE_RANK[r.state]);
  }
  return [...m.values()].sort((a, b) => a.worst - b.worst || a.label.localeCompare(b.label, undefined, { numeric: true }));
}

/** Same-named parts in one list (eleven "Fresnel lens panel"s) tell themselves apart by run or simulation. */
export function sameNames(rows: readonly InvRow[]): Set<string> {
  const seen = new Map<string, string>();
  const dup = new Set<string>();
  for (const r of rows) {
    const prev = seen.get(r.name);
    if (prev === undefined) seen.set(r.name, r.part.id);
    else if (prev !== r.part.id) dup.add(r.name);
  }
  return dup;
}

/** "Middle East" / "Live demo 0": the run a part's number names, in words, else "". */
export const runLabel = (p: Part) => runWords(runOf(p.part_number));
