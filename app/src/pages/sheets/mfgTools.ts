// Page tools for the Manufacturing sheet (mfg.sheet): read, write and add sheets in a tab's
// stored workbook ("mfg.sheet/<tab id>"), with the page's sample fallback and model helpers.
//
// `tab: TAB_ARG` is a getter in every schema: pages/tools.ts imports this module before its own
// `export const TAB_ARG` runs (an import cycle), so reading it while this module evaluates
// would throw.

import { store } from "../../omega/store";
import { TAB_ARG, type PageTool } from "../tools";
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
import { locked, optString, readTab, writeTab } from "./toolKit";
import type { Tab } from "../../omega/types";

const MFG = "mfg.sheet";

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

export const mfgTools: PageTool[] = [sheetList, sheetRead, sheetWrite, sheetAddSheet];
