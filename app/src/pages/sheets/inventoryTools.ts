// Page tools for Inventory (inventory.sheet): query, update and export a tab's stored items
// ("inventory.sheet/<tab id>"), with the page's sample fallback and filter/sort helpers.
//
// `tab: TAB_ARG` is a getter in every schema: pages/tools.ts imports this module before its own
// `export const TAB_ARG` runs (an import cycle), so reading it while this module evaluates
// would throw.

import { omega } from "../../omega";
import { store } from "../../omega/store";
import { TAB_ARG, type PageTool } from "../tools";
import { encodeCsv, tableToXlsx } from "./workbook/xlsx";
import { available, location, sampleItems, statusOf, toRows, view, type Item, type SortKey as InvSortKey, type Status as InvStatus } from "./inventory/data";
import { limitOf, locked, optNumber, optString, readTab, writeTab, type Args } from "./toolKit";

const INV = "inventory.sheet";

interface InvSaved {
  version: 1;
  items: Item[];
}

async function loadItems(key: string): Promise<Item[]> {
  const s = await store.get<InvSaved>(key).catch(() => undefined);
  return s?.version === 1 && Array.isArray(s.items) ? s.items : sampleItems();
}

const INV_SORT: InvSortKey[] = ["part", "desc", "location", "onHand", "reserved", "available", "reorder", "status", "rfidAt", "source"];
const INV_STATUS: InvStatus[] = ["OK", "Low", "Out"];
/** The page's export column widths (InventoryPage exportXlsx). */
const INV_WIDTHS = [130, 280, 130, 130, 80, 70, 70, 70, 90, 50, 60, 140, 110, 120];

const invRow = (it: Item) => ({
  part: it.part,
  desc: it.desc,
  category: it.category,
  location: location(it),
  onHand: it.onHand,
  reserved: it.reserved,
  available: available(it),
  reorder: it.reorder,
  uom: it.uom,
  status: statusOf(it),
  rfidAt: it.rfidAt,
  rfidBy: it.rfidBy,
  ...(it.edited ? { edited: true } : {}),
});

const INV_FILTER_PROPS = {
  search: { type: "string", description: "Matches part no., description, category or location (case-insensitive substring)." },
  status: { type: "string", enum: INV_STATUS, description: "OK, Low (available ≤ reorder point) or Out (nothing available)." },
  warehouse: { type: "string", description: 'A warehouse, e.g. "Hondo WH-A" (exact name, case-insensitive). Alias: location.' },
  location: { type: "string", description: "Same as warehouse." },
  sort: { type: "string", enum: INV_SORT, description: "Sort column. Default: status (Out, Low, OK), then part." },
  desc: { type: "boolean", description: "Sort descending." },
} as const;

/** The page's filter + sort from tool args, and the matching items. */
function invView(items: Item[], args: Args): Item[] {
  const status = optString(args, "status");
  if (status !== undefined && status !== "" && !INV_STATUS.includes(status as InvStatus))
    throw new Error(`status must be one of ${INV_STATUS.join(", ")}`);
  let warehouse = (optString(args, "warehouse") ?? optString(args, "location") ?? "").trim();
  if (warehouse) {
    const known = [...new Set(items.map((it) => it.warehouse))];
    const hit = known.find((w) => w.toLowerCase() === warehouse.toLowerCase());
    if (!hit) throw new Error(`No warehouse "${warehouse}"; the warehouses: ${known.map((w) => `"${w}"`).join(", ")}`);
    warehouse = hit;
  }
  const sortKey = optString(args, "sort") ?? "status";
  if (!INV_SORT.includes(sortKey as InvSortKey)) throw new Error(`sort must be one of ${INV_SORT.join(", ")}`);
  const dir: 1 | -1 = args.desc === true ? -1 : 1;
  return view(items, { q: optString(args, "search") ?? "", warehouse, status: (status ?? "") as InvStatus | "" }, { key: sortKey as InvSortKey, dir });
}

const inventoryQuery: PageTool = {
  name: "inventory_query",
  description:
    "Searches the Inventory page's parts (filtered and sorted as the page does): returns {total, matched, shown, rows: [{part, desc, category, location, onHand, reserved, available, reorder, uom, status, rfidAt, rfidBy}]}, plus the status counts and warehouse names. Default 50 rows, at most 500.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: see the note at the top
      },
      ...INV_FILTER_PROPS,
      limit: { type: "integer", minimum: 1, maximum: 500, description: "Rows to return (default 50, max 500)." },
    },
    additionalProperties: false,
  },
  acts: false,
  kinds: [INV],
  async run(args, ctx) {
    const t = await readTab(ctx, INV, "Inventory", args);
    const limit = limitOf(args, 50, 500);
    await store.sync();
    const items = await loadItems(`${INV}/${t.id}`);
    const rows = invView(items, args);
    const counts: Record<InvStatus, number> = { OK: 0, Low: 0, Out: 0 };
    for (const it of rows) counts[statusOf(it)]++;
    return {
      tab: t.id,
      total: items.length,
      matched: rows.length,
      shown: Math.min(limit, rows.length),
      counts,
      warehouses: [...new Set(items.map((it) => it.warehouse))],
      rows: rows.slice(0, limit).map(invRow),
    };
  },
};

interface InvUpdate {
  part: string;
  onHand?: number;
  reorder?: number;
}

