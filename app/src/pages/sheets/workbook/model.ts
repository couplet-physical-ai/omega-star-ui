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

// ---------- sample ----------

interface Line {
  sub: string;
  part: string;
  desc: string;
  qty: number;
  cost: number;
}

// Sample numbers for a P3 unit build: plausible, not real Exowatt costs.
const BUILD: Line[] = [
  { sub: "Receiver", part: "P3-RCV-0012", desc: "Receiver assembly, ceramic absorber", qty: 1, cost: 18400 },
  { sub: "Receiver", part: "P3-RCV-0031", desc: "Receiver window gasket set", qty: 2, cost: 310 },
  { sub: "Receiver", part: "P3-RCV-0044", desc: "Thermocouple harness, type K", qty: 4, cost: 86.5 },
  { sub: "Optics (HV11 hive)", part: "HV11-LENS-040", desc: "Fresnel lens panel, 1.0 m²", qty: 40, cost: 212 },
  { sub: "Optics (HV11 hive)", part: "HV11-FRM-002", desc: "Hive frame, galvanized", qty: 1, cost: 6250 },
  { sub: "Optics (HV11 hive)", part: "HV11-TRK-010", desc: "Two-axis tracker drive", qty: 2, cost: 1840 },
  { sub: "Optics (HV11 hive)", part: "HV11-CLN-001", desc: "Lens cleaning brush head", qty: 4, cost: 64 },
  { sub: "Thermal storage", part: "TES-MEDIA-BAS", desc: "Packed-bed media, basalt (tonne)", qty: 38, cost: 145 },
  { sub: "Thermal storage", part: "TES-VSL-001", desc: "Insulated storage vessel", qty: 1, cost: 22800 },
  { sub: "Thermal storage", part: "TES-INS-020", desc: "Mineral wool insulation, 100 mm (m²)", qty: 64, cost: 38.25 },
  { sub: "Power conversion (PCU)", part: "PCU-250K-001", desc: "Power conversion unit, 250 kW", qty: 1, cost: 41500 },
  { sub: "Power conversion (PCU)", part: "PCU-INV-004", desc: "Grid-tie inverter module", qty: 2, cost: 7350 },
  { sub: "Power conversion (PCU)", part: "PCU-BRK-110", desc: "DC breaker, 1000 V", qty: 4, cost: 412 },
  { sub: "Air loop", part: "BLW-7.5HP-02", desc: "Blower, 7.5 hp, high-temp", qty: 2, cost: 3120 },
  { sub: "Air loop", part: "DCT-HT-300", desc: "High-temp duct, 300 mm (m)", qty: 18, cost: 96 },
  { sub: "Air loop", part: "VLV-BTF-300", desc: "Butterfly damper, actuated", qty: 3, cost: 1185 },
  { sub: "Container & BOS", part: "CNT-40HC-001", desc: "40 ft high-cube container, modified", qty: 1, cost: 9800 },
  { sub: "Container & BOS", part: "BOS-CBL-035", desc: "Power cable, 35 mm² (m)", qty: 120, cost: 7.4 },
  { sub: "Container & BOS", part: "BOS-PAD-001", desc: "Equipment pad anchors kit", qty: 1, cost: 640 },
  { sub: "Controls & sensing", part: "CTL-PLC-001", desc: "Unit controller, PLC + I/O", qty: 1, cost: 4200 },
  { sub: "Controls & sensing", part: "CTL-SNS-PT1", desc: "Pressure transmitter", qty: 6, cost: 268 },
  { sub: "Controls & sensing", part: "RFID-UHF-TAG", desc: "UHF RFID asset tag", qty: 60, cost: 0.42 },
  { sub: "Controls & sensing", part: "NET-SW-008", desc: "Industrial Ethernet switch, 8-port", qty: 1, cost: 535 },
];

const PLAN_NAME = "P3 build plan";

