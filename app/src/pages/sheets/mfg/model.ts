// The Manufacturing sheet's live tabs, from Omegastar: work orders, a multi-level BOM roll-up
// (bom_lines × part_revisions × parts) and a work order's traveler (step executions with
// performer, verifier, tool calibration and qualification snapshots). Pure functions.

import type { BomLine, Json, Part, PartRevision, Person, Station, StockLevel, Tool, WorkOrder, WorkOrderStatus } from "../../../omega/data";
import { parseLiteral } from "../formula";
import { newSheet, toA1, uniqueSheetName, type SheetDoc, type WorkbookDoc } from "../workbook/model";

export type LiveKind = "wo" | "bom" | "traveler";
export const LIVE_KINDS: LiveKind[] = ["wo", "bom", "traveler"];
export const LIVE_NAME: Record<LiveKind, string> = { wo: "Live: Work orders", bom: "Live: BOM", traveler: "Live: Traveler" };
export const LIVE_LABEL: Record<LiveKind, string> = { wo: "Work orders", bom: "BOM", traveler: "Traveler" };
export const liveKindOf = (name: string | undefined): LiveKind | null => {
  const want = (name ?? "").trim().toLowerCase();
  return LIVE_KINDS.find((k) => LIVE_NAME[k].toLowerCase() === want || `live ${LIVE_LABEL[k].toLowerCase()}` === want) ?? null;
};

export type Cell = string | number;
export type Table = Cell[][];

export interface MfgData {
  parts: Map<string, Part>;
  revs: Map<string, PartRevision>;
  revsByPart: Map<string, PartRevision[]>;
  linesByRev: Map<string, BomLine[]>;
  levelsByPart: Map<string, StockLevel[]>;
  stations: Map<string, Station>;
  tools: Map<string, Tool>;
  people: Map<string, Person>;
}

// ---------- work orders ----------

export const WO_STATUSES: WorkOrderStatus[] = ["open", "in_progress", "complete", "cancelled"];
export const WO_LABEL: Record<WorkOrderStatus, string> = { open: "Open", in_progress: "In progress", complete: "Complete", cancelled: "Cancelled" };
export const WO_TONE: Record<WorkOrderStatus, string> = { open: "pending", in_progress: "warn", complete: "ok", cancelled: "" };

export interface WoRow {
  key: string;
  wo: WorkOrder;
  rev: PartRevision | null;
  part: Part | null;
  station: Station | null;
  text: string;
}

const WO_RANK: Record<WorkOrderStatus, number> = { in_progress: 0, open: 1, complete: 2, cancelled: 3 };

/** Work orders in progress first, then open, then done; newest first within each. */
export function woRows(wos: readonly WorkOrder[], d: MfgData): WoRow[] {
  const rows = wos.map((wo) => {
    const rev = d.revs.get(wo.part_revision_id) ?? null;
    const part = rev ? (d.parts.get(rev.part_id) ?? null) : null;
    const station = wo.station_id ? (d.stations.get(wo.station_id) ?? null) : null;
    const text = [wo.wo_number, wo.notes, part?.part_number, part?.name, station?.code].join("\u0001").toLowerCase();
    return { key: wo.id, wo, rev, part, station, text };
  });
  return rows.sort((a, b) => WO_RANK[a.wo.status] - WO_RANK[b.wo.status] || b.wo.created_at.localeCompare(a.wo.created_at));
}

export function filterWos(rows: readonly WoRow[], q: string, status: WorkOrderStatus | ""): WoRow[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => (!status || r.wo.status === status) && words.every((w) => r.text.includes(w)));
}

export function countWos(rows: readonly WoRow[]): Record<WorkOrderStatus, number> {
  const c: Record<WorkOrderStatus, number> = { open: 0, in_progress: 0, complete: 0, cancelled: 0 };
  for (const r of rows) c[r.wo.status]++;
  return c;
}

const iso = (s: string | null) => (s ? s.replace("T", " ").slice(0, 16) : "");
const txt = (s: string | null | undefined) => s ?? "";

