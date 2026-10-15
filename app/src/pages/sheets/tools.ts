// Page tools for the spreadsheet-style pages: the Manufacturing sheet (mfg.sheet), Inventory
// (inventory.sheet) and Purchase orders (procurement.orders). They work on each tab's stored
// data ("<kind>/<tab id>"), with the same sample fallback the page shows when nothing is
// stored, and reuse the pages' own model helpers so results match what the person sees.
// Inventory reads and writes Omegastar instead once Settings › Connections has it (see below).
//
// `tab: TAB_ARG` is a getter in every schema: pages/tools.ts imports this module before its own
// `export const TAB_ARG` runs (an import cycle), so reading it while this module evaluates
// would throw.

import { omega } from "../../omega";
import { store } from "../../omega/store";
import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import type { Tab } from "../../omega/types";
import { fromA1, isError, MAX_COLS, MAX_ROWS, nameToCol, type Engine, type Value } from "./formula";
import {
  buildEngine,
  newSheet,
  sampleWorkbook,
  toA1,
  uniqueSheetName,
  validSheetName,
  viewOf,
  type SheetDoc,
  type WorkbookDoc,
} from "./workbook/model";
import { encodeCsv, tableToXlsx } from "./workbook/xlsx";
import { available, location, sampleItems, statusOf, toRows, view, warehousesOf, type Item, type SortKey as InvSortKey, type Status as InvStatus } from "./inventory/data";
import { explain, inventorySource, liveInventory, omegastarCall, omegastarHost, patchLive, recordCount, rowKey, setReorderPoint } from "./inventory/omegastar";
import { agentApi } from "../../shell/agent/api";
import {
  ALL_STATUSES,
  STATUS_LABEL,
  advance,
  canReject,
  createRequest,
  displayId,
  lineTotal,
  matchesQuery,
  nextStatus,
  orderTotal,
  reject,
  sortOrders,
  stageSummary,
  validateRequest,
  type NewRequest,
  type Order,
  type Status as OrderStatus,
} from "./orders/model";
import { sampleOrders } from "./orders/sample";

const MFG = "mfg.sheet";
const INV = "inventory.sheet";
const PO = "procurement.orders";

// ---------- shared helpers ----------

type Args = Record<string, unknown>;

function optString(args: Args, name: string): string | undefined {
  const v = args[name];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

function optNumber(v: unknown, name: string): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/,/g, "").trim()) : NaN;
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
}

function limitOf(args: Args, def: number, max: number): number {
  const n = optNumber(args.limit, "limit");
  if (n === undefined) return def;
  if (!Number.isInteger(n) || n < 1) throw new Error("limit must be a whole number ≥ 1");
  return Math.min(n, max);
}

async function readTab(ctx: ToolContext, kind: string, title: string, args: Args): Promise<Tab> {
  const t = await ctx.findTab(kind, optString(args, "tab"));
  if (!t) throw new Error(`No ${title} tab is open; open one with omega_open_page {"kind": "${kind}"}`);
  return t;
}

const writeTab = (ctx: ToolContext, kind: string, args: Args) => ctx.ensureTab(kind, optString(args, "tab"));

/** One read-modify-write at a time per key, so parallel tool calls don't lose each other's edits. */
const locks = new Map<string, Promise<unknown>>();
function locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const p = prev.then(fn, fn);
  locks.set(key, p);
  const done = () => {
    if (locks.get(key) === p) locks.delete(key);
  };
  p.then(done, done);
  return p;
}

// ---------- mfg.sheet ----------

async function loadWorkbook(key: string): Promise<WorkbookDoc> {
  const d = await store.get<WorkbookDoc>(key).catch(() => undefined);
  return d && d.version === 1 && d.sheets?.length ? d : sampleWorkbook();
}