function planSheet(): SheetDoc {
  const s = newSheet(PLAN_NAME, "sh-plan");
  const set = (a: string, v: string | number, st?: CellStyle) => {
    s.cells[a] = String(v);
    if (st) s.styles[a] = st;
  };
  set("A1", "P3 build plan — Hondo phase 2", { b: true });
  set("A2", "Sample data — connect NetSuite");
  set("H2", "Units planned", { b: true });
  set("I2", 12, { b: true, fmt: "integer" });
  const heads = ["Unit", "Sub-assembly", "Part no.", "Description", "Qty / unit", "Units planned", "Total qty", "Unit cost", "Extended cost"];
  heads.forEach((h, i) => set(toA1(3, i), h, { b: true }));
  const first = 5;
  BUILD.forEach((l, i) => {
    const r = first + i;
    set(`A${r}`, "P3");
    set(`B${r}`, l.sub);
    set(`C${r}`, l.part);
    set(`D${r}`, l.desc);
    set(`E${r}`, l.qty);
    set(`F${r}`, "=$I$2");
    set(`G${r}`, `=E${r}*F${r}`, { fmt: "integer" });
    set(`H${r}`, l.cost, { fmt: "usd" });
    set(`I${r}`, `=G${r}*H${r}`, { fmt: "usd" });
  });
  const last = first + BUILD.length - 1;
  const t = last + 2;
  set(`A${t}`, "Total", { b: true });
  set(`G${t}`, `=SUM(G${first}:G${last})`, { b: true, fmt: "integer" });
  set(`I${t}`, `=SUM(I${first}:I${last})`, { b: true, fmt: "usd" });
  set(`A${t + 1}`, "Cost per unit");
  set(`I${t + 1}`, `=IFERROR(I${t}/$I$2, 0)`, { fmt: "usd" });
  set(`A${t + 2}`, "Lens panels on order");
  set(`I${t + 2}`, `=SUMIF(B${first}:B${last}, "Optics*", G${first}:G${last})`, { fmt: "integer" });
  set(`A${t + 3}`, "PCU unit cost (lookup)");
  set(`I${t + 3}`, `=VLOOKUP("PCU-250K-001", C${first}:H${last}, 6, FALSE)`, { fmt: "usd" });
  s.colWidths = { 0: 70, 1: 170, 2: 120, 3: 260, 4: 84, 5: 100, 6: 90, 7: 110, 8: 130 };
  return s;
}

const STEPS: [string, string, number][] = [
  ["Kit parts from bin locations (RFID scan)", "Warehouse", 45],
  ["Inspect receiver and window gaskets", "QA", 30],
  ["Mount PCU and inverter modules", "Electrical", 120],
  ["Install blowers and high-temp ducting", "Mechanical", 150],
  ["Fill packed-bed vessel with basalt media", "Thermal", 240],
  ["Wrap vessel insulation", "Thermal", 90],
  ["Assemble HV11 hive frame and tracker drives", "Optics", 180],
  ["Fit Fresnel lens panels", "Optics", 160],
  ["Wire controller I/O and sensors", "Controls", 110],
  ["Leak and pressure test, air loop", "QA", 60],
  ["Power-on and controller self-test", "Controls", 40],
  ["Final inspection and container seal", "QA", 35],
];

function travelerSheet(): SheetDoc {
  const s = newSheet("Traveler", "sh-trav");
  const set = (a: string, v: string | number, st?: CellStyle) => {
    s.cells[a] = String(v);
    if (st) s.styles[a] = st;
  };
  set("A1", "Build traveler — P3 unit", { b: true });
  set("A2", "Sample data — connect NetSuite");
  set("A3", "Traveler no.", { b: true });
  set("B3", "TRV-2026-0418");
  set("A4", "Unit serial", { b: true });
  set("B4", "P3-0014");
  set("A5", "Printed", { b: true });
  set("B5", "=TODAY()", { fmt: "date" });
  set("D3", "BOM cost / unit", { b: true });
  // Cross-sheet: the plan's "Cost per unit" row (totals row + 1).
  set("E3", `='${PLAN_NAME}'!I${5 + BUILD.length + 2}`, { fmt: "usd" });
  set("D4", "Std time (h)", { b: true });
  set("D5", "Complete", { b: true });
  ["Step", "Operation", "Work center", "Std time (min)", "Operator", "Signed off", "Notes"].forEach((h, i) =>
    set(toA1(6, i), h, { b: true }),
  );
  STEPS.forEach(([op, wc, min], i) => {
    const r = 8 + i;
    set(`A${r}`, i + 1);
    set(`B${r}`, op);
    set(`C${r}`, wc);
    set(`D${r}`, min);
    if (i < 4) {
      set(`E${r}`, ["J. Ortiz", "M. Chen", "A. Patel", "J. Ortiz"][i]);
      set(`F${r}`, "TRUE");
    }
  });
  const last = 8 + STEPS.length - 1;
  set(`E4`, `=ROUND(SUM(D8:D${last})/60, 1)`, { fmt: "number" });
  set(`E5`, `=COUNTA(F8:F${last})/COUNT(A8:A${last})`, { fmt: "percent" });
  s.colWidths = { 0: 110, 1: 300, 2: 110, 3: 120, 4: 110, 5: 90, 6: 220 };
  return s;
}

export function sampleWorkbook(): WorkbookDoc {
  return { version: 1, name: "P3 build plan", sheets: [planSheet(), travelerSheet()], active: "sh-plan" };
}

/** Cells in a rectangle, for styling a selection. */
export function* cellsIn(r0: number, c0: number, r1: number, c1: number): Generator<string> {
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) yield toA1(r, c);
}

export { fromA1, toA1 };
