// Page tools for Inventory (inventory.sheet) over Omegastar's mirror, like the page: query,
// update (a count is an adjust stock move for the difference from Omegastar's quantity now; the
// reorder point is a PATCH of the part) and export.

import { omega } from "../../omega";
import { data, type Location, type Lot, type Part, type StockLevel } from "../../omega/data";
import { hostOf } from "../../shell/osFormat";
import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import { encodeCsv, tableToXlsx } from "./workbook/xlsx";
import { saveFile } from "./workbook/files";
import {
  countLookup,
  countStatus,
  findLevel,
  isLocRow,
  locLabel,
  LOC_WIDTHS,
  partRowFor,
  PART_WIDTHS,
  STOCK_STATUSES,
  toTable,
  viewRows,
  type InvData,
  type InvFilter,
  type InvRow,
  type InvView,
  type StockStatus,
} from "./inventory/model";
import { invDataNow } from "./inventory/useInvData";
import { errorLine, recordCount, setReorderPoint } from "./inventory/omegastar";
import { liveMirror } from "./live/osTools";
import { compareValues, csvOf } from "./live/format";
import { limitOf, optNumber, optString, type Args } from "./toolKit";

const INV = "inventory.sheet";
// A getter: pages/tools.ts imports this module before its `TAB_ARG` is set (an import cycle),
// so reading it while this module evaluates would throw.
const tabArg = {
  get tab() {
    return TAB_ARG;
  },
};

async function liveInv(ctx: ToolContext, args: Args) {
  const t = await ctx.findTab(INV, optString(args, "tab"));
  const m = await liveMirror("Inventory");
  const s = await data.status().catch(() => null);
  return { tab: t?.id ?? null, source: "omegastar" as const, server: hostOf(s?.serverUrl ?? ""), d: invDataNow(), lots: m.rows("lots") as readonly Lot[] };
}

/** The top of a location's parent chain (a bin's warehouse). */
function warehouseOf(l: Location | null, d: InvData): string | null {
  let cur = l;
  for (let i = 0; i < 8 && cur?.parent_id && d.locById.has(cur.parent_id); i++) cur = d.locById.get(cur.parent_id)!;
  return cur?.name ?? null;
}

const SORTS: Record<string, (r: InvRow) => string | number | null> = {
  part: (r) => r.part.part_number,
  name: (r) => r.part.name,
  class: (r) => r.part.part_class,
  location: (r) => (isLocRow(r) ? locLabel(r.location, r.locationId) : (r.locations[0]?.location?.code ?? null)),
  onHand: (r) => r.qty,
  reorder: (r) => r.reorder,
  updated: (r) => r.updatedAt,
};

function findLocation(d: InvData, text: string): Location {
  const t = text.trim().toLowerCase();
  const hit = d.locations.find((l) => l.code.toLowerCase() === t || l.name.toLowerCase() === t || l.id === text.trim());
  if (!hit) throw new Error(`No location "${text}"; locations: ${d.locations.map((l) => l.code).join(", ") || "(none)"}`);
  return hit;
}

function filterOf(args: Args, d: InvData): InvFilter {
  const status = optString(args, "status") ?? "";
  if (status && !STOCK_STATUSES.includes(status as StockStatus)) throw new Error(`status must be one of ${STOCK_STATUSES.join(", ")}`);
  const loc = (optString(args, "location") ?? optString(args, "warehouse") ?? "").trim();
  return { q: optString(args, "search") ?? "", location: loc ? findLocation(d, loc).id : "", cls: optString(args, "class") ?? "", status: status as StockStatus | "" };
}

/** The page's rows for the tool args (filters, view, sort). */
function rowsFor(args: Args, d: InvData): { rows: InvRow[]; view: InvView } {
  const view: InvView = optString(args, "view") === "location" ? "location" : "part";
  const rows = viewRows(d, filterOf(args, d), view);
  const sort = optString(args, "sort");
  if (sort === undefined) return { rows, view };
  const by = SORTS[sort];
  if (!by) throw new Error(`sort must be one of ${Object.keys(SORTS).join(", ")}`);
  const dir = args.desc === true ? -1 : 1;
  return { rows: rows.sort((a, b) => compareValues(by(a), by(b)) * dir), view };
}