interface Rect {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

const rectText = (r: Rect) => (r.r0 === r.r1 && r.c0 === r.c1 ? toA1(r.r0, r.c0) : `${toA1(r.r0, r.c0)}:${toA1(r.r1, r.c1)}`);

function usedRect(s: SheetDoc): Rect | null {
  let r: Rect | null = null;
  for (const [a1, raw] of Object.entries(s.cells)) {
    if (raw === "") continue;
    const p = fromA1(a1);
    if (!p) continue;
    if (!r) r = { r0: p.row, c0: p.col, r1: p.row, c1: p.col };
    else {
      r.r0 = Math.min(r.r0, p.row);
      r.c0 = Math.min(r.c0, p.col);
      r.r1 = Math.max(r.r1, p.row);
      r.c1 = Math.max(r.c1, p.col);
    }
  }
  // The used range starts at A1, as in Excel's "A1:I30".
  return r && { r0: 0, c0: 0, r1: r.r1, c1: r.c1 };
}

/** "A1:I10", "B7", "A:C" (whole columns) or "3:8" (whole rows). */
function parseRange(text: string): Rect {
  const bad = () => new Error(`Bad range "${text}": use A1 notation like "A1:I10", "B7", "A:C" or "3:8"`);
  const parts = text.trim().split(":");
  if (parts.length > 2 || !parts[0]) throw bad();
  if (parts.length === 2 && /^[A-Za-z]+$/.test(parts[0]) && /^[A-Za-z]+$/.test(parts[1])) {
    const a = nameToCol(parts[0]);
    const b = nameToCol(parts[1]);
    if (a < 0 || b < 0 || a >= MAX_COLS || b >= MAX_COLS) throw bad();
    return { r0: 0, r1: MAX_ROWS - 1, c0: Math.min(a, b), c1: Math.max(a, b) };
  }
  if (parts.length === 2 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
    const a = parseInt(parts[0], 10) - 1;
    const b = parseInt(parts[1], 10) - 1;
    if (a < 0 || b < 0 || a >= MAX_ROWS || b >= MAX_ROWS) throw bad();
    return { r0: Math.min(a, b), r1: Math.max(a, b), c0: 0, c1: MAX_COLS - 1 };
  }
  const a = fromA1(parts[0]);
  const b = parts.length === 2 ? fromA1(parts[1]) : a;
  if (!a || !b) throw bad();
  return { r0: Math.min(a.row, b.row), r1: Math.max(a.row, b.row), c0: Math.min(a.col, b.col), c1: Math.max(a.col, b.col) };
}

/** "'P3 build plan'!A1:B4" → sheet + range. */
function splitQualified(range: string): { sheet?: string; range: string } {
  const i = range.lastIndexOf("!");
  if (i < 0) return { range };
  let sheet = range.slice(0, i).trim();
  if (sheet.startsWith("'") && sheet.endsWith("'") && sheet.length >= 2) sheet = sheet.slice(1, -1).replace(/''/g, "'");
  return { sheet, range: range.slice(i + 1) };
}

function findSheet(wb: WorkbookDoc, name: string | undefined): SheetDoc {
  if (name === undefined || name.trim() === "") return wb.sheets.find((s) => s.id === wb.active) ?? wb.sheets[0];
  const want = name.trim().toLowerCase();
  const s = wb.sheets.find((x) => x.name.toLowerCase() === want) ?? wb.sheets.find((x) => x.id === name.trim());
  if (!s) throw new Error(`No sheet "${name}" in "${wb.name}"; its sheets: ${wb.sheets.map((x) => `"${x.name}"`).join(", ")}`);
  return s;
}

const jsonValue = (v: Value): string | number | boolean | null => (isError(v) ? v.error : v);

interface CellOut {
  a1: string;
  value: string | number | boolean | null;
  formula?: string;
  display: string;
}

function cellOut(engine: Engine, s: SheetDoc, a1: string): CellOut {
  const v = engine.get(s.name, a1);
  const raw = s.cells[a1] ?? "";
  const out: CellOut = { a1, value: jsonValue(v), display: viewOf(v, s.styles[a1]).text };
  if (raw.startsWith("=")) out.formula = raw;
  return out;
}

const sameValue = (a: Value, b: Value) => a === b || (isError(a) && isError(b) && a.error === b.error) || (Number.isNaN(a) && Number.isNaN(b));

const MAX_READ = 2000;
const MAX_WRITE = 10000;
const MAX_CHANGED = 200;

/** `cells` as {"A1": value} or [{a1, value}] → [[A1, raw]]; validates addresses and values. */
function parseCells(cells: unknown): [string, string][] {
  const out = new Map<string, string>();
  const put = (addr: unknown, value: unknown) => {
    if (typeof addr !== "string") throw new Error("each cell needs an a1 address string");
    const p = fromA1(addr);
    if (!p) throw new Error(`Bad cell address "${addr}": use A1 notation like "B7"`);
    let raw: string;
    if (value === null || value === undefined) raw = "";
    else if (typeof value === "string") raw = value;
    else if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new Error(`${addr}: numbers must be finite`);
      raw = String(value);
    } else if (typeof value === "boolean") raw = value ? "TRUE" : "FALSE";
    else throw new Error(`${addr}: a value must be text, a number, a boolean, or "" to clear`);
    out.set(toA1(p.row, p.col), raw);
  };
  if (Array.isArray(cells)) {
    for (const c of cells) {
      if (!c || typeof c !== "object") throw new Error('cells as an array takes objects like {"a1": "B7", "value": 12}');
      const o = c as Record<string, unknown>;
      put(o.a1, "value" in o ? o.value : o.raw);
    }
  } else if (cells && typeof cells === "object") {
    for (const [a1, v] of Object.entries(cells as Record<string, unknown>)) put(a1, v);
  } else throw new Error('cells is required: {"A1": "text", "B2": 12, "C3": "=SUM(B1:B2)"}');
  if (!out.size) throw new Error("cells is empty");
  if (out.size > MAX_WRITE) throw new Error(`at most ${MAX_WRITE} cells per call`);
  return [...out];
}

