// Pure model of the deployment timeline (kind "deploy.timeline"): one row per site with what
// happened (commissionings, installs, EMS go-live, from Omegastar) as solid marks and what is
// planned (Tuesday items tracking the site) as hollow ones. Days are UTC-midnight ms throughout.

import type { Commissioning, FunctionalLocation, Site } from "../../omega/data";
import type { OpenTarget, OpsData } from "../ops/board";
import { normStatus, siteIndex, siteItems, TUESDAY_STATUS_LABEL, type SiteItem } from "../ops/tuesday";
import { distinctUnitNames } from "../../ui/human";
import { slotWords, staleStageNote, unitLabel } from "./words";

export const DAY = 86_400_000;

/** "YYYY-MM-DD" (or a longer ISO stamp) → UTC midnight ms, or null if it is not a real day. */
export function parseDay(s: unknown): number | null {
  if (typeof s !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s.trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? t : null;
}

/** UTC ms → "YYYY-MM-DD". */
export const fmtDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** The viewer's calendar day (local clock), as UTC midnight ms. */
export function localDay(now: Date = new Date()): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "14 Oct 2026" (locale-free so tests and every machine agree). */
export function prettyDay(t: number): string {
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// ---------- marks ----------

export type MarkType = "commissioning" | "install" | "ems" | "planned";
export type MarkState = "done" | "active" | "failed" | "planned" | "overdue";

export const TYPE_LABEL: Record<MarkType, string> = { commissioning: "Commissioning", install: "Install", ems: "Enrolled in the site EMS", planned: "Planned (Tuesday)" };

export interface Mark {
  /** Stable id: "commissioning:<id>", "install:<id>", "ems:<id>" or "planned:<site>:node:<n>". */
  id: string;
  siteId: string;
  type: MarkType;
  /** Planned in Tuesday (hollow) rather than a recorded fact (solid). */
  plan: boolean;
  title: string;
  start: number;
  /** Inclusive last day of a range, or null for a point. */
  end: number | null;
  state: MarkState;
  status: string;
  owner: string | null;
  open: OpenTarget | null;
  item?: SiteItem;
  /** A cluster: this many same-kind, same-state point marks on one day, drawn as one. */
  count?: number;
  /** What people read: "Unit C4 installed", "12 units commissioned", the plan's title. */
  label?: string;
  /** The unit a fact is about (its place on the site), so repeats count once. */
  unitKey?: string;
  /** That unit in words: "P3 #0002", "Live demo 2 P3 #0001"; its place when the serial isn't known ("Slot 6"). */
  unitName?: string;
  /** The serial the fact is about (opens the Unit page). */
  serialId?: string;
  /** A cluster: how many different units its marks are about. */
  units?: number;
  /** A recorded fact dated after today (a simulation clock or a wrong date). */
  future?: boolean;
  /** The record's own status value (commissioning status, "active"/"inactive", Tuesday status). */
  raw?: string;
  /** Extra words for the tooltip: an EMS system id, a run count. */
  detail?: string;
  /** The ids of the marks a cluster stands for. */
  members?: string[];
}

export type TimelineInput = Pick<OpsData, "sites" | "commissionings" | "installed" | "emsLinks" | "links" | "faults" | "ncrs" | "fls">;

const COMM_STATE: Record<Commissioning["status"], MarkState> = { complete: "done", failed: "failed", open: "active" };
const COMM_STATUS: Record<Commissioning["status"], string> = { complete: "Complete", failed: "Failed", open: "In progress" };
const entity = (type: string, id: string): OpenTarget => ({ kind: "os.entity", params: { type, id } });

type FlName = (id: string | null) => string;

/** A place on the site plan in the kit's words: "Block 0, row 0, spot 4", "Slot 6"; else its name. */
export function unitName(fl: Pick<FunctionalLocation, "code" | "name"> | null | undefined): string {
  if (!fl) return "A unit";
  return slotWords(fl.code) ?? (fl.name || fl.code).replace(/\s*\((?:sim|simulated[^)]*)\)\s*$/i, "");
}

/** Serial id → serial number, for the units Timeline can name ("P3 #0002"); unknown ones go by their place. */
export type SerialNos = ReadonlyMap<string, string>;

interface Units {
  /** Unit key and words for a functional location (the serial installed there names it). */
  ofFl(id: string | null, serialId?: string): { key?: string; name: string };
  /** For a serial: where it is installed. */
  ofSerial(id: string): { key?: string; name: string };
}

function unitsOf(input: TimelineInput, serials: SerialNos = new Map()): Units {
  const fls = new Map(input.fls.map((f) => [f.id, f]));
  const serialFl = new Map<string, string>();
  const flSerial = new Map<string, string>();
  for (const a of [...input.installed].sort((x, y) => (x.valid_from ?? "").localeCompare(y.valid_from ?? ""))) {
    serialFl.set(a.serial_id, a.functional_location_id);
    flSerial.set(a.functional_location_id, a.serial_id);
  }
  const named = (serialId: string | undefined) => (serialId && serials.get(serialId) ? unitLabel(serials.get(serialId)) : null);
  const ofFl = (id: string | null, serialId?: string) =>
    id ? { key: id, name: named(serialId) ?? named(flSerial.get(id)) ?? unitName(fls.get(id)) } : { name: named(serialId) ?? "A unit" };
  return { ofFl, ofSerial: (id) => (serialFl.has(id) ? ofFl(serialFl.get(id)!, id) : { key: `serial:${id}`, name: named(id) ?? "A unit" }) };
}

const COMM_WORDS: Record<Commissioning["status"], string> = { complete: "commissioned", failed: "checks failed", open: "checks in progress" };

/** The last day a commissioning covers: completed, failed (last update) or still open (today). */
function commissioningEnd(c: TimelineInput["commissionings"][number], today: number): number {
  if (c.completed_at) return parseDay(c.completed_at) ?? today;
  return c.status === "failed" ? (parseDay(c.updated_at) ?? today) : today;
}

function commissioningMark(c: TimelineInput["commissionings"][number], fl: FlName, today: number, units: Units): Mark | null {
  const start = parseDay(c.created_at);
  if (start === null) return null;
  const u = c.functional_location_id ? units.ofFl(c.functional_location_id, c.serial_id) : units.ofSerial(c.serial_id);
  const end = Math.max(start, commissioningEnd(c, today));
  return {
    label: `${u.name}${happened({ type: "commissioning", raw: c.status })}`,
    unitKey: u.key,
    unitName: u.name,
    serialId: c.serial_id,
    raw: c.status,
    future: (c.completed_at ? end : start) > today || undefined,
    id: `commissioning:${c.id}`, siteId: c.site_id, type: "commissioning", plan: false, title: `Commissioning ${fl(c.functional_location_id)}`.trim(),
    start, end, state: COMM_STATE[c.status], status: COMM_STATUS[c.status], owner: null,
    open: entity("commissioning", c.id),
  };
}

function installMark(a: TimelineInput["installed"][number], fl: FlName, today: number, units: Units): Mark | null {
  const start = parseDay(a.valid_from);
  if (start === null) return null;
  const removed = a.valid_to !== null;
  const u = units.ofFl(a.functional_location_id, a.serial_id);
  return {
    label: `${u.name}${happened({ type: "install", raw: removed ? "removed" : "in_place" })}`,
    unitKey: u.key,
    unitName: u.name,
    serialId: a.serial_id,
    raw: removed ? "removed" : "in_place",
    future: start > today || undefined,
    id: `install:${a.id}`, siteId: a.site_id, type: "install", plan: false, title: `Installed ${fl(a.functional_location_id)}`.trim(),
    start, end: null, state: "done", status: removed ? "Removed since" : "In place", owner: null, open: entity("installed_asset", a.id),
  };
}

function emsMark(e: TimelineInput["emsLinks"][number], siteId: string | undefined, today: number, units: Units): Mark | null {
  const start = parseDay(e.created_at);
  if (start === null || !siteId) return null;
  const u = units.ofSerial(e.serial_id);
  return {
    label: `${u.name}${happened({ type: "ems", raw: e.active ? "active" : "inactive" })}`,
    unitKey: u.key,
    unitName: u.name,
    serialId: e.serial_id,
    raw: e.active ? "active" : "inactive",
    detail: `EMS system ${e.ems_system_id}`,
    future: start > today || undefined,
    id: `ems:${e.id}`, siteId, type: "ems", plan: false, title: `Enrolled in EMS: ${e.ems_system_id}`, start, end: null,
    state: e.active ? "done" : "failed", status: e.active ? "Linked" : "Unlinked", owner: null, open: entity("serial", e.serial_id),
  };
}

const tracks = (s: SiteItem) => s.links.some((l) => l.relation === "tracks");

function plannedState(s: SiteItem, last: number, today: number): MarkState {
  const st = normStatus(s.item.status);
  if (st === "done") return "done";
  return last < today ? "overdue" : "planned";
}

/** First and last day of a Tuesday item: start..end, or just its due date. */
function plannedSpan(it: SiteItem["item"]): { start: number; end: number | null } | null {
  const endDay = parseDay(it.end_date);
  const start = parseDay(it.start_date) ?? endDay;
  if (start === null) return null;
  return { start, end: endDay !== null && endDay > start ? endDay : null };
}

const urlOf = (it: SiteItem["item"]): OpenTarget | null => (it.url ? { kind: "app", params: { url: it.url } } : null);

function plannedMark(s: SiteItem, today: number): Mark | null {
  const it = s.item;
  const span = plannedSpan(it);
  if (!span || !s.siteId) return null;
  return {
    label: it.title?.trim() || "Untitled Tuesday task",
    raw: normStatus(it.status),
    id: `planned:${s.key}`, siteId: s.siteId, type: "planned", plan: true, title: it.title || `Tuesday item ${it.id}`, ...span,
    state: plannedState(s, span.end ?? span.start, today), status: TUESDAY_STATUS_LABEL[normStatus(it.status)], owner: it.owner_email,
    open: urlOf(it), item: s,
  };
}

/** Site of an EMS link: where its serial is installed, else the site with that EMS site id. */
function emsSite(input: TimelineInput, serialSite: ReadonlyMap<string, string>) {
  const byEms = new Map(input.sites.filter((s) => s.ems_site_id).map((s) => [s.ems_site_id!, s.id]));
  return (e: TimelineInput["emsLinks"][number]) => serialSite.get(e.serial_id) ?? byEms.get(e.ems_site_id);
}

export interface Built {
  marks: Mark[];
  /** Tuesday items tracking a site that have no date yet (not drawable). */
  undated: SiteItem[];
}

/** Every drawable mark, facts and plans, for every site (`serials` names the units it knows). */
export function buildMarks(input: TimelineInput, today: number, serials?: SerialNos): Built {
  const flCode = new Map(input.fls.map((f) => [f.id, f.code]));
  const fl: FlName = (id) => (id ? (flCode.get(id) ?? "") : "");
  const ix = siteIndex(input);
  const siteOfEms = emsSite(input, ix.serialSite);
  const units = unitsOf(input, serials);
  const planned = siteItems(input.links, ix).filter((s) => s.siteId && tracks(s));
  const marks = [
    ...input.commissionings.map((c) => commissioningMark(c, fl, today, units)),
    ...input.installed.map((a) => installMark(a, fl, today, units)),
    ...input.emsLinks.map((e) => emsMark(e, siteOfEms(e), today, units)),
    ...planned.map((s) => plannedMark(s, today)),
  ].filter((m): m is Mark => m !== null);
  const undated = planned.filter((s) => !marks.some((m) => m.item === s));
  return { marks: serials ? shortNamesPerSite(marks, serials) : marks, undated };
}

/**
 * Inside one site's group a unit is "P3 #0001", not "P3 #0001 · Middle East" under the Middle East site:
 * the run's tail stays only where two of that site's units would read the same.
 */
function shortNamesPerSite(marks: Mark[], serials: SerialNos): Mark[] {
  const bySite = new Map<string, Set<string>>();
  for (const m of marks) {
    const no = m.serialId ? serials.get(m.serialId) : undefined;
    if (no) bySite.set(m.siteId, (bySite.get(m.siteId) ?? new Set()).add(no));
  }
  const names = new Map([...bySite].map(([site, nos]) => [site, distinctUnitNames([...nos])]));
  return marks.map((m) => {
    const no = m.serialId ? serials.get(m.serialId) : undefined;
    const full = no ? unitLabel(no) : null;
    const short = no ? names.get(m.siteId)?.get(no) : undefined;
    if (!full || !short || short === full || m.unitName !== full) return m;
    return { ...m, unitName: short, label: m.label?.startsWith(full) ? short + m.label.slice(full.length) : m.label };
  });
}

export interface SiteRow {
  site: Site;
  marks: Mark[];
  overdue: number;
}

/** One row per site (sites with nothing yet included), marks in date order, by site code. */
export function siteRows(sites: readonly Site[], marks: readonly Mark[]): SiteRow[] {
  const by = new Map<string, Mark[]>();
  for (const m of marks) by.set(m.siteId, [...(by.get(m.siteId) ?? []), m]);
  return [...sites]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((site) => {
      const ms = (by.get(site.id) ?? []).sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
      return { site, marks: ms, overdue: ms.filter((m) => m.state === "overdue").length };
    });
}

/** Shorter spans draw as a point: a 1-day bar is too thin to see or click. */
const MIN_RANGE_DAYS = 2;
const isPoint = (m: Mark) => m.end === null || m.end - m.start < MIN_RANGE_DAYS * DAY;
const clusterKey = (m: Mark) => [m.type, m.state, m.plan, !!m.future, Math.floor(m.start / DAY)].join(":");

/** What happened to the unit, after its name: " installed", " commissioned", " enrolled in EMS", ": EMS link removed". */
export function happened(m: Pick<Mark, "type" | "raw">): string {
  if (m.type === "install") return m.raw === "removed" ? " removed" : " installed";
  if (m.type === "commissioning") return m.raw === "complete" ? " commissioned" : `: ${COMM_WORDS[(m.raw ?? "open") as Commissioning["status"]] ?? "checks in progress"}`;
  if (m.type === "ems") return m.raw === "inactive" ? ": EMS link removed" : " enrolled in EMS";
  return "";
}

/** "12 units commissioned", "4 units installed", "2 units: EMS link removed". */
function clusterLabel(m: Mark, units: number, n: number): string {
  if (m.plan) return `${n} planned tasks`;
  return `${units === 1 ? (m.unitName ?? "1 unit") : `${units} units`}${happened(m)}`;
}

function clusterOf(ms: Mark[]): Mark {
  const m = ms[0];
  if (ms.length === 1) return m;
  const units = new Set(ms.map((x) => x.unitKey ?? x.id)).size;
  return {
    ...m,
    id: "group:" + m.siteId + ":" + clusterKey(m),
    title: TYPE_LABEL[m.type] + " ×" + ms.length,
    label: clusterLabel(m, units, ms.length),
    detail: units < ms.length ? `${ms.length} ${m.type === "commissioning" ? "check runs" : "records"}` : m.detail,
    open: null,
    item: undefined,
    count: ms.length,
    units,
    members: ms.map((x) => x.id),
  };
}

/** Same-kind, same-state point marks on one day collapse into one (a batch of 12 installs is one dot). */
export function clusterMarks(marks: readonly Mark[]): Mark[] {
  const groups = new Map<string, Mark[]>();
  const out: (Mark | Mark[])[] = [];
  for (const m of marks) {
    if (!isPoint(m)) {
      out.push(m);
      continue;
    }
    const g = groups.get(clusterKey(m));
    if (g) g.push(m);
    else {
      const fresh = [m];
      groups.set(clusterKey(m), fresh);
      out.push(fresh);
    }
  }
  return out.map((g) => (Array.isArray(g) ? clusterOf(g) : g));
}



// ---------- scale ----------

export type Zoom = "week" | "month" | "quarter";
export const ZOOMS: Zoom[] = ["week", "month", "quarter"];
export const PX_PER_DAY: Record<Zoom, number> = { week: 26, month: 5, quarter: 1.6 };
const MONTHS_PER_STEP: Record<"month" | "quarter", number> = { month: 1, quarter: 3 };
/** Days drawn before and after today at each zoom (at least). */
const PAD: Record<Zoom, [number, number]> = { week: [14, 35], month: [30, 90], quarter: [30, 90] };

/** First day of the week (Monday), month or quarter containing t, `steps` periods later. */
export function periodStart(t: number, zoom: Zoom, steps = 0): number {
  const d = new Date(t);
  if (zoom === "week") {
    const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    return day - ((d.getUTCDay() + 6) % 7) * DAY + steps * 7 * DAY;
  }
  const n = MONTHS_PER_STEP[zoom];
  const m = Math.floor(d.getUTCMonth() / n) * n + steps * n;
  return Date.UTC(d.getUTCFullYear(), m, 1);
}

/** The drawn span: all marks plus 30 days back and 90 ahead of today, in whole periods. */
export function timeWindow(marks: readonly Mark[], today: number, zoom: Zoom): { from: number; to: number } {
  let from = today - PAD[zoom][0] * DAY;
  let to = today + PAD[zoom][1] * DAY;
  for (const m of marks) {
    from = Math.min(from, m.start);
    to = Math.max(to, m.end ?? m.start);
  }
  return { from: periodStart(from, zoom), to: periodStart(to, zoom, 1) };
}

export interface Tick {
  key: string;
  label: string;
  sub?: string;
  x: number;
  w: number;
  /** A period boundary that is not a labelled tick (months inside a quarter). */
  minor?: boolean;
}

export interface Scale {
  zoom: Zoom;
  from: number;
  to: number;
  width: number;
  x(t: number): number;
  /** Day under pixel x. */
  dayAt(x: number): number;
  ticks: Tick[];
}

function tickLabel(t: number, zoom: Zoom): { label: string; sub?: string } {
  const d = new Date(t);
  const m = d.getUTCMonth();
  if (zoom === "week") return { label: `${MONTHS[m]} ${d.getUTCDate()}`, sub: m === 0 && d.getUTCDate() <= 7 ? String(d.getUTCFullYear()) : undefined };
  if (zoom === "quarter") return { label: `Q${Math.floor(m / 3) + 1}`, sub: String(d.getUTCFullYear()) };
  return { label: MONTHS[m], sub: m === 0 ? String(d.getUTCFullYear()) : undefined };
}

export function scaleFor(win: { from: number; to: number }, zoom: Zoom): Scale {
  const px = PX_PER_DAY[zoom];
  const x = (t: number) => ((t - win.from) / DAY) * px;
  const ticks: Tick[] = [];
  for (let t = win.from; t < win.to; t = periodStart(t, zoom, 1)) {
    const next = periodStart(t, zoom, 1);
    ticks.push({ key: `p${t}`, x: x(t), w: x(next) - x(t), ...tickLabel(t, zoom) });
  }
  if (ticks.length && !ticks[0].sub) ticks[0].sub = String(new Date(win.from).getUTCFullYear());
  if (zoom === "quarter") ticks.push(...minorMonths(win, x));
  if (zoom === "week") ticks.push(...minorDays(win, x));
  return { zoom, from: win.from, to: win.to, width: x(win.to), x, dayAt: (px0) => win.from + Math.floor(px0 / px) * DAY, ticks };
}

function minorDays(win: { from: number; to: number }, x: (t: number) => number): Tick[] {
  const out: Tick[] = [];
  for (let t = win.from + DAY; t < win.to; t += DAY) if (new Date(t).getUTCDay() !== 1) out.push({ key: `d${t}`, label: "", x: x(t), w: 0, minor: true });
  return out;
}

function minorMonths(win: { from: number; to: number }, x: (t: number) => number): Tick[] {
  const out: Tick[] = [];
  for (let t = periodStart(win.from, "month", 1); t < win.to; t = periodStart(t, "month", 1)) {
    if (new Date(t).getUTCMonth() % 3) out.push({ key: `m${t}`, label: "", x: x(t), w: 0, minor: true });
  }
  return out;
}

// ---------- row layout ----------

export interface Span {
  id: string;
  x0: number;
  x1: number;
  /** Order among spans that start together (lifecycle order: install, commissioning, EMS, plan). */
  rank?: number;
}

/** Greedy interval packing: sort by start, put each span in the first lane it fits (with `gap`). */
export function packLanes(spans: Span[], gap = 8): { lanes: Map<string, number>; count: number } {
  const sorted = [...spans].sort((a, b) => a.x0 - b.x0 || (a.rank ?? 0) - (b.rank ?? 0) || a.x1 - b.x1 || a.id.localeCompare(b.id));
  const ends: number[] = [];
  const lanes = new Map<string, number>();
  for (const s of sorted) {
    let lane = ends.findIndex((e) => e + gap <= s.x0);
    if (lane < 0) lane = ends.push(s.x1) - 1;
    else ends[lane] = s.x1;
    lanes.set(s.id, lane);
  }
  return { lanes, count: ends.length };
}

const TYPE_RANK: Record<MarkType, number> = { install: 0, commissioning: 1, ems: 2, planned: 3 };
export const LABEL_MAX = 220;
/** Rough width of a 12px label (no DOM measuring, so layout is pure). */
export const labelWidth = (title: string) => Math.min(LABEL_MAX, Math.ceil(title.length * 6.6) + 8);
const MARKER = 12;
export interface Placed {
  m: Mark;
  range: boolean;
  x0: number;
  x1: number;
  lane: number;
}

/** Places a row's marks on the scale and packs them into lanes so marks and labels never collide. */
export function layoutRow(marks: readonly Mark[], scale: Scale): { placed: Placed[]; lanes: number } {
  const pre = marks.map((m) => {
    const range = m.end !== null && m.end - m.start >= MIN_RANGE_DAYS * DAY;
    const x0 = scale.x(m.start) + (range ? 0 : (PX_PER_DAY[scale.zoom] / 2));
    const x1 = range ? Math.max(x0 + 4, scale.x(m.end! + DAY)) : x0;
    return { m, range, x0, x1 };
  });
  const spans = pre.map((p) => {
    const left = p.range ? p.x0 : p.x0 - MARKER / 2;
    const textAt = p.range ? p.x0 + 8 : p.x0 + MARKER / 2 + 4;
    return { id: p.m.id, x0: left, x1: Math.max(p.x1, textAt + labelWidth(p.m.label ?? p.m.title)), rank: TYPE_RANK[p.m.type] };
  });
  const { lanes, count } = packLanes(spans);
  return { placed: pre.map((p) => ({ ...p, lane: lanes.get(p.m.id) ?? 0 })), lanes: count };
}

/** "14 Oct 2026" or "14 Oct 2026 – 2 Nov 2026". */
export function markRange(m: Mark): string {
  return m.end !== null && m.end !== m.start ? `${prettyDay(m.start)} – ${prettyDay(m.end)}` : prettyDay(m.start);
}

// ---------- for people: short dates, stages, events ----------

/** "Oct 15" this year, "Oct 15, 2026" another year (UTC days, en-US like the rest of the app). */
export function shortDay(t: number, today: number): string {
  const d = new Date(t);
  const same = d.getUTCFullYear() === new Date(today).getUTCFullYear();
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${same ? "" : `, ${d.getUTCFullYear()}`}`;
}

/** "Oct 1 – Oct 5" or "Oct 15". */
export function shortRange(m: Pick<Mark, "start" | "end">, today: number): string {
  return m.end !== null && m.end !== m.start ? `${shortDay(m.start, today)} – ${shortDay(m.end, today)}` : shortDay(m.start, today);
}

export type StageKind = "install" | "commissioning" | "ems";

export interface Stage {
  /** Different units at this stage (installed and in place, commissioned, enrolled in the site EMS). */
  units: number;
  /** Records behind them (check runs, links): more than `units` when a loop repeats. */
  records: number;
  /** Newest day among them, or null. */
  last: number | null;
  /** Units whose record is dated after today. */
  future: number;
  /** First future day, for "dated Dec 7 (future)". */
  futureDay: number | null;
  /** EMS: links removed; commissioning: units with checks open or failed and not yet passed. */
  other: number;
}

export interface SiteStages {
  site: Site;
  install: Stage;
  commissioning: Stage;
  ems: Stage;
  /** Units installed here that the site EMS reads now (omega/fleet, as the Overview counts), or null when unknown. */
  online: number | null;
  /** The next open plan (soonest due, late ones first), or null. */
  next: Mark | null;
  plans: number;
  overdue: number;
  /** Quiet checks in words: future-dated facts, a site status the facts contradict. */
  warnings: string[];
  /** Anything recorded or planned at all. */
  active: boolean;
}

const unitOf = (m: Mark) => m.unitKey ?? m.id;

function stageOf(ms: Mark[], counts: (m: Mark) => boolean, otherOf?: (ms: Mark[], counted: Set<string>) => number): Stage {
  const hit = ms.filter(counts);
  const units = new Set(hit.map(unitOf));
  const future = hit.filter((m) => m.future);
  const lastOf = (xs: Mark[]) => (xs.length ? Math.max(...xs.map((m) => m.end ?? m.start)) : null);
  return {
    units: units.size,
    records: ms.length,
    last: lastOf(hit),
    future: new Set(future.map(unitOf)).size,
    futureDay: future.length ? Math.min(...future.map((m) => m.start)) : null,
    other: otherOf ? otherOf(ms, units) : 0,
  };
}

/**
 * Stages per site: what is installed, commissioned and enrolled, counted by unit, plus what is next.
 * `online`: units online now per site, from omega/fleet (the Overview's numbers).
 */
export function siteStages(rows: readonly SiteRow[], today: number, online?: (siteId: string) => number): SiteStages[] {
  return rows.map(({ site, marks }) => {
    const of = (t: MarkType) => marks.filter((m) => m.type === t);
    const install = stageOf(of("install"), (m) => m.raw !== "removed");
    const commissioning = stageOf(of("commissioning"), (m) => m.raw === "complete", (ms, done) => new Set(ms.filter((m) => !done.has(unitOf(m))).map(unitOf)).size);
    const ems = stageOf(of("ems"), (m) => m.raw === "active", (ms, on) => new Set(ms.filter((m) => m.raw === "inactive" && !on.has(unitOf(m))).map(unitOf)).size + ms.filter((m) => m.raw === "inactive" && on.has(unitOf(m))).length);
    const open = of("planned").filter((m) => m.state !== "done");
    const next = [...open].sort((a, b) => Number(b.state === "overdue") - Number(a.state === "overdue") || (a.end ?? a.start) - (b.end ?? b.start))[0] ?? null;
    const warnings: string[] = [];
    if (install.futureDay !== null) warnings.push(`Install dated ${shortDay(install.futureDay, today)} (future)`);
    const late = [commissioning, ems].find((s) => s.futureDay !== null);
    if (late && install.futureDay === null) warnings.push(`A record dated ${shortDay(late.futureDay!, today)} (future)`);
    const stale = staleStageNote(site.status, install.units || ems.units);
    if (stale) warnings.push(stale);
    return { site, install, commissioning, ems, online: online ? online(site.id) : null, next, plans: of("planned").length, overdue: open.filter((m) => m.state === "overdue").length, warnings, active: marks.length > 0 };
  });
}

/**
 * "5 sites · 28 units installed · 23 commissioned · 22 enrolled · 16 online now · nothing late". Online
 * comes from omega/fleet (the Overview's "Units online"); without it the line leaves it out.
 */
export function summaryLine(stages: readonly SiteStages[]): string {
  const sum = (k: StageKind) => stages.reduce((n, s) => n + s[k].units, 0);
  const late = stages.reduce((n, s) => n + s.overdue, 0);
  const sites = `${stages.length} ${stages.length === 1 ? "site" : "sites"}`;
  const inst = sum("install");
  if (!inst && !sum("commissioning") && !sum("ems") && !late) return `${sites} · nothing installed yet`;
  const known = stages.every((s) => s.online !== null);
  const online = stages.reduce((n, s) => n + (s.online ?? 0), 0);
  return [sites, `${inst} ${inst === 1 ? "unit" : "units"} installed`, `${sum("commissioning")} commissioned`, `${sum("ems")} enrolled`, known && `${online} online now`, late ? `${late} late` : "nothing late"].filter(Boolean).join(" · ");
}

export interface EventGroup {
  /** Stable key: site × kind × state × unit (or the plan's own id). */
  key: string;
  siteId: string;
  type: MarkType;
  /** The newest mark of the group (its date, its record). */
  mark: Mark;
  /** How many records the group stands for (31 check runs of one unit). */
  runs: number;
  /** Newest and oldest day. */
  last: number;
  first: number;
}

/** One event per site × milestone × unit (simulation loops repeat records), newest first. */
export function eventGroups(marks: readonly Mark[]): EventGroup[] {
  const by = new Map<string, Mark[]>();
  for (const m of marks) {
    const key = m.plan || !m.unitKey ? m.id : [m.siteId, m.type, m.raw ?? m.state, m.unitKey].join("|");
    by.set(key, [...(by.get(key) ?? []), m]);
  }
  const at = (m: Mark) => m.end ?? m.start;
  return [...by]
    .map(([key, ms]) => {
      const sorted = [...ms].sort((a, b) => at(b) - at(a) || b.id.localeCompare(a.id));
      return { key, siteId: sorted[0].siteId, type: sorted[0].type, mark: sorted[0], runs: ms.length, last: at(sorted[0]), first: Math.min(...ms.map((m) => m.start)) };
    })
    .sort((a, b) => b.last - a.last || a.type.localeCompare(b.type) || (a.mark.unitName ?? a.mark.label ?? "").localeCompare(b.mark.unitName ?? b.mark.label ?? "", undefined, { numeric: true }));
}

/** Week view when everything sits within six weeks of today (a month view would be empty columns). */
export function defaultZoom(marks: readonly Mark[], today: number): Zoom {
  if (!marks.length) return "month";
  const near = marks.every((m) => Math.abs(m.start - today) <= 42 * DAY && Math.abs((m.end ?? m.start) - today) <= 42 * DAY);
  return near ? "week" : "month";
}

// ---------- the decluttered page: unit stages strip, site groups, per-site lifetime ----------

/** The strip's stages (keys are the Deployment dashboard's `stage=` contract; `ems` is Timeline's own). */
export type UnitStage = "deploy" | "commission" | "ems" | "operate";

export const UNIT_STAGES: readonly { key: UnitStage; label: string; kind: MarkType | null; hint: string }[] = [
  { key: "deploy", label: "Installed", kind: "install", hint: "Units installed and in place at a site" },
  { key: "commission", label: "Commissioned", kind: "commissioning", hint: "Units whose site checks passed" },
  { key: "ems", label: "Enrolled", kind: "ems", hint: "Units on their site EMS's list" },
  { key: "operate", label: "Online", kind: null, hint: "Units the site EMS reads right now" },
];

/** A `stage` param (or an old `kind` link: install, commissioning, ems) as a strip stage. */
export function unitStageOf(stage: string | null | undefined, kind?: string | null): UnitStage | null {
  if (UNIT_STAGES.some((s) => s.key === stage)) return stage as UnitStage;
  return UNIT_STAGES.find((s) => s.kind && s.kind === kind)?.key ?? null;
}

/** Units of a site at a stage (online is the fleet's number; unknown counts as 0). */
export function stageUnits(s: SiteStages, k: UnitStage): number {
  return k === "deploy" ? s.install.units : k === "commission" ? s.commissioning.units : k === "ems" ? s.ems.units : (s.online ?? 0);
}

/** The strip's counts: units per stage over every site, and installs dated after today (bad data). */
export function stageTotals(stages: readonly SiteStages[]): Record<UnitStage, number> & { future: number; late: number } {
  const sum = (k: UnitStage) => stages.reduce((n, s) => n + stageUnits(s, k), 0);
  return {
    deploy: sum("deploy"),
    commission: sum("commission"),
    ems: sum("ems"),
    operate: sum("operate"),
    future: stages.reduce((n, s) => n + s.install.future, 0),
    late: stages.reduce((n, s) => n + s.overdue, 0),
  };
}

/** The events a stage filter keeps, counted like the strip: installs in place, passed commissionings, active enrolments (Online too). */
export function stageEvents(groups: readonly EventGroup[], k: UnitStage | null): EventGroup[] {
  if (!k) return [...groups];
  return groups.filter(REACHED[k === "operate" ? "ems" : k]);
}

/** Something on the site needs a look: a late plan or a record dated in the future (a lagging site status is only a badge). */
export const siteAttention = (s: SiteStages) => s.overdue > 0 || s.warnings.some((w) => w.endsWith("(future)"));

export interface LifeStep {
  key: UnitStage;
  label: string;
  state: "done" | "current" | "upcoming" | "problem";
  note: string;
  hint: string;
}

/**
 * A site's own lifetime, Installed → Commissioned → Enrolled → Online, counted in units: a step is done when
 * every installed unit reached it, the first step short of that is the current one. A future-dated install
 * is a problem step. Empty when nothing is recorded at the site.
 */
export function siteLife(s: SiteStages, today: number): LifeStep[] {
  const counts = UNIT_STAGES.map((st) => stageUnits(s, st.key));
  const base = Math.max(...counts);
  if (base === 0) return [];
  const last: (number | null)[] = [s.install.last, s.commissioning.last, s.ems.last, null];
  let current = counts.findIndex((c) => c < base);
  if (current < 0) current = counts.length; // all done
  return UNIT_STAGES.map((st, i) => {
    const n = counts[i];
    const when = last[i] !== null ? shortDay(last[i]!, today) : null;
    const note = n === 0 ? "None" : st.key === "operate" ? `${n} now` : n < base ? `${n} of ${base}` : when ? `${n} · ${when}` : `${n}`;
    const future = st.key === "deploy" && s.install.future > 0;
    return {
      key: st.key,
      label: st.label,
      state: future ? "problem" : i < current ? "done" : i === current ? "current" : "upcoming",
      // The day stays visible, as on the Unit page: "Dec 7 · future".
      note: future ? (s.install.futureDay !== null ? `${shortDay(s.install.futureDay, today)} · future` : "Future date") : note,
      hint: `${n} ${n === 1 ? "unit" : "units"} ${st.label.toLowerCase()}${when ? `, latest ${when}` : ""}${future && s.install.futureDay !== null ? `. One is dated ${shortDay(s.install.futureDay, today)}, after today` : ""}`,
    };
  });
}

/** One unit at a site: its furthest milestone, anything wrong with it, and the events behind it. */
export interface UnitRow {
  key: string;
  name: string;
  serialId: string | null;
  /** The furthest milestone reached (installed in place, commissioned, enrolled), or null (removed / only failed checks). */
  stage: Exclude<UnitStage, "operate"> | null;
  /** The day of the furthest milestone (or of the newest event). */
  last: number;
  problem: "failed" | "future" | "removed" | null;
  events: EventGroup[];
}

const REACHED: Record<string, (g: EventGroup) => boolean> = {
  ems: (g) => g.type === "ems" && g.mark.raw === "active",
  commission: (g) => g.type === "commissioning" && g.mark.raw === "complete",
  deploy: (g) => g.type === "install" && g.mark.raw !== "removed",
};

/**
 * A site's recorded events folded to one row per unit (31 check runs, an install and an enrolment of one
 * unit are one row). With a stage, only units with that stage's events, dated by them. Problems first.
 */
export function unitRows(groups: readonly EventGroup[], k: UnitStage | null = null): UnitRow[] {
  const by = new Map<string, EventGroup[]>();
  for (const g of groups) {
    if (g.type === "planned") continue;
    const key = g.mark.unitKey ?? g.mark.id;
    by.set(key, [...(by.get(key) ?? []), g]);
  }
  const rows: UnitRow[] = [];
  for (const [key, events] of by) {
    const own = k ? stageEvents(events, k) : events;
    if (!own.length) continue;
    const stage = (["ems", "commission", "deploy"] as const).find((st) => events.some(REACHED[st])) ?? null;
    const reached = stage ? events.filter(REACHED[stage]) : events;
    const dated = k ? own : reached;
    const problem = own.some((g) => g.mark.future) ? "future" : own.some((g) => g.type === "commissioning" && g.mark.raw === "failed") && stage !== "ems" ? "failed" : !stage ? "removed" : null;
    const m = events[0].mark;
    rows.push({ key, name: m.unitName ?? m.label ?? m.title, serialId: events.find((g) => g.mark.serialId)?.mark.serialId ?? null, stage, last: Math.max(...dated.map((g) => g.last)), problem, events });
  }
  return rows.sort((a, b) => Number(!!b.problem) - Number(!!a.problem) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
