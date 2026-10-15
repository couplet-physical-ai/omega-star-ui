// Page tools for Inventory (inventory.sheet), over Omegastar's mirror like the page: query,
// update (an adjust stock move / the reorder point) and export.
//
// `tab: TAB_ARG` is a getter in every schema: pages/tools.ts imports this module before its own
// `export const TAB_ARG` runs (an import cycle), so reading it while this module evaluates throws.

import { omega } from "../../omega";
import { uuidv7, type Location, type Lot, type Part, type StockLevel } from "../../omega/data";
import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import { encodeCsv, tableToXlsx } from "./workbook/xlsx";
import {
  adjustMove,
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
import { liveMirror, runSteps } from "./live/osTools";
import { step, type Step } from "./live/steps";
import { compareValues, csvOf } from "./live/format";
import { limitOf, optNumber, optString, type Args } from "./toolKit";

const INV = "inventory.sheet";
const tabArg = {
  get tab() {
    return TAB_ARG; // lazy: see the note at the top
  },
};

async function liveInv(ctx: ToolContext, args: Args) {
  const t = await ctx.findTab(INV, optString(args, "tab"));
  const m = await liveMirror("Inventory");
  return { tab: t?.id ?? null, d: invDataNow(), lots: m.rows("lots") as readonly Lot[] };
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

const outRow = (r: InvRow) => ({
  partId: r.part.id,
  part: r.part.part_number,
  name: r.part.name,
  class: r.part.part_class,
  trace: r.part.trace_level,
  ...(isLocRow(r)
    ? { location: locLabel(r.location, r.locationId), locationName: r.location?.name ?? null }
    : { locations: r.locations.map((l) => ({ location: locLabel(l.location, l.locationId), qty: l.qty })) }),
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
    "Searches Omegastar inventory (parts × stock levels × locations, live from the local mirror), filtered and sorted as the Inventory page does. Returns {total, matched, shown, counts: {Out, Low, OK}, locations, rows: [{partId, part, name, class, onHand, uom, reorder, status, locations | location, updatedAt}]}. Default 50 rows, at most 500. Needs Omegastar sign-in.",
  inputSchema: {
    type: "object",
    properties: { ...tabArg, ...FILTER_PROPS, limit: { type: "integer", minimum: 1, maximum: 500, description: "Rows to return (default 50, max 500)." } },
    additionalProperties: false,
  },
  acts: false,
  kinds: [INV],
  async run(args, ctx) {
    const limit = limitOf(args, 50, 500);
    const { tab, d } = await liveInv(ctx, args);
    const { rows } = rowsFor(args, d);
    return {
      tab,
      total: d.parts.length,
      matched: rows.length,
      shown: Math.min(limit, rows.length),
      counts: countStatus(rows),
      locations: d.locations.map((l) => l.code),
      rows: rows.slice(0, limit).map(outRow),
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

/** The writes one update needs (validated up front, so a batch is all or nothing). */
function planUpdate(u: InvUpdate, d: InvData, lots: readonly Lot[], parts: Map<string, Part>): Step[] {
  const part = parts.get(u.part.toLowerCase());
  if (!part) throw new Error(`Unknown part: ${u.part} (inventory_query searches parts)`);
  const out: Step[] = [];
  if (u.onHand !== undefined) {
    const level = findLevel(part, u.location ?? "", u.lot ?? "", d, countLookup(d, lots));
    if (typeof level === "string") throw new Error(`${u.part}: ${level}`);
    const move = adjustMove(level, u.onHand, uuidv7(), "agent adjust");
    if (move) out.push(step("POST", "/stock-moves", move, { type: "stock_levels", row: { ...level, qty: u.onHand } as StockLevel }));
  }
  if (u.reorder !== undefined) {
    const attrs = { ...(part.attrs ?? {}), reorder_point: String(u.reorder) };
    const patched = { ...part, attrs };
    parts.set(u.part.toLowerCase(), patched);
    out.push(step("PATCH", `/parts/${part.id}`, { attrs }, { type: "parts", row: patched }));
  }
  return out;
}

const inventoryUpdate: PageTool = {
  name: "inventory_update",
  description:
    "Changes Omegastar stock: onHand records an adjust stock move that sets one stock level (give location and/or lot when the part is stocked in several places); reorder sets the part's reorder point (attrs.reorder_point). One part {part, location?, lot?, onHand?, reorder?} or updates: [...] (validated all or nothing, then written in order). Returns the parts' rows.",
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
    const { tab, d, lots } = await liveInv(ctx, args);
    const parts = new Map(d.parts.map((p) => [p.part_number.toLowerCase(), p]));
    const steps = ups.flatMap((u) => planUpdate(u, d, lots, parts));
    await runSteps(steps);
    const now = invDataNow();
    const touched = [...new Set(ups.map((u) => parts.get(u.part.toLowerCase())!.id))];
    const rows = touched.map((id) => now.parts.find((p) => p.id === id)).filter((p): p is Part => !!p);
    return { tab, writes: steps.length, rows: rows.map((p) => outRow(partRowFor(p, now))) };
  },
};

const inventoryExport: PageTool = {
  name: "inventory_export",
  description:
    "Exports Omegastar inventory (the Inventory page's columns, filtered like inventory_query) as CSV text, or writes an .xlsx / .csv file to `path` (an absolute path; desktop app only). Returns {csv, rows} or {path, rows}.",
  inputSchema: {
    type: "object",
    properties: { ...tabArg, ...FILTER_PROPS, path: { type: "string", description: "Write to this absolute .xlsx or .csv path instead of returning CSV (desktop app only)." } },
    additionalProperties: false,
  },
  acts: true,
  kinds: [INV],
  async run(args, ctx) {
    const path = optString(args, "path")?.trim();
    if (path && !/\.(xlsx|csv)$/i.test(path)) throw new Error("path must end in .xlsx or .csv");
    if (path && !omega.isDesktop) throw new Error("Writing a file needs the desktop app; leave out path to get CSV text.");
    const { tab, d } = await liveInv(ctx, args);
    const { rows, view } = rowsFor(args, d);
    const table = toTable(rows, view);
    if (!path) return { tab, csv: csvOf(table), rows: rows.length };
    const bytes = /\.csv$/i.test(path) ? encodeCsv(csvOf(table)) : tableToXlsx("Inventory", table, view === "location" ? LOC_WIDTHS : PART_WIDTHS);
    await omega.writeFile(path, bytes);
    return { tab, path, rows: rows.length };
  },
};


export const inventoryTools: PageTool[] = [inventoryQuery, inventoryUpdate, inventoryExport];