const sheetList: PageTool = {
  name: "sheet_list",
  description:
    "Lists the Manufacturing sheet tabs (workbooks) in the session: for each, the tab id, workbook name, active sheet, and its sheets with name, used range (e.g. \"A1:I30\") and cell count. With `tab`, just that one.",
  inputSchema: { type: "object", properties: { get tab() { return TAB_ARG; } }, additionalProperties: false },
  acts: false,
  kinds: [MFG],
  async run(args, ctx) {
    const only = optString(args, "tab");
    let tabs: Tab[];
    if (only) {
      const t = await ctx.findTab(MFG, only);
      tabs = t ? [t] : [];
    } else tabs = Object.values((await ctx.session()).tabsById).filter((t) => t.page.kind === MFG);
    const def = only ? null : await ctx.findTab(MFG);
    if (!tabs.length) return { tabs: [], hint: `No Manufacturing sheet tab is open; open one with omega_open_page {"kind": "${MFG}"}` };
    await store.sync();
    return {
      tabs: await Promise.all(
        tabs.map(async (t) => {
          const wb = await loadWorkbook(`${MFG}/${t.id}`);
          const active = findSheet(wb, undefined);
          return {
            tab: t.id,
            title: t.title,
            ...(def?.id === t.id ? { default: true } : {}),
            workbook: wb.name,
            activeSheet: active.name,
            sheets: wb.sheets.map((s) => {
              const r = usedRect(s);
              return { id: s.id, name: s.name, range: r ? rectText(r) : "", cells: Object.values(s.cells).filter((v) => v !== "").length };
            }),
          };
        }),
      ),
    };
  },
};

const sheetRead: PageTool = {
  name: "sheet_read",
  description:
    "Reads cells from a Manufacturing sheet workbook: rows of non-empty cells as {a1, value (computed), formula (raw, when it starts with \"=\"), display (formatted as shown)}. `range` is A1 notation (\"A1:I10\", \"B7\", \"A:C\", \"'Traveler'!A1:G20\"); default the sheet's used range. At most 2000 cells per call; `more` gives the range to read next.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: see the note at the top
      },
      sheet: { type: "string", description: "Sheet name (see sheet_list). Default: the active sheet." },
      range: { type: "string", description: 'A1 range like "A1:I10" or a cell like "B7". Default: the used range.' },
    },
    additionalProperties: false,
  },
  acts: false,
  kinds: [MFG],
  async run(args, ctx) {
    const t = await readTab(ctx, MFG, "Manufacturing sheet", args);
    await store.sync();
    const wb = await loadWorkbook(`${MFG}/${t.id}`);
    const q = splitQualified(optString(args, "range")?.trim() ?? "");
    const s = findSheet(wb, q.sheet ?? optString(args, "sheet"));
    const rect = q.range ? parseRange(q.range) : usedRect(s);
    const base = { tab: t.id, workbook: wb.name, sheet: s.name };
    if (!rect) return { ...base, range: "", cells: 0, rows: [] };
    const hits: { row: number; col: number; a1: string }[] = [];
    for (const [a1, raw] of Object.entries(s.cells)) {
      if (raw === "") continue;
      const p = fromA1(a1);
      if (p && p.row >= rect.r0 && p.row <= rect.r1 && p.col >= rect.c0 && p.col <= rect.c1) hits.push({ ...p, a1 });
    }
    hits.sort((a, b) => a.row - b.row || a.col - b.col);
    let more: string | undefined;
    let shown = hits;
    if (hits.length > MAX_READ) {
      // Cut at a row boundary when the cap falls inside a row (unless that's the only row).
      let n = MAX_READ;
      const cutRow = hits[n].row;
      if (hits[n - 1].row === cutRow && hits[0].row !== cutRow) while (n > 0 && hits[n - 1].row === cutRow) n--;
      shown = hits.slice(0, n);
      more = rectText({ ...rect, r0: hits[n].row });
    }
    const engine = buildEngine(wb);
    const rows: { row: number; cells: CellOut[] }[] = [];
    for (const h of shown) {
      if (rows[rows.length - 1]?.row !== h.row + 1) rows.push({ row: h.row + 1, cells: [] });
      rows[rows.length - 1].cells.push(cellOut(engine, s, h.a1));
    }
    return { ...base, range: rectText(rect), cells: shown.length, rows, ...(more ? { truncated: true, more } : {}) };
  },
};

const sheetWrite: PageTool = {
  name: "sheet_write",
  description:
    'Writes cells in a Manufacturing sheet workbook, as if typed: `cells` is {"B7": 12, "C7": "Gasket", "I7": "=G7*H7"} (or [{a1, value}]); "" clears a cell. Recalculates and saves; returns the written cells\' computed values and the formula cells elsewhere whose values changed.',
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: see the note at the top
      },
      sheet: { type: "string", description: "Sheet name. Default: the active sheet." },
      cells: {
        description: 'A1 address → raw text, number or boolean ("=…" for a formula, "" to clear); or an array of {a1, value}.',
        anyOf: [
          { type: "object", additionalProperties: { type: ["string", "number", "boolean", "null"] } },
          {
            type: "array",
            items: {
              type: "object",
              properties: { a1: { type: "string" }, value: { type: ["string", "number", "boolean", "null"] } },
              required: ["a1", "value"],
              additionalProperties: false,
            },
          },
        ],
      },
    },
    required: ["cells"],
    additionalProperties: false,
  },
  acts: true,
  kinds: [MFG],
  async run(args, ctx) {
    const entries = parseCells(args.cells);
    const t = await writeTab(ctx, MFG, args);
    const key = `${MFG}/${t.id}`;
    return locked(key, async () => {
      await store.sync();
      const wb = await loadWorkbook(key);
      const s = findSheet(wb, optString(args, "sheet"));
      const engine = buildEngine(wb);
      const written = new Set(entries.map(([a1]) => a1));
      // Formula values before the write, to report what changed elsewhere.
      const before: { sheet: SheetDoc; a1: string; v: Value }[] = [];
      for (const x of wb.sheets)
        for (const [a1, raw] of Object.entries(x.cells))
          if (raw.startsWith("=") && !(x.id === s.id && written.has(a1))) before.push({ sheet: x, a1, v: engine.get(x.name, a1) });
      engine.setMany(s.name, entries);
      const cells = { ...s.cells };
      for (const [a1, raw] of entries) {
        if (raw === "") delete cells[a1];
        else cells[a1] = raw;
      }
      const next: SheetDoc = { ...s, cells };
      await store.set(key, { ...wb, sheets: wb.sheets.map((x) => (x.id === s.id ? next : x)) } satisfies WorkbookDoc, { origin: "tool" });
      const changed = before
        .filter((b) => !sameValue(b.v, engine.get(b.sheet.name, b.a1)))
        .map((b) => ({ ...(b.sheet.id === s.id ? {} : { sheet: b.sheet.name }), ...cellOut(engine, b.sheet.id === s.id ? next : b.sheet, b.a1) }));
      return {
        tab: t.id,
        sheet: s.name,
        written: entries.map(([a1, raw]) => (raw === "" ? { a1, cleared: true } : cellOut(engine, next, a1))),
        changed: changed.slice(0, MAX_CHANGED),
        ...(changed.length > MAX_CHANGED ? { changedMore: changed.length - MAX_CHANGED } : {}),
      };
    });
  },
};

