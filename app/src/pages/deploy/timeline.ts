// Pure logic for the deployment timeline: UTC day maths, the two scales (daily for "so far",
// quarterly for "road ahead"), quarter ticks, greedy lane packing, seed data and normalisation.
// Dates are "YYYY-MM-DD" strings in the data and UTC-midnight milliseconds in the maths, so a
// milestone never drifts a day with the viewer's timezone.

export type Status = "done" | "planned" | "proposed";
export const STATUSES: Status[] = ["done", "planned", "proposed"];

export interface Milestone {
  id: string;
  title: string;
  start: string; // YYYY-MM-DD
  end?: string; // YYYY-MM-DD, inclusive; present for ranges
  note?: string;
  status: Status;
  owner?: string;
}

export interface TimelineDoc {
  v: 1;
  milestones: Milestone[];
}

export type Zoom = "week" | "quarter" | "all";
export const ZOOMS: Zoom[] = ["week", "quarter", "all"];

export const DAY = 86_400_000;

/** "YYYY-MM-DD" → UTC midnight ms, or null if malformed or not a real calendar day. */
export function parseDay(s: unknown): number | null {
  if (typeof s !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t;
}

/** UTC ms → "YYYY-MM-DD". */
export function fmtDay(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** The viewer's calendar day (local clock), as UTC midnight ms. */
export function localDay(now: Date = new Date()): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "14 Oct 2026" (locale-free so tests and every machine agree). */
export function prettyDay(t: number): string {
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function prettyRange(m: Milestone): string {
  const s = parseDay(m.start);
  if (s === null) return m.start;
  const e = m.end ? parseDay(m.end) : null;
  return e !== null && e !== s ? `${prettyDay(s)} – ${prettyDay(e)}` : prettyDay(s);
}

// ---------- scales ----------

export interface Tick {
  key: string;
  label: string;
  sub?: string;
  x: number;
  w: number;
  today?: boolean;
}

export interface Scale {
  kind: "daily" | "quarterly";
  from: number; // UTC ms, inclusive
  to: number; // UTC ms, exclusive
  width: number;
  /** Position of an instant. */
  x(t: number): number;
  /** Where a point milestone on day `t` sits (centre of the day on the daily scale). */
  point(t: number): number;
  ticks: Tick[];
}

/** One column per day from `from` to `to` (both inclusive days). */
export function dailyScale(from: number, to: number, pxPerDay: number, today?: number): Scale {
  const end = to + DAY;
  const x = (t: number) => ((t - from) / DAY) * pxPerDay;
  const ticks: Tick[] = [];
  for (let t = from; t < end; t += DAY) {
    const d = new Date(t);
    ticks.push({
      key: fmtDay(t),
      label: `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()}`,
      sub: MONTHS[d.getUTCMonth()],
      x: x(t),
      w: pxPerDay,
      today: t === today,
    });
  }
  return { kind: "daily", from, to: end, width: x(end), x, point: (t) => x(t + DAY / 2), ticks };
}

/** Quarter index: year*4 + (0..3). */
export function quarterOf(t: number): number {
  const d = new Date(t);
  return d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3);
}

export function quarterStart(q: number): number {
  return Date.UTC(Math.floor(q / 4), (q % 4) * 3, 1);
}

export function quarterLabel(q: number): string {
  return `Q${(q % 4) + 1} ${Math.floor(q / 4)}`;
}

/** Ticks for every quarter touching [from, to]. */
export function quarterTicks(from: number, to: number, pxPerQuarter: number): Tick[] {
  const q0 = quarterOf(from);
  const q1 = quarterOf(to);
  const out: Tick[] = [];
  for (let q = q0; q <= q1; q++) {
    out.push({
      key: `q${q}`,
      label: `Q${(q % 4) + 1}`,
      sub: String(Math.floor(q / 4)),
      x: (q - q0) * pxPerQuarter,
      w: pxPerQuarter,
    });
  }
  return out;
}

/** Whole quarters covering [from, to]; an instant maps linearly within its quarter. */
export function quarterlyScale(from: number, to: number, pxPerQuarter: number): Scale {
  const q0 = quarterOf(from);
  const q1 = quarterOf(to);
  const x = (t: number) => {
    const q = quarterOf(t);
    const s = quarterStart(q);
    const e = quarterStart(q + 1);
    return (q - q0 + (t - s) / (e - s)) * pxPerQuarter;
  };
  return {
    kind: "quarterly",
    from: quarterStart(q0),
    to: quarterStart(q1 + 1),
    width: (q1 - q0 + 1) * pxPerQuarter,
    x,
    point: x,
    ticks: quarterTicks(from, to, pxPerQuarter),
  };
}

// ---------- lane packing ----------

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
    if (lane < 0) {
      lane = ends.length;
      ends.push(s.x1);
    } else ends[lane] = s.x1;
    lanes.set(s.id, lane);
  }
  return { lanes, count: ends.length };
}