const outRow = (r: InvRow, d: InvData) => ({
  partId: r.part.id,
  part: r.part.part_number,
  name: r.part.name,
  class: r.part.part_class,
  trace: r.part.trace_level,
  ...(isLocRow(r)
    ? { location: locLabel(r.location, r.locationId), locationName: r.location?.name ?? null, warehouse: warehouseOf(r.location, d), countable: r.levels.length === 1 }
    : { locations: r.locations.map((l) => ({ location: locLabel(l.location, l.locationId), warehouse: warehouseOf(l.location, d), qty: l.qty })) }),
  onHand: r.qty,
  uom: r.uom,
  reorder: r.reorder,
  status: r.status,
  updatedAt: r.updatedAt,
});

const FILTER_PROPS = {
  search: { type: "string", description: "Words matched against part number, name, description, class and location code/name." },
  status: { type: "string", enum: STOCK_STATUSES, description: "Out (nothing on hand), Low (at or under the part's reorder point) or OK." },
  location: { type: "string", description: 'A location code or name, e.g. "HND-WH-A"; a warehouse includes its bins.' },
  warehouse: { type: "string", description: "Same as location." },
  class: { type: "string", description: "A part class, e.g. assembly, component, consumable." },
  view: { type: "string", enum: ["part", "location"], description: "part (default): one row per part with totals; location: one row per part and location." },
  sort: { type: "string", enum: Object.keys(SORTS), description: "Sort column. Default: status (Out, Low, OK), then part number." },
  desc: { type: "boolean", description: "Sort descending." },
} as const;

const inventoryQuery: PageTool = {
  name: "inventory_query",
  description:
    "Searches Omegastar inventory (parts × stock levels × locations, live from the local mirror), filtered and sorted as the Inventory page does. Returns {source: omegastar, server, total, matched, shown, counts: {Out, Low, OK}, locations, warehouses, rows: [{partId, part, name, class, onHand, uom, reorder, status, locations | location + warehouse + countable, updatedAt}]}. " +
    "onHand is the net of the part's stock levels; a level below zero means more left a place than was ever recorded there (a count to check), so read the levels before trusting a small or zero total. " +
    "location may be a bin code or a warehouse (a warehouse includes its bins). Default 50 rows, at most 500. Needs Omegastar (sign-in or a pasted key).",
  inputSchema: {
    type: "object",
    properties: { ...tabArg, ...FILTER_PROPS, limit: { type: "integer", minimum: 1, maximum: 500, description: "Rows to return (default 50, max 500)." } },
    additionalProperties: false,
  },
  acts: false,
  kinds: [INV],
  async run(args, ctx) {
    const limit = limitOf(args, 50, 500);
    const { tab, source, server, d } = await liveInv(ctx, args);
    const { rows } = rowsFor(args, d);
    return {
      tab,
      source,
      server,
      total: d.parts.length,
      matched: rows.length,
      shown: Math.min(limit, rows.length),
      counts: countStatus(rows),
      locations: d.locations.map((l) => l.code),
      warehouses: d.locations.filter((l) => !l.parent_id).map((l) => l.name),
      rows: rows.slice(0, limit).map((r) => outRow(r, d)),
    };
  },
};

interface InvUpdate {
  part: string;
  location?: string;
  lot?: string;
  onHand?: number;
  reorder?: number;
}

function qtyArg(v: unknown, name: string): number | undefined {
  const n = optNumber(v, name);
  if (n === undefined) return undefined;
  if (n < 0) throw new Error(`${name} must be a number ≥ 0`);
  return Math.round(n * 1000) / 1000;
}

