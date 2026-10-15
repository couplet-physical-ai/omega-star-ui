// Page tools for the Manufacturing sheet (mfg.sheet): read, write and add sheets in a tab's
// stored workbook ("mfg.sheet/<tab id>"), with the page's sample fallback and model helpers.
// The live tabs (Work orders, BOM, Traveler) read from Omegastar and are read-only.
//
// `tab: TAB_ARG` is a getter in every schema: pages/tools.ts imports this module before its own
// `export const TAB_ARG` runs (an import cycle), so reading it while this module evaluates
// would throw.

import { store } from "../../omega/store";
import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import { fromA1, isError, MAX_COLS, MAX_ROWS, nameToCol, type Engine, type Value } from "./formula";
import { buildEngine, newSheet, sampleWorkbook, toA1, uniqueSheetName, validSheetName, viewOf, type SheetDoc, type WorkbookDoc } from "./workbook/model";
import { liveSheet, liveSummary, type LiveArgs } from "./mfg/liveSheets";
import { LIVE_NAME, liveKindOf, type LiveKind, type Table } from "./mfg/model";
import { locked, optNumber, optString, readTab, writeTab, type Args } from "./toolKit";
import type { Tab } from "../../omega/types";

const MFG = "mfg.sheet";
const tabArg = {
  get tab() {
    return TAB_ARG; // lazy: see the note at the top
  },
};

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
  let r1 = -1;
  let c1 = -1;
  for (const [a1, raw] of Object.entries(s.cells)) {
    const p = raw === "" ? null : fromA1(a1);
    if (!p) continue;
    r1 = Math.max(r1, p.row);
    c1 = Math.max(c1, p.col);
  }
  // The used range starts at A1, as in Excel's "A1:I30".
  return r1 < 0 ? null : { r0: 0, c0: 0, r1, c1 };
}

const span = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)] as const;

function colsRange(a: string, b: string): Rect | null {
  const [c0, c1] = span(nameToCol(a), nameToCol(b));
  return c0 < 0 || c1 >= MAX_COLS ? null : { r0: 0, r1: MAX_ROWS - 1, c0, c1 };
}

function rowsRange(a: string, b: string): Rect | null {
  const [r0, r1] = span(parseInt(a, 10) - 1, parseInt(b, 10) - 1);
  return r0 < 0 || r1 >= MAX_ROWS ? null : { r0, r1, c0: 0, c1: MAX_COLS - 1 };
}

function cellsRange(a: string, b: string): Rect | null {
  const p = fromA1(a);
  const q = fromA1(b);
  if (!p || !q) return null;
  const [r0, r1] = span(p.row, q.row);
  const [c0, c1] = span(p.col, q.col);
  return { r0, r1, c0, c1 };
}

const isCols = (a: string, b: string) => /^[A-Za-z]+$/.test(a) && /^[A-Za-z]+$/.test(b);
const isRows = (a: string, b: string) => /^\d+$/.test(a) && /^\d+$/.test(b);

/** "A1:I10", "B7", "A:C" (whole columns) or "3:8" (whole rows). */
function parseRange(text: string): Rect {
  const parts = text.trim().split(":");
  const [a, b = parts[0]] = parts;
  const two = parts.length === 2;
  const rect = parts.length > 2 || !a ? null : two && isCols(a, b) ? colsRange(a, b) : two && isRows(a, b) ? rowsRange(a, b) : cellsRange(a, b);
  if (!rect) throw new Error(`Bad range "${text}": use A1 notation like "A1:I10", "B7", "A:C" or "3:8"`);
  return rect;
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
  if (s) return s;
  const names = [...wb.sheets.map((x) => x.name), ...Object.values(LIVE_NAME)].map((n) => JSON.stringify(n)).join(", ");
  throw new Error(`No sheet "${name}" in "${wb.name}"; its sheets: ${names}`);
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

function rawOf(addr: string, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value !== "number") throw new Error(`${addr}: a value must be text, a number, a boolean, or "" to clear`);
  if (!Number.isFinite(value)) throw new Error(`${addr}: numbers must be finite`);
  return String(value);
}

