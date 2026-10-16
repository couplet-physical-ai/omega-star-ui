// Pure model of the deployment timeline (kind "deploy.timeline"): one row per site with what
// happened (commissionings, installs, EMS go-live, from Omegastar) as solid marks and what is
// planned (Tuesday items tracking the site) as hollow ones. Days are UTC-midnight ms throughout.

import type { Commissioning, Site } from "../../omega/data";
import type { OpenTarget } from "../ops/board";
import type { SampleInput } from "../ops/sample";
import { normStatus, siteIndex, siteItems, TUESDAY_STATUS_LABEL, type SiteItem } from "../ops/tuesday";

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

export const TYPE_LABEL: Record<MarkType, string> = { commissioning: "Commissioning", install: "Install", ems: "EMS go-live", planned: "Planned (Tuesday)" };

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
}

export type TimelineInput = Pick<SampleInput, "sites" | "commissionings" | "installed" | "emsLinks" | "links" | "faults" | "ncrs" | "fls">;

const COMM_STATE: Record<Commissioning["status"], MarkState> = { complete: "done", failed: "failed", open: "active" };
const COMM_STATUS: Record<Commissioning["status"], string> = { complete: "Complete", failed: "Failed", open: "In progress" };
const entity = (type: string, id: string): OpenTarget => ({ kind: "os.entity", params: { type, id } });

type FlName = (id: string | null) => string;

/** The last day a commissioning covers: completed, failed (last update) or still open (today). */
function commissioningEnd(c: TimelineInput["commissionings"][number], today: number): number {
  if (c.completed_at) return parseDay(c.completed_at) ?? today;
  return c.status === "failed" ? (parseDay(c.updated_at) ?? today) : today;
}

function commissioningMark(c: TimelineInput["commissionings"][number], fl: FlName, today: number): Mark | null {
  const start = parseDay(c.created_at);
  if (start === null) return null;
  return {
    id: `commissioning:${c.id}`, siteId: c.site_id, type: "commissioning", plan: false, title: `Commissioning ${fl(c.functional_location_id)}`.trim(),
    start, end: Math.max(start, commissioningEnd(c, today)), state: COMM_STATE[c.status], status: COMM_STATUS[c.status], owner: null,
    open: entity("commissioning", c.id),
  };
}

function installMark(a: TimelineInput["installed"][number], fl: FlName): Mark | null {
  const start = parseDay(a.valid_from);
  if (start === null) return null;
  const removed = a.valid_to !== null;
  return {
    id: `install:${a.id}`, siteId: a.site_id, type: "install", plan: false, title: `Installed ${fl(a.functional_location_id)}`.trim(),
    start, end: null, state: "done", status: removed ? "Removed since" : "In place", owner: null, open: entity("installed_asset", a.id),
  };
}

function emsMark(e: TimelineInput["emsLinks"][number], siteId: string | undefined): Mark | null {
  const start = parseDay(e.created_at);
  if (start === null || !siteId) return null;
  return {
    id: `ems:${e.id}`, siteId, type: "ems", plan: false, title: `EMS live: ${e.ems_system_id}`, start, end: null,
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

/** Every drawable mark, facts and plans, for every site. */
export function buildMarks(input: TimelineInput, today: number): Built {
  const flCode = new Map(input.fls.map((f) => [f.id, f.code]));
  const fl: FlName = (id) => (id ? (flCode.get(id) ?? "") : "");
  const ix = siteIndex(input);
  const siteOfEms = emsSite(input, ix.serialSite);
  const planned = siteItems(input.links, ix).filter((s) => s.siteId && tracks(s));
  const marks = [
    ...input.commissionings.map((c) => commissioningMark(c, fl, today)),
    ...input.installed.map((a) => installMark(a, fl)),
    ...input.emsLinks.map((e) => emsMark(e, siteOfEms(e))),
    ...planned.map((s) => plannedMark(s, today)),
  ].filter((m): m is Mark => m !== null);
  const undated = planned.filter((s) => !marks.some((m) => m.item === s));
  return { marks, undated };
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
const clusterKey = (m: Mark) => [m.type, m.state, m.plan, Math.floor(m.start / DAY)].join(":");

function clusterOf(ms: Mark[]): Mark {
  const m = ms[0];
  if (ms.length === 1) return m;
  return { ...m, id: "group:" + m.siteId + ":" + clusterKey(m), title: TYPE_LABEL[m.type] + " ×" + ms.length, open: null, item: undefined, count: ms.length };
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

export type Zoom = "month" | "quarter";
export const ZOOMS: Zoom[] = ["month", "quarter"];
export const PX_PER_DAY: Record<Zoom, number> = { month: 5, quarter: 1.6 };
const MONTHS_PER_STEP: Record<Zoom, number> = { month: 1, quarter: 3 };

/** First day of the month (zoom month) or quarter containing t, `steps` periods later. */
export function periodStart(t: number, zoom: Zoom, steps = 0): number {
  const d = new Date(t);
  const n = MONTHS_PER_STEP[zoom];
  const m = Math.floor(d.getUTCMonth() / n) * n + steps * n;
  return Date.UTC(d.getUTCFullYear(), m, 1);
}

/** The drawn span: all marks plus 30 days back and 90 ahead of today, in whole periods. */
export function timeWindow(marks: readonly Mark[], today: number, zoom: Zoom): { from: number; to: number } {
  let from = today - 30 * DAY;
  let to = today + 90 * DAY;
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
  return { zoom, from: win.from, to: win.to, width: x(win.to), x, dayAt: (px0) => win.from + Math.floor(px0 / px) * DAY, ticks };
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
}

/** Greedy interval packing: sort by start, put each span in the first lane it fits (with `gap`). */
export function packLanes(spans: Span[], gap = 8): { lanes: Map<string, number>; count: number } {
  const sorted = [...spans].sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1 || a.id.localeCompare(b.id));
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
    return { id: p.m.id, x0: left, x1: Math.max(p.x1, textAt + labelWidth(p.m.title)) };
  });
  const { lanes, count } = packLanes(spans);
  return { placed: pre.map((p) => ({ ...p, lane: lanes.get(p.m.id) ?? 0 })), lanes: count };
}

/** "14 Oct 2026" or "14 Oct 2026 – 2 Nov 2026". */
export function markRange(m: Mark): string {
  return m.end !== null && m.end !== m.start ? `${prettyDay(m.start)} – ${prettyDay(m.end)}` : prettyDay(m.start);
}