export const LABEL_MAX = 260;
/** Rough width of a 12px label (no DOM measuring, so layout is pure). */
export function labelWidth(title: string): number {
  return Math.min(LABEL_MAX, Math.ceil(title.length * 6.8) + 8);
}

export interface Placed {
  m: Milestone;
  range: boolean;
  /** Mark start / end in band px (end == start for points). */
  x0: number;
  x1: number;
  lane: number;
}

const DIAMOND = 14;

/** Places milestones on a scale and packs them into lanes so marks and labels don't collide. */
export function layoutBand(ms: Milestone[], scale: Scale): { placed: Placed[]; lanes: number } {
  const pre: Omit<Placed, "lane">[] = [];
  for (const m of ms) {
    const s = parseDay(m.start);
    if (s === null) continue;
    const e = m.end ? parseDay(m.end) : null;
    const range = e !== null && e > s;
    if (range) {
      const x0 = scale.x(s);
      const x1 = Math.max(x0 + 6, scale.x(e! + DAY));
      pre.push({ m, range, x0, x1 });
    } else {
      const x = scale.point(s);
      pre.push({ m, range, x0: x, x1: x });
    }
  }
  const spans = pre.map((p) => {
    const left = p.range ? p.x0 : p.x0 - DIAMOND / 2;
    const labelEnd = p.range ? p.x0 + 10 + labelWidth(p.m.title) : p.x0 + DIAMOND / 2 + 6 + labelWidth(p.m.title);
    return { id: p.m.id, x0: left, x1: Math.max(p.x1, labelEnd) };
  });
  const { lanes, count } = packLanes(spans);
  return { placed: pre.map((p) => ({ ...p, lane: lanes.get(p.m.id) ?? 0 })), lanes: count };
}

// ---------- bands ----------

export const SOFAR_START = parseDay("2026-10-07")!;
export const SOFAR_END = parseDay("2026-10-15")!;
export const AHEAD_START = parseDay("2026-10-01")!;
export const AHEAD_END = parseDay("2028-12-31")!;
export const PX_PER_DAY = 120;
export const PX_PER_QUARTER = 120;

/** The so-far window: the seeded week, stretched to include today (at most ~8 weeks). */
export function soFarWindow(today: number): { from: number; to: number } {
  const to = Math.min(Math.max(SOFAR_END, today + DAY), SOFAR_START + 56 * DAY);
  return { from: SOFAR_START, to };
}

export function inSoFar(m: Milestone, today: number): boolean {
  const s = parseDay(m.start);
  if (s === null) return false;
  const w = soFarWindow(today);
  return s >= w.from && s <= w.to;
}

/** Splits milestones into the two bands and builds each band's scale. */
export function bands(ms: Milestone[], today: number) {
  const sofar = ms.filter((m) => inSoFar(m, today));
  const ahead = ms.filter((m) => !inSoFar(m, today) && parseDay(m.start) !== null);
  const w = soFarWindow(today);
  let from = AHEAD_START;
  let to = AHEAD_END;
  for (const m of ahead) {
    const s = parseDay(m.start)!;
    const e = (m.end && parseDay(m.end)) || s;
    from = Math.min(from, s);
    to = Math.max(to, e);
  }
  return {
    sofar,
    ahead,
    daily: dailyScale(w.from, w.to, PX_PER_DAY, today),
    quarterly: quarterlyScale(from, to, PX_PER_QUARTER),
  };
}

