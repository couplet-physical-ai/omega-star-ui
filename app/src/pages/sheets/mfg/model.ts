// The Manufacturing sheet's live tabs: work orders, a multi-level BOM roll-up and a work order's
// traveler (steps with performer, verifier, calibration and qualification snapshots). Pure.

import type { Agent, BomLine, Json, Part, PartRevision, Person, Station, StockLevel, Tool, WorkOrder, WorkOrderStatus } from "../../../omega/data";
import { explainCode, isSimulated, statusWord, type ActorInput } from "../../../ui/human";
import { unitSeries } from "../../../ui/human/helpers";
import { parseLiteral } from "../formula";
import { newSheet, toA1, uniqueSheetName, type SheetDoc, type WorkbookDoc } from "../workbook/model";
import { partName, runWords } from "../live/places";

export type LiveKind = "wo" | "bom" | "traveler";
export const LIVE_KINDS: LiveKind[] = ["wo", "bom", "traveler"];
export const LIVE_NAME: Record<LiveKind, string> = { wo: "Live: Work orders", bom: "Live: BOM", traveler: "Live: Traveler" };
export const LIVE_LABEL: Record<LiveKind, string> = { wo: "Work orders", bom: "BOM", traveler: "Traveler" };
/** The page's views, in the switcher's order: the live ones, then the local workbook. */
export type MfgView = LiveKind | "sheets";
export const VIEWS: MfgView[] = ["wo", "bom", "traveler", "sheets"];
export const VIEW_LABEL: Record<MfgView, string> = { wo: "Work orders", bom: "Build check", traveler: "Traveler", sheets: "My sheets" };
export const VIEW_HINT: Record<MfgView, string> = {
  wo: "Every work order, live from Omega Star",
  bom: "Whether stock covers a build: an assembly's parts, rolled up for N units",
  traveler: "The steps recorded for one work order",
  sheets: "Your own workbook, with formulas; kept on this computer",
};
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
  /** Agents (simulations, scripts) that record steps; optional for callers that never show who. */
  agents?: Map<string, Agent>;
}

/** Who recorded a step, for the kit's describeActor: the agent (and the person it acted for), else the person. */
export function stepActor(s: StepExecution, d: Pick<MfgData, "people" | "agents">): ActorInput | null {
  const personId = s.performed_by ?? s.person_id ?? null;
  const agentId = s.performed_by_agent_id ?? s.agent_id ?? null;
  const p = personId ? d.people.get(personId) : undefined;
  const person = p ? p.name || p.email?.split("@")[0] || null : null;
  const agent = agentId ? d.agents?.get(agentId) : undefined;
  if (agent) return { kind: "agent", name: agent.name, onBehalfOf: person, agentKind: agent.kind };
  if (person) return { kind: "person", name: person };
  return null;
}

// ---------- work orders ----------

export const WO_STATUSES: WorkOrderStatus[] = ["open", "in_progress", "complete", "cancelled"];
export const WO_LABEL: Record<WorkOrderStatus, string> = { open: "Open", in_progress: "In progress", complete: "Complete", cancelled: "Cancelled" };
/** The glossary's tones (statusWord("work_order")): in progress is info, never a warning. */
export const WO_TONE: Record<WorkOrderStatus, string> = { open: "", in_progress: "info", complete: "ok", cancelled: "" };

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
    // People search by unit ("P3 #0094"), part or station name as well as by the codes.
    const text = [wo.wo_number, wo.notes, part?.part_number, part?.name, station?.code, station?.name, unitOfWo(wo.wo_number).title].join("\u0001").toLowerCase();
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
  /** The part's unit of measure ("m", "kg"); "" for each. */
  uom: string;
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
  const part = d.parts.get(line.child_part_id) ?? null;
  return { key: `${path}/${line.id}`, level, find: line.find_number, part, partId: line.child_part_id, rev: children ? rev : null, qtyPer: Number(line.qty), rollup, onHand, short, children, uom: uomOf(part) };
}