function cellPairs(cells: unknown): [unknown, unknown][] {
  if (Array.isArray(cells))
    return cells.map((c) => {
      if (!c || typeof c !== "object") throw new Error('cells as an array takes objects like {"a1": "B7", "value": 12}');
      const o = c as Record<string, unknown>;
      return [o.a1, "value" in o ? o.value : o.raw];
    });
  if (cells && typeof cells === "object") return Object.entries(cells as Record<string, unknown>);
  throw new Error('cells is required: {"A1": "text", "B2": 12, "C3": "=SUM(B1:B2)"}');
}

/** `cells` as {"A1": value} or [{a1, value}] → [[A1, raw]]; validates addresses and values. */
function parseCells(cells: unknown): [string, string][] {
  const out = new Map<string, string>();
  for (const [addr, value] of cellPairs(cells)) {
    if (typeof addr !== "string") throw new Error("each cell needs an a1 address string");
    const p = fromA1(addr);
    if (!p) throw new Error(`Bad cell address "${addr}": use A1 notation like "B7"`);
    out.set(toA1(p.row, p.col), rawOf(addr, value));
  }
  if (!out.size) throw new Error("cells is empty");
  if (out.size > MAX_WRITE) throw new Error(`at most ${MAX_WRITE} cells per call`);
  return [...out];
}

/** Rejects the live tabs as write targets, with what to do instead. */
function notLive(name: string | undefined) {
  const k = liveKindOf(name);
  if (k) throw new Error(`"${LIVE_NAME[k]}" is read live from Omegastar and is read-only; use Copy to sheet on the page, or write to a workbook sheet`);
}

// ---------- sheet_list ----------

async function listTabs(ctx: ToolContext, only: string | undefined): Promise<Tab[]> {
  if (!only) return Object.values((await ctx.session()).tabsById).filter((t) => t.page.kind === MFG);
  const t = await ctx.findTab(MFG, only);
  return t ? [t] : [];
}

const sheetOut = (s: SheetDoc) => {
  const r = usedRect(s);
  return { id: s.id, name: s.name, range: r ? rectText(r) : "", cells: Object.values(s.cells).filter((v) => v !== "").length };
};

async function tabOut(t: Tab, isDefault: boolean) {
  const wb = await loadWorkbook(`${MFG}/${t.id}`);
  const base = { tab: t.id, title: t.title, ...(isDefault ? { default: true } : {}), workbook: wb.name, activeSheet: findSheet(wb, undefined).name };
  return { ...base, sheets: wb.sheets.map(sheetOut), live: await liveSummary(t).catch((e: Error) => e.message) };
}

const sheetList: PageTool = {
  name: "sheet_list",
  description:
    "Lists the Manufacturing sheet tabs (workbooks) in the session: for each, the tab id, workbook name, active sheet, and its sheets with name, used range (e.g. \"A1:I30\") and cell count; `live` lists the read-only live sheets from Omegastar (\"Live: Work orders\", \"Live: BOM\", \"Live: Traveler\"). With `tab`, just that one.",
  inputSchema: { type: "object", properties: { ...tabArg }, additionalProperties: false },
  acts: false,
  kinds: [MFG],
  async run(args, ctx) {
    const only = optString(args, "tab");
    const tabs = await listTabs(ctx, only);
    const def = only ? null : await ctx.findTab(MFG);
    if (!tabs.length) return { tabs: [], hint: `No Manufacturing sheet tab is open; open one with omega_open_page {"kind": "${MFG}"}` };
    await store.sync();
    return { tabs: await Promise.all(tabs.map((t) => tabOut(t, def?.id === t.id))) };
  },
};

// ---------- sheet_read ----------

interface Hit {
  row: number;
  col: number;
  a1: string;
}

/** At most MAX_READ cells, cut at a row boundary (unless that's the only row); `more` continues. */
function capHits<H extends { row: number }>(hits: H[], rect: Rect): { shown: H[]; more?: string } {
  if (hits.length <= MAX_READ) return { shown: hits };
  let n = MAX_READ;
  const cutRow = hits[n].row;
  if (hits[n - 1].row === cutRow && hits[0].row !== cutRow) while (n > 0 && hits[n - 1].row === cutRow) n--;
  return { shown: hits.slice(0, n), more: rectText({ ...rect, r0: hits[n].row }) };
}