// ---------- data ----------

export function sortMilestones(ms: Milestone[]): Milestone[] {
  return [...ms].sort(
    (a, b) =>
      (parseDay(a.start) ?? 0) - (parseDay(b.start) ?? 0) ||
      (parseDay(a.end ?? a.start) ?? 0) - (parseDay(b.end ?? b.start) ?? 0) ||
      a.title.localeCompare(b.title),
  );
}

const PROPOSED = "Proposed in the Exec Summary.";

export function seedMilestones(): Milestone[] {
  const done = (id: string, start: string, title: string, extra: Partial<Milestone> = {}): Milestone => ({
    id,
    title,
    start,
    status: "done",
    ...extra,
  });
  const prop = (id: string, start: string, title: string, end?: string): Milestone => ({
    id,
    title,
    start,
    ...(end ? { end } : {}),
    status: "proposed",
    note: PROPOSED,
  });
  return [
    done("seed-flight", "2026-10-08", "First real DEXI-5 flight", { note: "Flown from the flight app." }),
    done("seed-square", "2026-10-08", "Square mission with Jev", { note: "Same day as the first real flight." }),
    done("seed-orb", "2026-10-12", "Orb capture ships"),
    done("seed-sim", "2026-10-13", "Sim boxes dodo-sim-2 / -3 live"),
    done("seed-twin", "2026-10-13", "Austin HQ twin built in Orb"),
    done("seed-org", "2026-10-14", "ExoDyne GitHub org"),
    done("seed-omega", "2026-10-14", "Omega Star", { note: "This workspace." }),
    done("seed-video", "2026-10-14", "End-to-end demo video", { owner: "Bill" }),
    done("seed-board", "2026-10-14", "Felipe's whiteboard", { owner: "Felipe" }),
    prop("seed-lead", "2026-12-01", "One accountable Autonomous Deployment program lead"),
    prop("seed-nucleus", "2027-01-01", "Instrument Nucleus: task hours by task ID", "2027-06-30"),
    prop("seed-dclass", "2027-01-31", "D-class gate: design-for-automation requirements in V2.0"),
    prop("seed-eps27", "2027-07-01", "EPS27 design freeze"),
    prop("seed-10mw", "2028-01-01", "A 10 MW site", "2028-12-31"),
  ];
}

export function seedDoc(): TimelineDoc {
  return { v: 1, milestones: seedMilestones() };
}

export function newId(): string {
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** One loaded/edited record → a valid milestone, or null. Swaps reversed ranges; drops bad ends. */
export function normaliseMilestone(raw: unknown): Milestone | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const title = str(r.title);
  const s = parseDay(r.start);
  if (!title || s === null) return null;
  let start = fmtDay(s);
  const e = parseDay(r.end);
  let end = e !== null && e !== s ? fmtDay(e) : undefined;
  if (end && e! < s) [start, end] = [end, start];
  const status: Status = STATUSES.includes(r.status as Status) ? (r.status as Status) : "planned";
  const m: Milestone = { id: str(r.id) || newId(), title, start, status };
  if (end) m.end = end;
  const note = str(r.note);
  const owner = str(r.owner);
  if (note) m.note = note;
  if (owner) m.owner = owner;
  return m;
}

/** A stored blob → a clean doc, or null when it isn't one (caller seeds). Duplicate ids are renamed. */
export function normaliseDoc(raw: unknown): TimelineDoc | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || !Array.isArray(r.milestones)) return null;
  const seen = new Set<string>();
  const milestones: Milestone[] = [];
  for (const item of r.milestones) {
    const m = normaliseMilestone(item);
    if (!m) continue;
    if (seen.has(m.id)) m.id = newId();
    seen.add(m.id);
    milestones.push(m);
  }
  return { v: 1, milestones };
}

export function storeKey(tabId: string): string {
  return `deploy.timeline/${tabId}`;
}