const sheetAddSheet: PageTool = {
  name: "sheet_add_sheet",
  description:
    'Adds a sheet to a Manufacturing sheet workbook and makes it the active one (as the page\'s + button does). `name` is optional (default "Sheet N"); 1–31 characters, none of : \\ / ? * [ ]. Returns the new sheet and the workbook\'s sheet names.',
  inputSchema: {
    type: "object",
    properties: { get tab() {
        return TAB_ARG; // lazy: see the note at the top
      }, name: { type: "string", description: "The new sheet's name." } },
    additionalProperties: false,
  },
  acts: true,
  kinds: [MFG],
  async run(args, ctx) {
    const want = optString(args, "name")?.trim();
    if (want !== undefined && want !== "" && !validSheetName(want))
      throw new Error("Sheet names are 1–31 characters, without : \\ / ? * [ ]");
    const t = await writeTab(ctx, MFG, args);
    const key = `${MFG}/${t.id}`;
    return locked(key, async () => {
      await store.sync();
      const wb = await loadWorkbook(key);
      if (want && wb.sheets.some((x) => x.name.toLowerCase() === want.toLowerCase())) throw new Error(`There's already a sheet called "${want}".`);
      const s = newSheet(want || uniqueSheetName(wb));
      const next: WorkbookDoc = { ...wb, sheets: [...wb.sheets, s], active: s.id };
      await store.set(key, next, { origin: "tool" });
      return { tab: t.id, workbook: wb.name, sheet: { id: s.id, name: s.name }, sheets: next.sheets.map((x) => x.name) };
    });
  },
};

// ---------- inventory.sheet ----------
// Two sources, as the page: Omegastar when Settings › Connections has a URL and key (the system
// of record; any open Inventory tab shows the same rows), else the tab's sample rows. In live
// mode inventory_update records counts as adjust stock moves, never overwriting a number.

interface InvSaved {
  version: 1;
  items: Item[];
}

async function loadItems(key: string): Promise<Item[]> {
  const s = await store.get<InvSaved>(key).catch(() => undefined);
  return s?.version === 1 && Array.isArray(s.items) ? s.items : sampleItems();
}

interface InvSource {
  live: boolean;
  server: string;
  host: string;
}

async function invSource(): Promise<InvSource> {
  const s = await agentApi.settings().catch(() => null);
  return { live: inventorySource(s) === "live", server: s?.omegastar.url ?? "", host: omegastarHost(s) };
}

/** Omegastar's rows (a read at most a few seconds old), with the page's error shape. */
async function liveItems(src: InvSource, maxAgeMs = 3_000): Promise<Item[]> {
  try {
    return (await liveInventory({ server: src.server, maxAgeMs })).items;
  } catch (e) {
    const err = explain(e);
    throw new Error(`Omegastar (${src.host}): ${err.message}${err.status ? ` (${err.status} ${err.code})` : ` (${err.code})`}${err.hint ? `. ${err.hint}` : ""}`);
  }
}

const sourceInfo = (src: InvSource) => (src.live ? { source: "omegastar", server: src.host } : { source: "sample" });

const INV_SORT: InvSortKey[] = ["part", "desc", "location", "onHand", "reserved", "available", "reorder", "status", "rfidAt", "source"];
const INV_STATUS: InvStatus[] = ["OK", "Low", "Out"];
/** The page's export column widths (InventoryPage exportXlsx). */
const INV_WIDTHS = [130, 280, 130, 130, 80, 70, 70, 70, 90, 50, 60, 140, 110, 120, 130];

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
  ...(it.live
    ? {
        warehouse: it.warehouse,
        bin: it.bin,
        lot: it.lot ?? null,
        lotStatus: it.live.lotStatus,
        partOnHand: it.partOnHand,
        countable: !it.live.readOnly,
        ...(it.live.readOnly ? { why: it.live.readOnly } : {}),
      }
    : {}),
});