function parseUpdate(u: unknown, where: string): InvUpdate {
  if (!u || typeof u !== "object") throw new Error(`${where}: expected {part, location?, lot?, onHand?, reorder?}`);
  const o = u as Args;
  if (typeof o.part !== "string" || !o.part.trim()) throw new Error(`${where}: part (a part number) is required`);
  const out: InvUpdate = { part: o.part.trim(), location: optString(o, "location"), lot: optString(o, "lot"), onHand: qtyArg(o.onHand, `${where}: onHand`), reorder: qtyArg(o.reorder, `${where}: reorder`) };
  if (out.onHand === undefined && out.reorder === undefined) throw new Error(`${where}: give onHand and/or reorder`);
  return out;
}

function updatesOf(args: Args): InvUpdate[] {
  const ups: InvUpdate[] = [];
  if (args.part !== undefined) ups.push(parseUpdate(args, "part"));
  else if (args.onHand !== undefined || args.reorder !== undefined) throw new Error("part (the part number to change) is required");
  if (args.updates !== undefined) {
    if (!Array.isArray(args.updates)) throw new Error("updates must be an array of {part, location?, lot?, onHand?, reorder?}");
    args.updates.forEach((u, i) => ups.push(parseUpdate(u, `updates[${i}]`)));
  }
  if (!ups.length) throw new Error("Give part (with onHand and/or reorder) or updates: [{part, onHand?, reorder?}]");
  return ups;
}

interface Plan {
  u: InvUpdate;
  part: Part;
  level?: StockLevel;
}

/** Each update checked against the mirror first (unknown part, ambiguous location / lot), before any write. */
function planUpdate(u: InvUpdate, d: InvData, lots: readonly Lot[], parts: Map<string, Part>): Plan {
  const part = parts.get(u.part.toLowerCase());
  if (!part) throw new Error(`Unknown part: ${u.part} (inventory_query searches parts)`);
  if (u.onHand === undefined) return { u, part };
  const level = findLevel(part, u.location ?? "", u.lot ?? "", d, countLookup(d, lots));
  if (typeof level === "string") throw new Error(`${u.part}: ${level}`);
  return { u, part, level };
}

const lotLabel = (l: StockLevel, lots: Map<string, Lot>) => (l.lot_id ? (lots.get(l.lot_id)?.lot_code ?? l.lot_id) : l.serial_id ? `serial ${l.serial_id.slice(-6)}` : "");
const whereOf = (l: StockLevel, d: InvData, lots: Map<string, Lot>) => [locLabel(d.locById.get(l.location_id) ?? null, l.location_id), lotLabel(l, lots)].filter(Boolean).join(" · ");

async function applyPlan(p: Plan, at: string, moves: unknown[]) {
  if (p.level) {
    const r = await recordCount(p.level, p.u.onHand!, "agent count");
    if (r.move) moves.push({ part: p.part.part_number, at, before: r.before, after: r.after, ...r.move });
  }
  if (p.u.reorder !== undefined) await setReorderPoint(p.part, p.u.reorder);
}

function planError(p: Plan, at: string, e: unknown, done: number): Error {
  const where = at ? " at " + at : "";
  const earlier = done === 1 ? " (1 earlier move was recorded)" : done > 1 ? " (" + done + " earlier moves were recorded)" : "";
  return new Error(p.part.part_number + where + ": " + errorLine(e) + earlier);
}

/** Record the plans in order; a failure says which update and how many moves were already recorded. */
async function applyPlans(plans: Plan[], d: InvData, lots: readonly Lot[]) {
  const byId = new Map(lots.map((l) => [l.id, l]));
  const moves: unknown[] = [];
  for (const p of plans) {
    const at = p.level ? whereOf(p.level, d, byId) : "";
    try {
      await applyPlan(p, at, moves);
    } catch (e) {
      throw planError(p, at, e, moves.length);
    }
  }
  return moves;
}