export function woTable(rows: readonly WoRow[]): Table {
  const head = ["WO", "Part no.", "Rev", "Part", "Station", "Status", "Started", "Completed", "Notes"];
  const line = (r: WoRow): Cell[] => [r.wo.wo_number, txt(r.part?.part_number), txt(r.rev?.rev), txt(r.part?.name), txt(r.station?.code), WO_LABEL[r.wo.status], iso(r.wo.started_at), iso(r.wo.completed_at), r.wo.notes];
  return [head, ...rows.map(line)];
}

// ---------- BOM roll-up ----------

export interface BomRow {
  key: string;
  level: number;
  find: string;
  part: Part | null;
  partId: string;
  rev: PartRevision | null;
  qtyPer: number;
  rollup: number;
  onHand: number;
  short: number;
  children: number;
}

const MAX_DEPTH = 12;
const REV_RANK: Record<string, number> = { released: 0, draft: 1, obsolete: 2 };

/** The revision a child part is built from: released (latest) first, then the newest. */
export function currentRev(revs: readonly PartRevision[] | undefined): PartRevision | null {
  if (!revs?.length) return null;
  const rank = (r: PartRevision) => REV_RANK[r.status] ?? 1;
  return [...revs].sort((a, b) => rank(a) - rank(b) || (b.released_at ?? b.created_at).localeCompare(a.released_at ?? a.created_at))[0];
}

export const onHandOf = (levels: readonly StockLevel[] | undefined) => (levels ?? []).reduce((n, l) => n + Number(l.qty), 0);

/** Every line under an assembly revision, depth first, with roll-up quantities for `build` units. */
export function explodeBom(revId: string, d: MfgData, build = 1): BomRow[] {
  const out: BomRow[] = [];
  const walk = (rid: string, level: number, mult: number, path: string, seen: Set<string>) => {
    const lines = [...(d.linesByRev.get(rid) ?? [])].sort((a, b) => a.find_number.localeCompare(b.find_number, undefined, { numeric: true }));
    for (const line of lines) {
      const row = bomRow(line, level, mult, path, d);
      out.push(row);
      if (row.rev && level < MAX_DEPTH && !seen.has(row.rev.id)) walk(row.rev.id, level + 1, row.rollup, row.key, new Set([...seen, row.rev.id]));
    }
  };
  walk(revId, 1, build, "", new Set([revId]));
  return out;
}

function bomRow(line: BomLine, level: number, mult: number, path: string, d: MfgData): BomRow {
  const rev = currentRev(d.revsByPart.get(line.child_part_id));
  const children = rev ? (d.linesByRev.get(rev.id)?.length ?? 0) : 0;
  const rollup = Math.round(Number(line.qty) * mult * 1000) / 1000;
  const onHand = onHandOf(d.levelsByPart.get(line.child_part_id));
  const short = children ? 0 : Math.max(0, Math.round((rollup - Math.max(0, onHand)) * 1000) / 1000);
  return { key: `${path}/${line.id}`, level, find: line.find_number, part: d.parts.get(line.child_part_id) ?? null, partId: line.child_part_id, rev: children ? rev : null, qtyPer: Number(line.qty), rollup, onHand, short, children };
}

export interface Assembly {
  rev: PartRevision;
  part: Part | null;
  lines: number;
  top: boolean;
}

/** Revisions with a BOM, top-level assemblies (not used in another BOM) first. */
export function assemblies(d: MfgData): Assembly[] {
  const used = new Set<string>();
  for (const lines of d.linesByRev.values()) for (const l of lines) used.add(l.child_part_id);
  const out: Assembly[] = [];
  for (const [rid, lines] of d.linesByRev) {
    const rev = d.revs.get(rid);
    if (rev) out.push({ rev, part: d.parts.get(rev.part_id) ?? null, lines: lines.length, top: !used.has(rev.part_id) });
  }
  const pn = (a: Assembly) => a.part?.part_number ?? "";
  return out.sort((a, b) => Number(b.top) - Number(a.top) || pn(a).localeCompare(pn(b)) || a.rev.rev.localeCompare(b.rev.rev));
}