const INV_FILTER_PROPS = {
  search: { type: "string", description: "Matches part no., description, category, location or lot (case-insensitive substring)." },
  status: { type: "string", enum: INV_STATUS, description: "OK, Low (available ≤ reorder point; live: the part's total across locations) or Out (nothing available)." },
  warehouse: { type: "string", description: 'A warehouse, e.g. "Hondo WH-A" (exact name, case-insensitive). Alias: location. Live, a bin code (e.g. "WH-AUS-03") also works.' },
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
  let bin = "";
  if (warehouse) {
    const known = warehousesOf(items);
    const hit = known.find((w) => w.toLowerCase() === warehouse.toLowerCase());
    const binHit = items.find((it) => it.live && it.bin.toLowerCase() === warehouse.toLowerCase())?.bin;
    if (!hit && !binHit) throw new Error(`No warehouse "${warehouse}"; the warehouses: ${known.map((w) => `"${w}"`).join(", ")}`);
    if (hit) warehouse = hit;
    else [bin, warehouse] = [binHit!, ""];
  }
  const sortKey = optString(args, "sort") ?? "status";
  if (!INV_SORT.includes(sortKey as InvSortKey)) throw new Error(`sort must be one of ${INV_SORT.join(", ")}`);
  const dir: 1 | -1 = args.desc === true ? -1 : 1;
  const out = view(items, { q: optString(args, "search") ?? "", warehouse, status: (status ?? "") as InvStatus | "" }, { key: sortKey as InvSortKey, dir });
  return bin ? out.filter((it) => it.bin === bin) : out;
}

/** The tab (sample: required, its rows are its own; live: optional, every tab shows Omegastar). */
async function invTab(ctx: ToolContext, src: InvSource, args: Args): Promise<Tab | null> {
  if (!src.live) return readTab(ctx, INV, "Inventory", args);
  return ctx.findTab(INV, optString(args, "tab"));
}

async function invItems(ctx: ToolContext, args: Args): Promise<{ src: InvSource; tab: Tab | null; items: Item[] }> {
  const src = await invSource();
  const tab = await invTab(ctx, src, args);
  if (src.live) return { src, tab, items: await liveItems(src) };
  await store.sync();
  return { src, tab, items: await loadItems(`${INV}/${tab!.id}`) };
}

const inventoryQuery: PageTool = {
  name: "inventory_query",
  description:
    "Searches the Inventory page's rows (filtered and sorted as the page does): returns {source: omegastar|sample, total, matched, shown, rows: [{part, desc, category, location, onHand, reserved, available, reorder, uom, status, rfidAt, rfidBy}]}, plus the status counts and warehouse names. " +
    "With an Omegastar URL and key in Settings › Connections the rows are Omegastar's stock levels (one per part, location and lot; serialized units at one location share a row) and also carry warehouse, bin, lot, lotStatus, partOnHand and countable; reserved is 0 (Omegastar has no reservations). Default 50 rows, at most 500.",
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
    const limit = limitOf(args, 50, 500);
    const { src, tab, items } = await invItems(ctx, args);
    const rows = invView(items, args);
    const counts: Record<InvStatus, number> = { OK: 0, Low: 0, Out: 0 };
    for (const it of rows) counts[statusOf(it)]++;
    return {
      tab: tab?.id ?? null,
      ...sourceInfo(src),
      total: items.length,
      matched: rows.length,
      shown: Math.min(limit, rows.length),
      counts,
      warehouses: warehousesOf(items),
      rows: rows.slice(0, limit).map(invRow),
    };
  },
};

interface InvUpdate {
  part: string;
  onHand?: number;
  reorder?: number;
  location?: string;
  lot?: string;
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
  const text = (v: unknown, name: string) => {
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v !== "string") throw new Error(`${where}: ${name} must be a string`);
    return v.trim();
  };
  const out: InvUpdate = { part: o.part.trim(), onHand: qty(o.onHand, "onHand"), reorder: qty(o.reorder, "reorder"), location: text(o.location, "location"), lot: text(o.lot, "lot") };
  if (out.onHand === undefined && out.reorder === undefined) throw new Error(`${where}: give onHand and/or reorder`);
  return out;
}

function parseInvUpdates(args: Args): InvUpdate[] {
  const ups: InvUpdate[] = [];
  if (args.part !== undefined) ups.push(parseInvUpdate(args, "part"));
  else if (args.onHand !== undefined || args.reorder !== undefined) throw new Error("part (the part number to change) is required");
  if (args.updates !== undefined) {
    if (!Array.isArray(args.updates)) throw new Error("updates must be an array of {part, onHand?, reorder?}");
    args.updates.forEach((u, i) => ups.push(parseInvUpdate(u, `updates[${i}]`)));
  }
  if (!ups.length) throw new Error("Give part (with onHand and/or reorder) or updates: [{part, onHand?, reorder?}]");
  return ups;
}

const where = (it: Item) => `${it.bin}${it.lot ? ` (${it.lot})` : ""}`;

