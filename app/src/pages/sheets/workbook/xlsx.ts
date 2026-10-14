// .xlsx / .csv in and out with SheetJS. Formulas survive both ways: a raw "=E5*F5" becomes
// cell.f "E5*F5" (with the computed value cached in cell.v), and cell.f comes back as "=…".

import * as XLSX from "xlsx";
import { isError, parseLiteral, type Engine, type Value } from "../formula";
import { fromA1, newSheet, NUM_FORMATS, sheetId, type CellStyle, type NumFmt, type SheetDoc, type WorkbookDoc } from "./model";

const ERR_CODES: Record<string, number> = {
  "#NULL!": 0x00,
  "#DIV/0!": 0x07,
  "#VALUE!": 0x0f,
  "#REF!": 0x17,
  "#NAME?": 0x1d,
  "#NUM!": 0x24,
  "#N/A": 0x2a,
};

function cellOf(raw: string, value: Value, style?: CellStyle): XLSX.CellObject {
  const z = style?.fmt ? NUM_FORMATS.find((f) => f.id === style.fmt)?.excel ?? undefined : undefined;
  const base = (): XLSX.CellObject => {
    if (value === null) return { t: "s", v: "" };
    if (isError(value)) return { t: "e", v: ERR_CODES[value.error] ?? 0x0f, w: value.error };
    if (typeof value === "number") return { t: "n", v: value };
    if (typeof value === "boolean") return { t: "b", v: value };
    return { t: "s", v: value };
  };
  const c = base();
  if (raw.startsWith("=") && raw.length > 1) c.f = raw.slice(1);
  if (z && c.t === "n") c.z = z;
  return c;
}

export function sheetToWorksheet(sheet: SheetDoc, engine: Engine): XLSX.WorkSheet {
  const ws: XLSX.WorkSheet = {};
  let maxR = 0;
  let maxC = 0;
  for (const [a1, raw] of Object.entries(sheet.cells)) {
    if (raw === "") continue;
    const p = fromA1(a1);
    if (!p) continue;
    maxR = Math.max(maxR, p.row);
    maxC = Math.max(maxC, p.col);
    ws[a1] = cellOf(raw, engine.get(sheet.name, a1), sheet.styles[a1]);
  }
  ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } });
  const widths = Object.keys(sheet.colWidths).map(Number);
  if (widths.length) {
    const cols: XLSX.ColInfo[] = [];
    for (let c = 0; c <= Math.max(maxC, ...widths); c++) cols.push(sheet.colWidths[c] ? { wpx: sheet.colWidths[c] } : {});
    ws["!cols"] = cols;
  }
  return ws;
}

export function workbookToXlsx(doc: WorkbookDoc, engine: Engine): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const s of doc.sheets) XLSX.utils.book_append_sheet(wb, sheetToWorksheet(s, engine), s.name);
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true }) as ArrayBuffer;
  return new Uint8Array(out);
}

/** A table of plain values (header row first) → .xlsx bytes. Used by the inventory export. */
export function tableToXlsx(sheetName: string, rows: (string | number | boolean | null)[][], widths?: number[]): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  if (widths) ws["!cols"] = widths.map((wpx) => ({ wpx }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true }) as ArrayBuffer);
}

const csvField = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** One sheet's computed values as CSV (formulas don't survive CSV; that's the format). */
export function sheetToCsv(sheet: SheetDoc, engine: Engine): string {
  const b = engine.bounds(sheet.name);
  const lines: string[] = [];
  for (let r = 0; r < b.rows; r++) {
    const row: string[] = [];
    for (let c = 0; c < b.cols; c++) {
      const v = engine.getRC(sheet.name, r, c);
      row.push(csvField(v === null ? "" : isError(v) ? v.error : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v)));
    }
    lines.push(row.join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

function fmtFromExcel(z: string | undefined): NumFmt | undefined {
  if (!z || z === "General") return undefined;
  if (XLSX.SSF?.is_date?.(z)) return "date";
  if (z.includes("%")) return "percent";
  if (z.includes("$")) return "usd";
  if (/0\.0/.test(z)) return "number";
  if (/#,##0|^0$/.test(z)) return "integer";
  return undefined;
}

/** Text that would read back as something else ("0012" → 12) is kept as text with a leading '. */
const asText = (s: string) => (s !== "" && typeof parseLiteral(s) !== "string") || s.startsWith("'") ? "'" + s : s;

function worksheetToSheet(ws: XLSX.WorkSheet, name: string, csv: boolean): SheetDoc {
  const sheet = newSheet(name, sheetId());
  for (const key of Object.keys(ws)) {
    if (key.startsWith("!")) continue;
    const c = ws[key] as XLSX.CellObject;
    let raw: string;
    if (c.f) raw = "=" + c.f;
    else if (c.t === "n") raw = String(c.v);
    else if (c.t === "b") raw = c.v ? "TRUE" : "FALSE";
    else if (c.t === "e") raw = c.w ?? "#VALUE!";
    else if (c.t === "d") raw = c.v instanceof Date ? c.v.toISOString().slice(0, 10) : String(c.v);
    else if (c.t === "z") continue;
    else {
      const s = String(c.v ?? "");
      // CSV cells are what someone typed (numbers stay numbers), except leading-zero codes.
      raw = s.startsWith("=") ? s : csv ? (/^0\d+$/.test(s.trim()) ? "'" + s : s) : asText(s);
    }
    if (raw === "") continue;
    sheet.cells[key] = raw;
    const fmt = c.t === "n" ? fmtFromExcel(typeof c.z === "string" ? c.z : undefined) : undefined;
    if (fmt) sheet.styles[key] = { fmt };
  }
  const cols = ws["!cols"];
  if (cols)
    cols.forEach((ci, i) => {
      const w = ci?.wpx ?? (ci?.wch ? Math.round(ci.wch * 7 + 5) : undefined);
      if (w && !ci?.hidden) sheet.colWidths[i] = Math.max(32, Math.min(600, w));
    });
  return sheet;
}

/** Reads .xlsx / .xls / .ods / .csv bytes into a workbook named after the file. */
export function readWorkbook(bytes: Uint8Array, fileName: string): WorkbookDoc {
  const isCsv = /\.(csv|tsv|txt)$/i.test(fileName);
  const wb = isCsv
    ? XLSX.read(new TextDecoder().decode(bytes), { type: "string", raw: true })
    : XLSX.read(bytes, { type: "array", cellFormula: true, cellNF: true, cellDates: false, cellStyles: true });
  const base = fileName.replace(/\.[^.]+$/, "") || "Imported";
  const sheets = wb.SheetNames.map((n, i) => worksheetToSheet(wb.Sheets[n], isCsv && i === 0 ? base.slice(0, 31) : n, isCsv));
  if (!sheets.length) sheets.push(newSheet("Sheet 1"));
  return { version: 1, name: base, sheets, active: sheets[0].id };
}

/** Reads the first sheet of a file as rows of plain values (header row first). */
export function readTable(bytes: Uint8Array, fileName: string): (string | number | boolean | null)[][] {
  const isCsv = /\.(csv|tsv|txt)$/i.test(fileName);
  const wb = isCsv ? XLSX.read(new TextDecoder().decode(bytes), { type: "string" }) : XLSX.read(bytes, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true }) as (string | number | boolean | null)[][];
}

export const encodeCsv = (text: string) => new TextEncoder().encode(text);