const inRect = (p: { row: number; col: number }, r: Rect) => p.row >= r.r0 && p.row <= r.r1 && p.col >= r.c0 && p.col <= r.c1;

function groupRows<C>(hits: { row: number; cell: C }[]): { row: number; cells: C[] }[] {
  const rows: { row: number; cells: C[] }[] = [];
  for (const h of hits) {
    if (rows[rows.length - 1]?.row !== h.row + 1) rows.push({ row: h.row + 1, cells: [] });
    rows[rows.length - 1].cells.push(h.cell);
  }
  return rows;
}

function readSheet(wb: WorkbookDoc, s: SheetDoc, rect: Rect) {
  const hits: Hit[] = [];
  for (const [a1, raw] of Object.entries(s.cells)) {
    const p = raw === "" ? null : fromA1(a1);
    if (p && inRect(p, rect)) hits.push({ ...p, a1 });
  }
  hits.sort((a, b) => a.row - b.row || a.col - b.col);
  const { shown, more } = capHits(hits, rect);
  const engine = buildEngine(wb);
  const rows = groupRows(shown.map((h) => ({ row: h.row, cell: cellOut(engine, s, h.a1) })));
  return { range: rectText(rect), cells: shown.length, rows, ...(more ? { truncated: true, more } : {}) };
}

/** A live table read like a sheet: header in row 1, values as they show. */
function readTable(table: Table, rect: Rect | null) {
  const width = Math.max(0, ...table.map((r) => r.length));
  const r = rect ?? (table.length ? { r0: 0, c0: 0, r1: table.length - 1, c1: width - 1 } : null);
  if (!r) return { range: "", cells: 0, rows: [] };
  const hits: { row: number; cell: CellOut }[] = [];
  for (let row = r.r0; row <= Math.min(r.r1, table.length - 1); row++)
    for (let col = r.c0; col <= Math.min(r.c1, table[row].length - 1); col++) {
      const v = table[row][col];
      if (v !== "") hits.push({ row, cell: { a1: toA1(row, col), value: v, display: String(v) } });
    }
  const { shown, more } = capHits(hits, r);
  return { range: rectText(r), cells: shown.length, rows: groupRows(shown), ...(more ? { truncated: true, more } : {}) };
}

function liveArgs(args: Args): LiveArgs {
  const build = optNumber(args.build, "build");
  if (build !== undefined && !(build > 0)) throw new Error("build must be above 0");
  return { assembly: optString(args, "assembly"), workOrder: optString(args, "workOrder"), build };
}

async function readLive(kind: LiveKind, t: Tab, args: Args, range: string) {
  const sheet = await liveSheet(kind, liveArgs(args), t);
  const out = readTable(sheet.table, range ? parseRange(range) : null);
  return { tab: t.id, sheet: sheet.name, readOnly: true, ...(sheet.of ? { of: sheet.of } : {}), ...out };
}