/** The one live row an onHand count is for: the part, narrowed by location (warehouse or bin) and lot. */
export function pickLiveRow(items: Item[], u: InvUpdate): Item {
  const lc = (s: string) => s.toLowerCase();
  const ofPart = items.filter((it) => lc(it.part) === lc(u.part));
  if (!ofPart.length) throw new Error(`Unknown part: ${u.part} (inventory_query searches parts)`);
  const loc = u.location ? lc(u.location) : "";
  const hits = ofPart.filter((it) => (!loc || lc(it.bin) === loc || lc(it.warehouse) === loc) && (!u.lot || lc(it.lot ?? "") === lc(u.lot)));
  if (hits.length === 1) {
    if (hits[0].live?.readOnly) throw new Error(`${u.part} at ${where(hits[0])}: ${hits[0].live.readOnly}`);
    return hits[0];
  }
  const list = (hits.length ? hits : ofPart).map(where).join(", ");
  if (!hits.length) throw new Error(`${u.part} has no row at ${[u.location, u.lot].filter(Boolean).join(" / ")}; it is at: ${list}`);
  throw new Error(`${u.part} is in ${hits.length} places (${list}); give location (a bin code) and/or lot to say which one was counted`);
}

interface LiveUpdatePlan {
  count?: Item;
  reorderPart?: string;
  u: InvUpdate;
}

/** Live: check every update against Omegastar's rows first, then record them one by one. */
async function updateLive(src: InvSource, tab: Tab | null, ups: InvUpdate[]) {
  const items = await liveItems(src, 0);
  const plans: LiveUpdatePlan[] = ups.map((u) => {
    const count = u.onHand !== undefined ? pickLiveRow(items, u) : undefined;
    const reorderPart = u.reorder !== undefined ? (count ?? items.find((it) => it.part.toLowerCase() === u.part.toLowerCase()))?.live?.partId : undefined;
    if (u.reorder !== undefined && !reorderPart) throw new Error(`Unknown part: ${u.part} (inventory_query searches parts)`);
    return { u, count, reorderPart };
  });
  const moves: unknown[] = [];
  const changed = new Map<string, { onHand?: number; reorder?: number }>();
  const changedParts = new Map<string, number>();
  for (const p of plans) {
    if (p.count) {
      const r = await recordCount(omegastarCall, p.count, p.u.onHand!).catch((e) => {
        throw new Error(`${p.u.part} at ${where(p.count!)}: ${explain(e).message}${moves.length ? ` (${moves.length} earlier move${moves.length > 1 ? "s were" : " was"} recorded)` : ""}`);
      });
      changed.set(rowKey(p.count), { onHand: r.after });
      if (r.move) moves.push({ part: p.count.part, at: where(p.count), before: r.before, after: r.after, ...r.move });
    }
    if (p.reorderPart) {
      await setReorderPoint(omegastarCall, p.reorderPart, p.u.reorder!);
      changedParts.set(p.reorderPart, p.u.reorder!);
    }
  }
  patchLive(src.server, (all) =>
    all.map((it) => {
      const c = changed.get(rowKey(it));
      const r = it.live ? changedParts.get(it.live.partId) : undefined;
      if (!c && r === undefined) return it;
      return { ...it, ...(c ?? {}), ...(r !== undefined ? { reorder: r } : {}) };
    }),
  );
  const fresh = await liveItems(src, 60_000);
  const keys = new Set([...changed.keys(), ...fresh.filter((it) => it.live && changedParts.has(it.live.partId)).map(rowKey)]);
  return { tab: tab?.id ?? null, ...sourceInfo(src), moves, rows: fresh.filter((it) => keys.has(rowKey(it))).map(invRow) };
}

const inventoryUpdate: PageTool = {
  name: "inventory_update",
  description:
    "Changes On hand and/or the reorder point of parts on the Inventory page (numbers ≥ 0). One part with {part, onHand?, reorder?}, or a batch with updates: [{part, onHand?, reorder?}]. Returns the updated rows. " +
    "Sample data: sets the numbers and marks the rows edited, as an inline edit does (all or nothing). " +
    "Omegastar (Settings › Connections has a URL and key): onHand is a counted quantity, recorded as an `adjust` stock move for the difference from what Omegastar has now (never overwritten); a part stocked in several places needs location (bin code or warehouse) and/or lot; serialized rows can't be counted here. reorder PATCHes the part's attrs.reorder_point. " +
    "Every update is checked first, then recorded one by one; the result lists the stock moves.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: see the note at the top
      },
      part: { type: "string", description: "Part number, e.g. HV11-LENS-014." },
      onHand: { type: "number", minimum: 0, description: "New quantity on hand (Omegastar: the counted quantity)." },
      reorder: { type: "number", minimum: 0, description: "New reorder point." },
      location: { type: "string", description: "Omegastar: the bin code (e.g. WH-AUS-03) or warehouse of the row counted, when the part is in several places." },
      lot: { type: "string", description: "Omegastar: the lot code of the row counted, when the part has several lots there." },
      updates: {
        type: "array",
        description: "Several parts at once.",
        items: {
          type: "object",
          properties: {
            part: { type: "string" },
            onHand: { type: "number", minimum: 0 },
            reorder: { type: "number", minimum: 0 },
            location: { type: "string" },
            lot: { type: "string" },
          },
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
    const ups = parseInvUpdates(args);
    const src = await invSource();
    if (src.live) return updateLive(src, await invTab(ctx, src, args), ups);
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
      return { tab: t.id, source: "sample", rows: [...touched].map((i) => invRow(next[i])) };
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
    "Exports Inventory rows with the page's export columns (optionally filtered like inventory_query; from Omegastar when connected, with a Lot column). With `path` (absolute, ending .xlsx or .csv) it writes the file (desktop app only) and returns {path, rows}; without it, returns the CSV text.",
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
    const { src, tab, items } = await invItems(ctx, args);
    const table = toRows(invView(items, args));
    const head = { tab: tab?.id ?? null, ...sourceInfo(src) };
    if (!path) return { ...head, rows: table.length - 1, csv: toCsv(table) };
    if (!omega.isDesktop) throw new Error("Writing a file needs the desktop app; call inventory_export without path to get the CSV.");
    await omega.writeFile(path, ext === "csv" ? encodeCsv(toCsv(table)) : tableToXlsx("Inventory", table, INV_WIDTHS));
    return { ...head, path, rows: table.length - 1 };
  },
};