/** A part's unit of measure from `attrs.uom`; "" for each / pieces / unknown. */
export function uomOf(part: Part | null | undefined): string {
  const u = part?.attrs?.uom;
  return typeof u === "string" && u.trim() && !/^(ea|each|pcs?|units?)$/i.test(u.trim()) ? u.trim() : "";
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
  const head = ["Level", "Find no.", "Part no.", "Part", "Rev", "Qty per", "Roll-up qty", "On hand", "Short", "Unit"];
  const line = (r: BomRow): Cell[] => [r.level, r.find, txt(r.part?.part_number), txt(r.part?.name), txt(r.rev?.rev), r.qtyPer, r.rollup, r.onHand, r.short, r.uom || "each"];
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
  /** The person who did it; null when an agent recorded it (then `performed_by_agent_id` / `agent_id` and `person_id`). */
  performed_by: string | null;
  performed_by_agent_id?: string | null;
  agent_id?: string | null;
  person_id?: string | null;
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

/** "<base> · <stamp>" in 31 characters: the first base that fits whole (never a cut code), else the first one cut. */
function stampedName(doc: WorkbookDoc, bases: readonly string[], stamp: string): string {
  const taken = new Set(doc.sheets.map((s) => s.name.toLowerCase()));
  for (let i = 1; ; i++) {
    const tail = ` · ${stamp}${i > 1 ? ` ${i}` : ""}`;
    const room = 31 - tail.length;
    const base = bases.find((b) => b.length <= room) ?? bases[bases.length - 1].slice(0, room).trim();
    const name = `${base}${tail}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/**
 * A live table copied into a new workbook sheet (header bold), capped at 5000 rows. With `stamp`, the
 * sheet is named "<base> · <stamp>" in 31 characters (`base` may list shorter fallbacks); with `note`,
 * row 1 says what it is and when it was taken, and the table starts on row 2.
 */
export function snapshotSheet(doc: WorkbookDoc, base: string | readonly string[], table: Table, opts: { note?: string; stamp?: string } = {}): { sheet: SheetDoc; truncated: boolean } {
  const bases = typeof base === "string" ? [base] : base;
  const name = opts.stamp ? stampedName(doc, bases, opts.stamp) : uniqueSheetName(doc, bases[0].slice(0, 28));
  const sheet = newSheet(name);
  const top = opts.note ? 1 : 0;
  if (opts.note) sheet.cells.A1 = rawOf(opts.note);
  const rows = table.slice(0, SNAPSHOT_MAX_ROWS + 1);
  rows.forEach((row, r) =>
    row.forEach((v, c) => {
      if (v !== "") sheet.cells[toA1(r + top, c)] = rawOf(v);
    }),
  );
  (table[0] ?? []).forEach((_, c) => (sheet.styles[toA1(top, c)] = { b: true }));
  // Wide enough for the longest value in the first 200 rows (about 8 px a character, up to 320 px).
  (table[0] ?? []).forEach((_, c) => {
    const longest = Math.max(...rows.slice(0, 200).map((row) => String(row[c] ?? "").length));
    const w = Math.min(320, Math.round(longest * 8 + 16));
    if (w > 100) sheet.colWidths[c] = w;
  });
  return { sheet, truncated: table.length > rows.length };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
/** "16 Oct 18h40": a snapshot's time in a sheet name (sheet names can't hold ":"). */
export const snapshotStamp = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${pad(d.getHours())}h${pad(d.getMinutes())}`;
/** Row 1 of a snapshot sheet: "Snapshot of live Work orders, 16 Oct 2026 18:40: not updated". */
export const snapshotNote = (what: string, d: Date) =>
  `Snapshot of live ${what}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}: not updated`;
/** True for a sheet "Copy to my sheets" made (its row 1 is the snapshot note). */
export const isSnapshotSheet = (s: SheetDoc) => /^Snapshot of live /.test(s.cells.A1 ?? "");

// ---------- people's words for the live views ----------

/**
 * "P3 #0094" + the run in words ("Middle East", "Live demo 2"; the kit's unitSeries, the same words as every
 * page's distinct unit names, R5 F9) from a work order number; the number itself when it names no unit.
 */
export function unitOfWo(woNumber: string): { title: string; run: string | null; runCode: string | null; named: boolean } {
  const info = explainCode(woNumber);
  if (info?.kind === "work_order" && /#/.test(info.short)) {
    const series = info.run && info.unit ? unitSeries(`${info.run}-P3-SIM-${info.unit}`) : "";
    return { title: info.short.replace(/^Build of /, ""), run: series || (info.run ? `Run ${info.run}` : null), runCode: info.run ?? null, named: true };
  }
  return { title: woNumber, run: null, runCode: null, named: false };
}

/** A part name without its trailing producer tag ("P3 unit (simulated line X04R1)" → "P3 unit"): the Simulated badge says it. */
/**
 * A part name as people read it: no "(simulated …)" tail, "->" as "→", and a capital first letter
 * ("block trunk, block combiner -> site substation" → "Block trunk, block combiner → site substation") (R1 #16).
 */
export const plainName = (name: string | null | undefined) => {
  const s = (name ?? "").replace(/\s*\((?:sim|simulated|scenario)\b[^)]*\)\s*$/i, "").replace(/\s*-+>\s*/g, " → ").trim();
  return /^[a-z]/.test(s) ? s[0].toUpperCase() + s.slice(1) : s;
};

/** A station by name; the code in words when the mirror doesn't hold it. */
export function stationWords(st: Station | null | undefined, code?: string | null): string {
  if (st?.name?.trim()) return plainName(st.name);
  const c = st?.code ?? code;
  return c ? (explainCode(c)?.short ?? c) : "";
}

export const woIsSim = (r: WoRow) => isSimulated(r.wo) || isSimulated(r.part);

const ms = (a: string | null | undefined, b: string | null | undefined) => {
  const x = a ? Date.parse(a) : NaN;
  const y = b ? Date.parse(b) : NaN;
  return Number.isFinite(x) && Number.isFinite(y) && y >= x ? y - x : null;
};

/** How long a work order took (complete) or has been running (in progress), in ms; null when not started. */
export const woElapsed = (wo: WorkOrder, now = Date.now()) => (wo.started_at ? ms(wo.started_at, wo.completed_at ?? new Date(now).toISOString()) : null);

/**
 * How long each step took: its own start → done when recorded, else the time since the step before.
 * The first step without a start has no duration.
 */
export function stepDurations(steps: readonly StepExecution[]): Map<string, number | null> {
  const out = new Map<string, number | null>();
  steps.forEach((s, i) => out.set(s.id, s.started_at ? ms(s.started_at, s.occurred_at) : i > 0 ? ms(steps[i - 1].occurred_at, s.occurred_at) : null));
  return out;
}

/** The whole traveler's span: the work order's start → completion, else the first step → the last. */
export function travelerSpan(wo: WorkOrder | null | undefined, steps: readonly StepExecution[]): number | null {
  if (wo?.started_at && wo.completed_at) return ms(wo.started_at, wo.completed_at);
  if (!steps.length) return null;
  return ms(steps[0].started_at ?? steps[0].occurred_at, steps[steps.length - 1].occurred_at);
}

/**
 * Where a build stands against its route: the route is the step codes of a finished work order of the
 * same part revision (`route`, in order). Without one, `total` and `next` are null.
 */
export function routePosition(done: readonly StepExecution[], route: readonly string[] | null): { at: number; total: number | null; last: string | null; next: string | null } {
  const last = done.length ? done[done.length - 1].step_code : null;
  if (!route?.length) return { at: done.length, total: null, last, next: null };
  const seen = new Set(done.map((s) => s.step_code));
  const next = route.find((c) => !seen.has(c)) ?? null;
  return { at: done.length, total: Math.max(route.length, done.length), last, next };
}

/** The most recent finished work order of the same part revision, whose steps make the route. */
export function routeTemplate(rows: readonly WoRow[], cur: WoRow): WoRow | null {
  let best: WoRow | null = null;
  for (const r of rows)
    if (r.key !== cur.key && r.wo.status === "complete" && r.wo.part_revision_id === cur.wo.part_revision_id && (!best || (r.wo.completed_at ?? "") > (best.wo.completed_at ?? ""))) best = r;
  return best;
}

// ---------- assemblies for the Build check ----------

/** ChangeWatch's test runs mint parts like "CWT10161010-SIM-P3": real-looking but disposable. */
export const isTestRun = (a: Assembly) => /^CWT\d/i.test(a.part?.part_number ?? "");
export const asmIsSim = (a: Assembly) => isSimulated(a.part) || isTestRun(a);

/** The assembly the Build check opens on: a top-level, real, released one; the newest release wins. */
export function defaultAssembly(list: readonly Assembly[]): Assembly | undefined {
  const score = (a: Assembly) => [a.top ? 0 : 1, isTestRun(a) ? 1 : 0, asmIsSim(a) ? 1 : 0, a.rev.status === "released" ? 0 : 1];
  return [...list].sort((a, b) => {
    const x = score(a);
    const y = score(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return (b.rev.released_at ?? b.rev.created_at).localeCompare(a.rev.released_at ?? a.rev.created_at);
  })[0];
}

/** A revision id that is a long hash ("SIM-BOS-368aa5…-0") reads as "Simulation revision". */
export const revWords = (rev: string) => (/[0-9a-f]{12,}/i.test(rev) || /^sim-[0-9a-f]{6,}$/i.test(rev) ? "Simulation revision" : `rev ${rev}`);

/** "P3 unit · rev A": the assembly in words. */
const asmName = (a: Assembly) => (a.part ? partName(a.part) : "") || "Unnamed part";
const asmBase = (a: Assembly) => `${asmName(a)} · ${revWords(a.rev.rev)}`;

/**
 * Picker labels for assemblies: the name and revision in words; where two read the same, the run
 * ("· Live demo 4"), else a version number, oldest first, tells them apart.
 */
export function assemblyLabels(list: readonly Assembly[]): Map<string, string> {
  const out = new Map<string, string>();
  const groups = new Map<string, Assembly[]>();
  for (const a of list) groups.set(asmBase(a), [...(groups.get(asmBase(a)) ?? []), a]);
  for (const [base, same] of groups) {
    if (same.length === 1) {
      out.set(same[0].rev.id, base);
      continue;
    }
    const tag = (a: Assembly) => {
      const run = a.part ? explainCode(a.part.part_number)?.run : null;
      return run ? (/^CWT\d/i.test(run) ? "Test run" : runWords(run)) : (a.part?.part_number ?? "");
    };
    const tags = same.map(tag);
    // The run tells them apart; else the revision's own code does ("… kit · rev SIM-5b74ca17").
    const unique = new Set(tags).size === tags.length;
    if (unique) {
      same.forEach((a, i) => out.set(a.rev.id, `${base} · ${tags[i]}`));
      continue;
    }
    // Same name and run: numbered oldest first ("Site kit · version 2"); the revision code is on the picker's hover.
    const byAge = [...same].sort((a, b) => (a.rev.created_at ?? "").localeCompare(b.rev.created_at ?? "") || a.rev.rev.localeCompare(b.rev.rev));
    byAge.forEach((a, i) => out.set(a.rev.id, `${asmName(a)} · version ${i + 1}`));
  }
  return out;
}

/** BOM rows under a collapsed sub-assembly (or deeper than `depth`) drop out. */
export function visibleBom(rows: readonly BomRow[], open: (r: BomRow) => boolean): BomRow[] {
  const out: BomRow[] = [];
  let hideUnder: string | null = null;
  for (const r of rows) {
    if (hideUnder && r.key.startsWith(hideUnder + "/")) continue;
    hideUnder = null;
    out.push(r);
    if (r.children && !open(r)) hideUnder = r.key;
  }
  return out;
}

// ---------- the tables people copy or download ----------

const minutes = (v: number | null) => (v === null ? "" : Math.round(v / 6000) / 10);

/** Work orders as people read them (agents read `woTable`). */
export function woSheetTable(rows: readonly WoRow[], now = Date.now()): Table {
  const head = ["Unit", "Work order", "Part", "Part no.", "Rev", "Status", "Station", "Started", "Completed", "Build time (min)", "Simulated"];
  const line = (r: WoRow): Cell[] => [
    unitOfWo(r.wo.wo_number).title,
    r.wo.wo_number,
    plainName(r.part?.name),
    txt(r.part?.part_number),
    txt(r.rev?.rev),
    statusWord("work_order", r.wo.status).label,
    stationWords(r.station),
    iso(r.wo.started_at),
    iso(r.wo.completed_at),
    minutes(woElapsed(r.wo, now)),
    woIsSim(r) ? "yes" : "",
  ];
  return [head, ...rows.map(line)];
}

/** A traveler as people read it: step in words, who, station name, how long each took. */
export function travelerSheetTable(steps: readonly StepExecution[], d: MfgData, words: { step(code: string): string; who(s: StepExecution): string; note(s: StepExecution): string }): Table {
  const took = stepDurations(steps);
  const head = ["#", "Step", "Result", "Who", "Verified by", "Station", "Took (s)", "Done", "Notes", "Step code"];
  const line = (s: StepExecution, i: number): Cell[] => [
    i + 1,
    words.step(s.step_code),
    s.result === "pass" ? "Passed" : s.result === "fail" ? "Failed" : s.result,
    words.who(s),
    nameOf(d.people, s.verified_by),
    s.station_id ? stationWords(d.stations.get(s.station_id)) : "",
    took.get(s.id) === null || took.get(s.id) === undefined ? "" : Math.round((took.get(s.id) as number) / 1000),
    iso(s.occurred_at),
    words.note(s),
    s.step_code,
  ];
  return [head, ...steps.map(line)];
}