const sheetRead: PageTool = {
  name: "sheet_read",
  description:
    "Reads cells from a Manufacturing sheet workbook: rows of non-empty cells as {a1, value (computed), formula (raw, when it starts with \"=\"), display (formatted as shown)}. `range` is A1 notation (\"A1:I10\", \"B7\", \"A:C\", \"'Traveler'!A1:G20\"); default the sheet's used range. At most 2000 cells per call; `more` gives the range to read next. The live sheets (\"Live: Work orders\", \"Live: BOM\" for `assembly` × `build`, \"Live: Traveler\" for `workOrder`) read Omegastar.",
  inputSchema: {
    type: "object",
    properties: {
      ...tabArg,
      sheet: { type: "string", description: 'Sheet name (see sheet_list), or a live sheet like "Live: BOM". Default: the active sheet.' },
      range: { type: "string", description: 'A1 range like "A1:I10" or a cell like "B7". Default: the used range.' },
      assembly: { type: "string", description: 'Live: BOM — the assembly part number (or "P3-UNIT A" with its rev). Default: the page\'s choice.' },
      build: { type: "number", exclusiveMinimum: 0, description: "Live: BOM — units to build (roll-up multiplier, default 1)." },
      workOrder: { type: "string", description: "Live: Traveler — the work order number. Default: the page's choice." },
    },
    additionalProperties: false,
  },
  acts: false,
  kinds: [MFG],
  async run(args, ctx) {
    const t = await readTab(ctx, MFG, "Manufacturing sheet", args);
    const q = splitQualified(optString(args, "range")?.trim() ?? "");
    const name = q.sheet ?? optString(args, "sheet");
    const kind = liveKindOf(name);
    if (kind) return readLive(kind, t, args, q.range);
    await store.sync();
    const wb = await loadWorkbook(`${MFG}/${t.id}`);
    const s = findSheet(wb, name);
    const rect = q.range ? parseRange(q.range) : usedRect(s);
    const base = { tab: t.id, workbook: wb.name, sheet: s.name };
    return rect ? { ...base, ...readSheet(wb, s, rect) } : { ...base, range: "", cells: 0, rows: [] };
  },
};

// ---------- sheet_write ----------

/** Formula cells (outside the written ones) and their values before a write. */
function formulaValues(wb: WorkbookDoc, engine: Engine, s: SheetDoc, written: Set<string>) {
  const before: { sheet: SheetDoc; a1: string; v: Value }[] = [];
  for (const x of wb.sheets)
    for (const [a1, raw] of Object.entries(x.cells)) if (raw.startsWith("=") && !(x.id === s.id && written.has(a1))) before.push({ sheet: x, a1, v: engine.get(x.name, a1) });
  return before;
}

function applyCells(s: SheetDoc, entries: [string, string][]): SheetDoc {
  const cells = { ...s.cells };
  for (const [a1, raw] of entries) {
    if (raw === "") delete cells[a1];
    else cells[a1] = raw;
  }
  return { ...s, cells };
}

async function writeCells(key: string, t: Tab, sheetName: string | undefined, entries: [string, string][]) {
  await store.sync();
  const wb = await loadWorkbook(key);
  const s = findSheet(wb, sheetName);
  const engine = buildEngine(wb);
  const before = formulaValues(wb, engine, s, new Set(entries.map(([a1]) => a1)));
  engine.setMany(s.name, entries);
  const next = applyCells(s, entries);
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
}

const sheetWrite: PageTool = {
  name: "sheet_write",
  description:
    'Writes cells in a Manufacturing sheet workbook, as if typed: `cells` is {"B7": 12, "C7": "Gasket", "I7": "=G7*H7"} (or [{a1, value}]); "" clears a cell. Recalculates and saves; returns the written cells\' computed values and the formula cells elsewhere whose values changed. The live sheets are read-only.',
  inputSchema: {
    type: "object",
    properties: {
      ...tabArg,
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
    const sheet = optString(args, "sheet");
    notLive(sheet);
    const entries = parseCells(args.cells);
    const t = await writeTab(ctx, MFG, args);
    const key = `${MFG}/${t.id}`;
    return locked(key, () => writeCells(key, t, sheet, entries));
  },
};

const sheetAddSheet: PageTool = {
  name: "sheet_add_sheet",
  description:
    'Adds a sheet to a Manufacturing sheet workbook and makes it the active one (as the page\'s + button does). `name` is optional (default "Sheet N"); 1–31 characters, none of : \\ / ? * [ ]. Returns the new sheet and the workbook\'s sheet names.',
  inputSchema: { type: "object", properties: { ...tabArg, name: { type: "string", description: "The new sheet's name." } }, additionalProperties: false },
  acts: true,
  kinds: [MFG],
  async run(args, ctx) {
    const want = optString(args, "name")?.trim();
    if (want !== undefined && want !== "" && !validSheetName(want)) throw new Error("Sheet names are 1–31 characters, without : \\ / ? * [ ]");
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

export const mfgTools: PageTool[] = [sheetList, sheetRead, sheetWrite, sheetAddSheet];