// ---------- procurement.orders ----------

async function loadOrders(key: string): Promise<Order[]> {
  const v = await store.get<Order[]>(key).catch(() => undefined);
  return Array.isArray(v) && v.length > 0 ? v : sampleOrders();
}

/** Local wall-clock time as yyyy-mm-ddThh:mm:00 (as OrdersPage stamps history). */
function nowIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
}

function parseOrderStatus(v: unknown, name = "status"): OrderStatus {
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  const s = v.trim().toLowerCase();
  const hit = ALL_STATUSES.find((x) => x === s || STATUS_LABEL[x].toLowerCase() === s);
  if (hit) return hit;
  if (s === "cancelled" || s === "canceled") return "rejected";
  throw new Error(`${name} must be one of ${ALL_STATUSES.map((x) => `${x} (${STATUS_LABEL[x]})`).join(", ")}`);
}

function findOrder(orders: Order[], id: unknown): Order {
  if (typeof id !== "string" || !id.trim()) throw new Error("id (a PR or PO number, e.g. PR-2026-0012 or PO-2026-4405) is required");
  const want = id.trim().toLowerCase();
  const o = orders.find((x) => [x.key, x.prId, x.poId, x.netsuitePo].some((k) => k?.toLowerCase() === want));
  if (!o) throw new Error(`No request ${id.trim()} (orders_list shows them)`);
  return o;
}

const allowedNext = (s: OrderStatus): OrderStatus[] => [...(nextStatus(s) ? [nextStatus(s)!] : []), ...(canReject(s) ? ["rejected" as const] : [])];

const orderRow = (o: Order) => ({
  id: displayId(o),
  pr: o.prId,
  ...(o.poId ? { po: o.poId } : {}),
  title: o.title,
  vendor: o.vendor,
  requester: o.requester,
  project: o.project,
  status: o.status,
  total: orderTotal(o.lines),
  needBy: o.needBy,
  created: o.history[0]?.at ?? "",
  updated: o.history[o.history.length - 1]?.at ?? "",
  lines: o.lines.length,
});

const orderFull = (o: Order) => ({
  id: displayId(o),
  ...o,
  lines: o.lines.map((l) => ({ ...l, total: lineTotal(l) })),
  total: orderTotal(o.lines),
  next: allowedNext(o.status),
});

const ordersList: PageTool = {
  name: "orders_list",
  description:
    "Lists purchase requests / POs on the Purchase orders page, newest first: {id (PO number once issued, else PR), title, vendor, requester, project, status, total (USD), needBy, created, updated, lines (count)}, plus counts and totals per status. Statuses: pr, approved, po, received, closed, rejected.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: see the note at the top
      },
      status: { type: "string", enum: ALL_STATUSES, description: "Only this status." },
      search: { type: "string", description: "Words that must all appear in the id, title, vendor, requester, project or line parts." },
      limit: { type: "integer", minimum: 1, maximum: 500, description: "Rows to return (default 50, max 500)." },
    },
    additionalProperties: false,
  },
  acts: false,
  kinds: [PO],
  async run(args, ctx) {
    const t = await readTab(ctx, PO, "Purchase orders", args);
    const status = args.status === undefined || args.status === "" ? null : parseOrderStatus(args.status);
    const search = optString(args, "search") ?? "";
    const limit = limitOf(args, 50, 500);
    await store.sync();
    const orders = await loadOrders(`${PO}/${t.id}`);
    const rows = sortOrders(
      orders.filter((o) => (!status || o.status === status) && matchesQuery(o, search)),
      "id",
      -1,
    );
    return {
      tab: t.id,
      total: orders.length,
      matched: rows.length,
      shown: Math.min(limit, rows.length),
      stages: stageSummary(orders),
      rows: rows.slice(0, limit).map(orderRow),
    };
  },
};

const ordersGet: PageTool = {
  name: "orders_get",
  description:
    "One purchase request / PO with everything: vendor, requester, project, needBy, status and its history, lines [{part, desc, qty, unit, total}], total, notes, and `next` (the statuses orders_set_status accepts from here). `id` is its PR or PO number.",
  inputSchema: {
    type: "object",
    properties: { get tab() {
        return TAB_ARG; // lazy: see the note at the top
      }, id: { type: "string", description: "PR or PO number, e.g. PR-2026-0012 or PO-2026-4405." } },
    required: ["id"],
    additionalProperties: false,
  },
  acts: false,
  kinds: [PO],
  async run(args, ctx) {
    const t = await readTab(ctx, PO, "Purchase orders", args);
    await store.sync();
    const o = findOrder(await loadOrders(`${PO}/${t.id}`), args.id);
    return { tab: t.id, order: orderFull(o) };
  },
};