const inventoryUpdate: PageTool = {
  name: "inventory_update",
  description:
    "Changes Omegastar stock: onHand is a counted quantity, recorded as an adjust stock move for the difference from what Omegastar has now (read fresh, never overwritten); give location (bin code or warehouse) and/or lot when the part is stocked in several places. " +
    "reorder sets the part's reorder point (attrs.reorder_point; the other attrs are kept). One part {part, location?, lot?, onHand?, reorder?} or updates: [...]: every update is checked first, then recorded one by one. Returns {moves: [{part, at, before, after, id, qty, ...}], rows}.",
  inputSchema: {
    type: "object",
    properties: {
      ...tabArg,
      part: { type: "string", description: "Part number, e.g. P3-LENS-01." },
      location: { type: "string", description: "Location code or name of the stock level (when the part is stocked in several)." },
      lot: { type: "string", description: "Lot code of the stock level (when several lots share a location)." },
      onHand: { type: "number", minimum: 0, description: "The counted quantity; the difference is recorded as an adjust stock move." },
      reorder: { type: "number", minimum: 0, description: "New reorder point (Low at or under it)." },
      updates: {
        type: "array",
        description: "Several changes at once.",
        items: {
          type: "object",
          properties: { part: { type: "string" }, location: { type: "string" }, lot: { type: "string" }, onHand: { type: "number", minimum: 0 }, reorder: { type: "number", minimum: 0 } },
          required: ["part"],
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  acts: true,
  kinds: [INV],
  async run(args, ctx) {
    const ups = updatesOf(args);
    const { tab, source, server, d, lots } = await liveInv(ctx, args);
    const parts = new Map(d.parts.map((p) => [p.part_number.toLowerCase(), p]));
    const plans = ups.map((u) => planUpdate(u, d, lots, parts));
    const moves = await applyPlans(plans, d, lots);
    const now = invDataNow();
    const touched = [...new Set(plans.map((p) => p.part.id))];
    const rows = touched.map((id) => now.parts.find((p) => p.id === id)).filter((p): p is Part => !!p);
    return { tab, source, server, moves, rows: rows.map((p) => outRow(partRowFor(p, now), now)) };
  },
};

const NO_PATH_IN_BROWSER = "In a browser Omega Star can't write to a path on this computer. Leave out path to get the CSV text; a person can download the file from Inventory › Export.";

/** A person's click ran this (no agent caller, and the browser says a gesture is live): a download is fine. */
function byPerson(ctx: ToolContext): boolean {
  const ua = (globalThis.navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return !ctx.caller && !!ua?.isActive;
}

const inventoryExport: PageTool = {
  name: "inventory_export",
  description:
    "Exports Omegastar inventory (part no., name, class, trace, locations, net on hand, UoM, reorder point, status, last change; filtered like inventory_query) as CSV text, or writes an .xlsx / .csv file to `path`. Returns {csv, rows} or {path, rows}. Only the desktop app can write to a path; in a browser leave out `path` and use the CSV text (a person running it from a click gets the file as a download: {downloaded, rows}).",
  inputSchema: {
    type: "object",
    properties: { ...tabArg, ...FILTER_PROPS, path: { type: "string", description: "Write to this absolute .xlsx or .csv path instead of returning CSV. Desktop app only; in a browser a person's click downloads a file of that name." } },
    additionalProperties: false,
  },
  acts: true,
  kinds: [INV],
  async run(args, ctx) {
    const path = optString(args, "path")?.trim();
    if (path && !/\.(xlsx|csv)$/i.test(path)) throw new Error("path must end in .xlsx or .csv");
    const download = !!path && !omega.isDesktop;
    if (download && !byPerson(ctx)) throw new Error(NO_PATH_IN_BROWSER);
    const { tab, source, server, d } = await liveInv(ctx, args);
    const { rows, view } = rowsFor(args, d);
    const table = toTable(rows, view);
    if (!path) return { tab, source, server, csv: csvOf(table), rows: rows.length };
    const bytes = /\.csv$/i.test(path) ? encodeCsv(csvOf(table)) : tableToXlsx("Inventory", table, view === "location" ? LOC_WIDTHS : PART_WIDTHS);
    if (download) return { tab, source, server, downloaded: await saveFile(path.split(/[\\/]/).pop()!, bytes), rows: rows.length };
    await omega.writeFile(path, bytes);
    return { tab, source, server, path, rows: rows.length };
  },
};

export const inventoryTools: PageTool[] = [inventoryQuery, inventoryUpdate, inventoryExport];