export function bomTable(rows: readonly BomRow[]): Table {
  const head = ["Level", "Find no.", "Part no.", "Part", "Rev", "Qty per", "Roll-up qty", "On hand", "Short"];
  const line = (r: BomRow): Cell[] => [r.level, r.find, txt(r.part?.part_number), txt(r.part?.name), txt(r.rev?.rev), r.qtyPer, r.rollup, r.onHand, r.short];
  return [head, ...rows.map(line)];
}

// ---------- traveler ----------

export interface CalibrationSnapshot {
  calibration_id?: string;
  calibrated_at?: string;
  due_at?: string;
  result?: string;
  valid?: boolean;
}
export interface QualificationSnapshot {
  qualification_id?: string;
  skill?: string;
  granted_at?: string;
  expires_at?: string | null;
  valid?: boolean;
}
export interface StepExecution {
  id: string;
  work_order_id: string;
  serial_id: string;
  step_code: string;
  skill: string | null;
  performed_by: string;
  verified_by: string | null;
  station_id: string | null;
  tool_id: string | null;
  calibration_snapshot: CalibrationSnapshot | null;
  qualification_snapshot: QualificationSnapshot | null;
  result: string;
  notes: string;
  started_at: string | null;
  occurred_at: string;
  recorded_at: string;
  [k: string]: Json | CalibrationSnapshot | QualificationSnapshot | null | undefined;
}

/** Steps in the order they happened. */
export const travelerRows = (steps: readonly StepExecution[]) => [...steps].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.step_code.localeCompare(b.step_code));

export function travelerSummary(steps: readonly StepExecution[]) {
  const count = (pred: (s: StepExecution) => boolean) => steps.filter(pred).length;
  return {
    steps: steps.length,
    pass: count((s) => s.result === "pass"),
    fail: count((s) => s.result === "fail"),
    flags: count((s) => s.calibration_snapshot?.valid === false || s.qualification_snapshot?.valid === false),
  };
}

const yesNo = (v: boolean | undefined) => (v === undefined ? "" : v ? "valid" : "NOT valid");
const nameOf = (m: Map<string, { name: string }>, id: string | null) => (id ? (m.get(id)?.name ?? id) : "");

export function travelerTable(steps: readonly StepExecution[], d: MfgData): Table {
  const head = ["#", "Step", "Skill", "Result", "Performed by", "Verified by", "Station", "Tool", "Calibration", "Cal. due", "Qualification", "Qual. expires", "Started", "Done", "Notes"];
  const line = (s: StepExecution, i: number): Cell[] => [
    i + 1,
    s.step_code,
    txt(s.skill),
    s.result,
    nameOf(d.people, s.performed_by),
    nameOf(d.people, s.verified_by),
    s.station_id ? txt(d.stations.get(s.station_id)?.code) : "",
    s.tool_id ? txt(d.tools.get(s.tool_id)?.asset_tag) : "",
    yesNo(s.calibration_snapshot?.valid),
    iso(s.calibration_snapshot?.due_at ?? null),
    yesNo(s.qualification_snapshot?.valid),
    iso(s.qualification_snapshot?.expires_at ?? null),
    iso(s.started_at),
    iso(s.occurred_at),
    s.notes,
  ];
  return [head, ...travelerRows(steps).map(line)];
}

// ---------- snapshot into the workbook ----------

export const SNAPSHOT_MAX_ROWS = 5000;

/** Text stays text in the sheet ("0012", "TRUE", "=x" get a leading '). */
const rawOf = (v: Cell) => (typeof v === "number" ? String(v) : v.startsWith("=") || typeof parseLiteral(v) !== "string" ? `'${v}` : v);

/** A live table copied into a new workbook sheet (header bold), capped at 5000 rows. */
export function snapshotSheet(doc: WorkbookDoc, base: string, table: Table): { sheet: SheetDoc; truncated: boolean } {
  const sheet = newSheet(uniqueSheetName(doc, base.slice(0, 28)));
  const rows = table.slice(0, SNAPSHOT_MAX_ROWS + 1);
  rows.forEach((row, r) =>
    row.forEach((v, c) => {
      if (v !== "") sheet.cells[toA1(r, c)] = rawOf(v);
    }),
  );
  (table[0] ?? []).forEach((_, c) => (sheet.styles[toA1(0, c)] = { b: true }));
  return { sheet, truncated: table.length > rows.length };
}