function parseLines(v: unknown): NewRequest["lines"] {
  if (!Array.isArray(v) || !v.length) throw new Error("lines must be a non-empty array of {part, desc?, qty, unit?}");
  return v.map((l, i) => {
    if (!l || typeof l !== "object") throw new Error(`lines[${i}] must be {part, desc?, qty, unit?}`);
    const o = l as Record<string, unknown>;
    const text = (k: string) => {
      const x = o[k];
      if (x === undefined || x === null) return "";
      if (typeof x !== "string") throw new Error(`lines[${i}].${k} must be a string`);
      return x;
    };
    return {
      part: text("part"),
      desc: text("desc"),
      qty: optNumber(o.qty, `lines[${i}].qty`) ?? 0,
      unit: optNumber(o.unit ?? o.unitCost, `lines[${i}].unit`) ?? 0,
    };
  });
}

const ordersCreate: PageTool = {
  name: "orders_create",
  description:
    "Creates a purchase request (status pr) on the Purchase orders page, as its New request form does: vendor, title, requester and needBy (yyyy-mm-dd) are required, and at least one line {part and/or desc, qty > 0, unit (USD each, default 0)}. Returns the new request with its PR number.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: see the note at the top
      },
      vendor: { type: "string", description: "Vendor name." },
      title: { type: "string", description: "Short title, e.g. \"HV11 lens panels for Hondo phase 2\"." },
      requester: { type: "string", description: "Who is asking (a person's name)." },
      needBy: { type: "string", description: "Need-by date, yyyy-mm-dd." },
      project: { type: "string", description: "Cost center / project." },
      lines: {
        type: "array",
        items: {
          type: "object",
          properties: {
            part: { type: "string", description: "Part number." },
            desc: { type: "string", description: "Description." },
            qty: { type: "number", exclusiveMinimum: 0 },
            unit: { type: "number", minimum: 0, description: "Unit price, USD." },
            unitCost: { type: "number", minimum: 0, description: "Same as unit." },
          },
          required: ["qty"],
          additionalProperties: false,
        },
      },
      notes: { type: "string" },
    },
    required: ["vendor", "title", "requester", "needBy", "lines"],
    additionalProperties: false,
  },
  acts: true,
  kinds: [PO],
  async run(args, ctx) {
    const req: NewRequest = {
      vendor: optString(args, "vendor") ?? "",
      title: optString(args, "title") ?? "",
      requester: optString(args, "requester") ?? "",
      needBy: (optString(args, "needBy") ?? "").trim(),
      project: optString(args, "project") ?? "",
      lines: parseLines(args.lines),
      notes: optString(args, "notes") ?? "",
    };
    const errs = validateRequest(req);
    if (Object.keys(errs).length) throw new Error(Object.values(errs).join("; "));
    const t = await writeTab(ctx, PO, args);
    const key = `${PO}/${t.id}`;
    return locked(key, async () => {
      await store.sync();
      const orders = await loadOrders(key);
      const created = createRequest(orders, req, nowIso());
      await store.set(key, [...orders, created], { origin: "tool" });
      return { tab: t.id, order: orderFull(created) };
    });
  },
};

const ordersSetStatus: PageTool = {
  name: "orders_set_status",
  description:
    "Moves a purchase request one step along pr → approved → po (issues a PO number) → received → closed, or rejects/cancels it (from pr, approved or po), as the page's buttons do. `id` is its PR or PO number; orders_get's `next` lists what's allowed. Returns the order.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: see the note at the top
      },
      id: { type: "string", description: "PR or PO number." },
      status: { type: "string", enum: ALL_STATUSES, description: "The new status." },
    },
    required: ["id", "status"],
    additionalProperties: false,
  },
  acts: true,
  kinds: [PO],
  async run(args, ctx) {
    const status = parseOrderStatus(args.status);
    if (typeof args.id !== "string" || !args.id.trim()) throw new Error("id (a PR or PO number) is required");
    const t = await writeTab(ctx, PO, args);
    const key = `${PO}/${t.id}`;
    return locked(key, async () => {
      await store.sync();
      const orders = await loadOrders(key);
      const o = findOrder(orders, args.id);
      if (o.status === status) return { tab: t.id, unchanged: true, order: orderFull(o) };
      const allowed = allowedNext(o.status);
      if (!allowed.includes(status))
        throw new Error(
          `${displayId(o)} is ${STATUS_LABEL[o.status]}; it can go to ${allowed.length ? allowed.map((s) => `${s} (${STATUS_LABEL[s]})`).join(" or ") : "nothing further"}, not ${status}.`,
        );
      const next = status === "rejected" ? reject(orders, o.key, nowIso()) : advance(orders, o.key, nowIso());
      await store.set(key, next, { origin: "tool" });
      return { tab: t.id, order: orderFull(next.find((x) => x.key === o.key)!) };
    });
  },
};

export const sheetsTools: PageTool[] = [
  sheetList,
  sheetRead,
  sheetWrite,
  sheetAddSheet,
  inventoryQuery,
  inventoryUpdate,
  inventoryExport,
  ordersList,
  ordersGet,
  ordersCreate,
  ordersSetStatus,
];