function parseInvUpdate(u: unknown, where: string): InvUpdate {
  if (!u || typeof u !== "object") throw new Error(`${where}: expected {part, onHand?, reorder?}`);
  const o = u as Record<string, unknown>;
  if (typeof o.part !== "string" || !o.part.trim()) throw new Error(`${where}: part (a part number) is required`);
  const qty = (v: unknown, name: string) => {
    const n = optNumber(v, `${where}: ${name}`);
    if (n === undefined) return undefined;
    if (n < 0) throw new Error(`${where}: ${name} must be a number ≥ 0`);
    return Math.round(n * 1000) / 1000; // as the page rounds On hand
  };
  const out: InvUpdate = { part: o.part.trim(), onHand: qty(o.onHand, "onHand"), reorder: qty(o.reorder, "reorder") };
  if (out.onHand === undefined && out.reorder === undefined) throw new Error(`${where}: give onHand and/or reorder`);
  return out;
}

const inventoryUpdate: PageTool = {
  name: "inventory_update",
  description:
    "Sets On hand and/or the reorder point of parts on the Inventory page (numbers ≥ 0), marking them edited as an inline edit does. One part with {part, onHand?, reorder?}, or a batch with updates: [{part, onHand?, reorder?}] (all or nothing). Returns the updated rows.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: see the note at the top
      },
      part: { type: "string", description: "Part number, e.g. HV11-LENS-014." },
      onHand: { type: "number", minimum: 0, description: "New quantity on hand." },
      reorder: { type: "number", minimum: 0, description: "New reorder point." },
      updates: {
        type: "array",
        description: "Several parts at once.",
        items: {
          type: "object",
          properties: { part: { type: "string" }, onHand: { type: "number", minimum: 0 }, reorder: { type: "number", minimum: 0 } },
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
    const ups: InvUpdate[] = [];
    if (args.part !== undefined) ups.push(parseInvUpdate(args, "part"));
    else if (args.onHand !== undefined || args.reorder !== undefined) throw new Error("part (the part number to change) is required");
    if (args.updates !== undefined) {
      if (!Array.isArray(args.updates)) throw new Error("updates must be an array of {part, onHand?, reorder?}");
      args.updates.forEach((u, i) => ups.push(parseInvUpdate(u, `updates[${i}]`)));
    }
    if (!ups.length) throw new Error("Give part (with onHand and/or reorder) or updates: [{part, onHand?, reorder?}]");
    const t = await writeTab(ctx, INV, args);
    const key = `${INV}/${t.id}`;
    return locked(key, async () => {
      await store.sync();
      const items = await loadItems(key);
      const index = new Map(items.map((it, i) => [it.part.toLowerCase(), i]));
      const missing = ups.filter((u) => !index.has(u.part.toLowerCase())).map((u) => u.part);
      if (missing.length) throw new Error(`Unknown part${missing.length > 1 ? "s" : ""}: ${missing.join(", ")} (inventory_query searches parts)`);
      const next = items.slice();
      const touched = new Set<number>();
      for (const u of ups) {
        const i = index.get(u.part.toLowerCase())!;
        const it = next[i];
        const onHand = u.onHand ?? it.onHand;
        const reorder = u.reorder ?? it.reorder;
        if (onHand !== it.onHand || reorder !== it.reorder) next[i] = { ...it, onHand, reorder, edited: true };
        touched.add(i);
      }
      await store.set(key, { version: 1, items: next } satisfies InvSaved, { origin: "tool" });
      return { tab: t.id, rows: [...touched].map((i) => invRow(next[i])) };
    });
  },
};

const csvField = (v: string | number | boolean | null) => {
  const s = v === null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows: (string | number | boolean | null)[][]) => rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";

const inventoryExport: PageTool = {
  name: "inventory_export",
  description:
    "Exports Inventory rows with the page's export columns (optionally filtered like inventory_query). With `path` (absolute, ending .xlsx or .csv) it writes the file (desktop app only) and returns {path, rows}; without it, returns the CSV text.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: see the note at the top
      },
      path: { type: "string", description: "Where to write, e.g. /Users/me/Desktop/inventory.xlsx (.xlsx or .csv)." },
      ...INV_FILTER_PROPS,
    },
    additionalProperties: false,
  },
  acts: true,
  kinds: [INV],
  async run(args, ctx) {
    const path = optString(args, "path")?.trim();
    const ext = path ? /\.(xlsx|csv)$/i.exec(path)?.[1]?.toLowerCase() : undefined;
    if (path && !ext) throw new Error("path must end in .xlsx or .csv");
    const t = await readTab(ctx, INV, "Inventory", args);
    await store.sync();
    const items = await loadItems(`${INV}/${t.id}`);
    const table = toRows(invView(items, args));
    if (!path) return { tab: t.id, rows: table.length - 1, csv: toCsv(table) };
    if (!omega.isDesktop) throw new Error("Writing a file needs the desktop app; call inventory_export without path to get the CSV.");
    await omega.writeFile(path, ext === "csv" ? encodeCsv(toCsv(table)) : tableToXlsx("Inventory", table, INV_WIDTHS));
    return { tab: t.id, path, rows: table.length - 1 };
  },
};

export const inventoryTools: PageTool[] = [inventoryQuery, inventoryUpdate, inventoryExport];
