// The Manufacturing sheet's document: a workbook of sheets of raw cell text (what the user
// typed, "=..." for formulas), plus light styling. Values come from the formula Engine.

import { Engine, fromA1, isError, toA1, formatValue, type Value } from "../formula";
import type { CellView } from "../grid/Grid";

export type NumFmt = "general" | "number" | "integer" | "usd" | "percent" | "date";

export const NUM_FORMATS: { id: NumFmt; label: string; excel: string | null }[] = [
  { id: "general", label: "General", excel: null },
  { id: "number", label: "Number (1,234.56)", excel: "#,##0.00" },
  { id: "integer", label: "Integer (1,234)", excel: "#,##0" },
  { id: "usd", label: "Currency ($)", excel: '"$"#,##0.00' },
  { id: "percent", label: "Percent", excel: "0.0%" },
  { id: "date", label: "Date", excel: "yyyy-mm-dd" },
];

export interface CellStyle {
  b?: boolean;
  fmt?: NumFmt;
}

export interface SheetDoc {
  id: string;
  name: string;
  /** A1 → raw text. */
  cells: Record<string, string>;
  /** A1 → style. */
  styles: Record<string, CellStyle>;
  /** column index → width in px. */
  colWidths: Record<number, number>;
}

export interface WorkbookDoc {
  version: 1;
  name: string;
  sheets: SheetDoc[];
  active: string;
}

let seq = 0;
export const sheetId = () => `sh-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export const newSheet = (name: string, id = sheetId()): SheetDoc => ({ id, name, cells: {}, styles: {}, colWidths: {} });

export function uniqueSheetName(doc: WorkbookDoc, base = "Sheet"): string {
  const names = new Set(doc.sheets.map((s) => s.name.toLowerCase()));
  if (!names.has(base.toLowerCase()) && base !== "Sheet") return base;
  for (let i = doc.sheets.length + 1; ; i++) if (!names.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

/** Sheet names Excel accepts: 1–31 chars, none of : \ / ? * [ ]. */
export function validSheetName(name: string): boolean {
  return name.trim().length > 0 && name.length <= 31 && !/[:\\/?*[\]]/.test(name);
}

export function buildEngine(doc: WorkbookDoc, today?: () => Date): Engine {
  const e = new Engine(today ? { today } : undefined);
  for (const s of doc.sheets) e.addSheet(s.name);
  for (const s of doc.sheets) e.load(s.name, s.cells);
  return e;
}

// ---------- display ----------

const nf = new Map<string, Intl.NumberFormat>();
const fmtr = (key: string, o: Intl.NumberFormatOptions) => {
  let f = nf.get(key);
  if (!f) nf.set(key, (f = new Intl.NumberFormat("en-US", o)));
  return f;
};

/** Excel serial day number → yyyy-mm-dd. */
export function serialToISO(serial: number): string {
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial * 86400000);
  return new Date(ms).toISOString().slice(0, 10);
}

export function formatNumber(n: number, fmt: NumFmt = "general"): string {
  switch (fmt) {
    case "number":
      return fmtr("n", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
    case "integer":
      return fmtr("i", { maximumFractionDigits: 0 }).format(n);
    case "usd":
      return fmtr("usd", { style: "currency", currency: "USD" }).format(n);
    case "percent":
      return fmtr("pct", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n);
    case "date":
      return Number.isFinite(n) ? serialToISO(n) : String(n);
    default:
      return formatValue(n);
  }
}

export function viewOf(v: Value, style?: CellStyle): CellView {
  if (v === null || v === "") return { text: "", bold: style?.b };
  if (isError(v)) return { text: v.error, align: "center", error: true, bold: style?.b };
  if (typeof v === "number") return { text: formatNumber(v, style?.fmt), align: "right", bold: style?.b };
  if (typeof v === "boolean") return { text: v ? "TRUE" : "FALSE", align: "center", bold: style?.b };
  return { text: v, align: "left", bold: style?.b };
}

// ---------- new workbook ----------

/** What a new Manufacturing sheet starts as: one empty sheet (the live tabs bring Omegastar's data). */
export function emptyWorkbook(): WorkbookDoc {
  return { version: 1, name: "Workbook", sheets: [newSheet("Sheet 1", "sh-1")], active: "sh-1" };
}

/** Cells in a rectangle, for styling a selection. */
export function* cellsIn(r0: number, c0: number, r1: number, c1: number): Generator<string> {
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) yield toA1(r, c);
}

export { fromA1, toA1 };
