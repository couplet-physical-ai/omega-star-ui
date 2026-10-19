// The build process in people's words, for the Manufacturing views: which run a build belongs to,
// whether it's stuck, which station it's at (from its recorded steps), the week it was built, and a
// traveler cut into its stations. Pure; the views turn these into StageStrip / GroupedList shapes.

import type { WorkOrder, WorkOrderStatus } from "../../../omega/data";
import { day, explainCode, stepLabel } from "../../../ui/human";
import { unitSeries } from "../../../ui/human/helpers";
import { plainName, routeTemplate, stationWords, unitOfWo, type MfgData, type StepExecution, type WoRow } from "./model";

// ---------- stages ----------

/** The strip's stages, in process order (§4 keys: `mfg.sheet?stage=open|in_progress|complete`). */
export const BUILD_STAGES: readonly { key: WorkOrderStatus; label: string; hint: string }[] = [
  { key: "open", label: "Not started", hint: "Opened, no step recorded yet" },
  { key: "in_progress", label: "In build", hint: "Moving through the stations" },
  { key: "complete", label: "Built", hint: "Every station done" },
];
export const STAGE_KEYS = BUILD_STAGES.map((s) => s.key as string);

/** A build's stage as a badge: the strip's words ("In build"), not the record's status enum. */
export const STAGE_BADGE: Record<WorkOrderStatus, { label: string; tone: "info" | "neutral" | "good" }> = {
  open: { label: "Not started", tone: "neutral" },
  in_progress: { label: "In build", tone: "info" },
  complete: { label: "Built", tone: "good" },
  cancelled: { label: "Called off", tone: "neutral" },
};

const DAY = 24 * 3600 * 1000;
/** Nothing moved for 2 days (the Dashboard's `isStalled`, same rule). */
export const STUCK_MS = 2 * DAY;
const at = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/** In build, and neither started nor changed in the last 2 days. */
export const isStuck = (wo: WorkOrder, now = Date.now()) =>
  wo.status === "in_progress" && now - at(wo.started_at) > STUCK_MS && now - at(wo.updated_at) > STUCK_MS;

// ---------- runs ----------

export interface Run {
  /** Groups builds of one run family ("live" holds Live demo 0…9). */
  key: string;
  /** "Middle East", "Live demo", "QR rehearsal", "Run QRS1", "P3 unit". */
  label: string;
  /** The run in full, when it differs per unit ("Live demo 6"); null when the label says it all. */
  detail: string | null;
}

/** The build run a work order belongs to, in words; real work orders without a run group by what they build. */
const runs = new WeakMap<WoRow, Run>();
export function runOf(r: WoRow): Run {
  let run = runs.get(r);
  if (!run) runs.set(r, (run = runWords(r)));
  return run;
}

function runWords(r: WoRow): Run {
  const info = explainCode(r.wo.wo_number);
  const code = info?.kind === "work_order" ? (info.run ?? null) : null;
  if (code) {
    const serial = info?.unit ? `${code}-P3-SIM-${info.unit}` : null;
    const words = (serial && unitSeries(serial)) || `Run ${code}`;
    if (/^LIVE\d*$/i.test(code)) return { key: "live", label: "Live demo", detail: words };
    if (/^CWT\d+$/i.test(code)) return { key: "cwt", label: "Test run", detail: null };
    if (/QRSIM/i.test(r.wo.wo_number)) return { key: `qr:${code}`, label: "QR rehearsal", detail: null };
    return { key: `run:${code}`, label: words, detail: null };
  }
  const what = plainName(r.part?.name) || r.part?.part_number || "Other builds";
  return { key: `part:${r.part?.id ?? "none"}`, label: what, detail: null };
}

/**
 * "P3 #0017", with the run when the list mixes runs ("P3 #0001 · Live demo 6"). Inside a group that
 * already names the run family (`group` = "Live demo"), only the run's own number: "Run 6 · P3 #0001".
 */
export function unitTitle(r: WoRow, withRun: boolean, group?: string): string {
  const u = unitOfWo(r.wo.wo_number);
  if (!withRun || !u.named) return u.title;
  const run = runOf(r);
  const full = run.detail ?? run.label;
  if (group && full !== group && full.startsWith(`${group} `)) return `Run ${full.slice(group.length + 1)} · ${u.title}`;
  if (group && full === group) return u.title;
  return `${u.title} · ${full}`;
}

// ---------- where a build is ----------

/** The finished build whose stations make the route: the same revision's newest, else the same run's (each
 *  Live demo has its own revision), else the newest build of a part with the same name. */
export function routeFor(all: readonly WoRow[], cur: WoRow): WoRow | null {
  const same = routeTemplate(all, cur);
  if (same) return same;
  const run = runOf(cur).key;
  const name = plainName(cur.part?.name);
  let byRun: WoRow | null = null;
  let byName: WoRow | null = null;
  const newer = (r: WoRow, b: WoRow | null) => !b || (r.wo.completed_at ?? "") > (b.wo.completed_at ?? "");
  for (const r of all) {
    if (r.key === cur.key || r.wo.status !== "complete") continue;
    if (runOf(r).key === run && newer(r, byRun)) byRun = r;
    else if (name && plainName(r.part?.name) === name && newer(r, byName)) byName = r;
  }
  return byRun ?? byName;
}

const STATION = /^station\/([a-z0-9_-]+)$/i;
export const isStationStep = (code: string) => STATION.test(code);

/** A station's short name for strips and steppers: "Sub-assembly", "Final assembly", "Shipping". */
export function stationShort(code: string): string {
  const s = stepLabel(code).replace(/\s+station$/i, "").replace(/^P3\s+/i, "");
  return s ? s[0].toUpperCase() + s.slice(1) : code;
}

/** The stations of a finished build, in the order it passed them: the route the others follow. */
export function stationRoute(steps: readonly StepExecution[]): string[] {
  const out: string[] = [];
  for (const s of steps) if (isStationStep(s.step_code) && !out.includes(s.step_code)) out.push(s.step_code);
  return out;
}

export interface Position {
  /** Stations passed. */
  passed: number;
  /** Stations on the route; null without one. */
  total: number | null;
  /** The station the build is at now (the next one on the route); null when the route is done or unknown. */
  station: string | null;
  /** Where it is in words when there's no route: the last step's station ("Bench 3"). */
  where: string | null;
}

/** Where a build stands: stations passed of its route, and the one it's at. Steps in time order. */
export function buildPosition(steps: readonly StepExecution[], route: readonly string[] | null, d?: Pick<MfgData, "stations">): Position {
  const passed = new Set(steps.filter((s) => isStationStep(s.step_code)).map((s) => s.step_code));
  const last = steps[steps.length - 1];
  const where = last?.station_id && d ? stationWords(d.stations.get(last.station_id)) || null : null;
  if (!route?.length) return { passed: passed.size, total: null, station: null, where };
  const next = route.find((c) => !passed.has(c)) ?? null;
  return { passed: passed.size, total: Math.max(route.length, passed.size), station: next, where };
}

/** "Station 4 of 7" (the one it's at), "All 7 stations done", "3 stations done". */
export function positionWords(p: Position): string {
  if (p.total === null) return p.passed ? `${p.passed} station${p.passed === 1 ? "" : "s"} done` : "";
  if (!p.station) return `All ${p.total} stations done`;
  return `Station ${Math.min(p.passed + 1, p.total)} of ${p.total}`;
}

// ---------- weeks ----------

const startOfWeek = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Monday
  return d.getTime();
};
const SHORT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** The week a build finished, Monday first: "This week", "Last week", "Oct 5–11", "Sep 28–Oct 4". Key sorts newest first by negating. */
export function weekOf(iso: string | null | undefined, now = Date.now()): { key: string; label: string; start: number } {
  const t = at(iso);
  if (!Number.isFinite(t)) return { key: "none", label: "No finish date", start: -Infinity };
  const start = startOfWeek(t);
  const thisWeek = startOfWeek(now);
  if (start >= thisWeek) return { key: String(start), label: "This week", start };
  const lastWeek = startOfWeek(thisWeek - DAY);
  if (start === lastWeek) return { key: String(start), label: "Last week", start };
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  const a = SHORT.format(start);
  const b = SHORT.format(end);
  const sameMonth = a.split(" ")[0] === b.split(" ")[0];
  const year = new Date(start).getFullYear() !== new Date(now).getFullYear() ? `, ${new Date(start).getFullYear()}` : "";
  return { key: String(start), label: `${a}–${sameMonth ? b.split(" ")[1] : b}${year}`, start };
}

/** "Oct 16" (with the year when it isn't this one). */
export const shortDay = (iso: string | null | undefined) => {
  const s = iso ? day(iso) : "";
  return s.replace(new RegExp(`, ${new Date().getFullYear()}$`), "");
};

// ---------- a traveler, station by station ----------

export interface StationLeg {
  key: string;
  /** The station step's code ("station/subassembly"); null for steps after the last station (the current leg). */
  code: string | null;
  label: string;
  steps: StepExecution[];
  /** When the station was done (its station step). */
  doneAt: string | null;
}

/**
 * A traveler cut into stations: each `station/…` step closes its station; the steps before it belong to
 * it (a step at the same physical station as a later station step goes with that one). Steps after the
 * last station step form the current leg, named by `next` (the route's next station). Travelers without
 * station steps group by each step's own station, in order ("Hive build cell 1"), else one "Steps" leg.
 */
export function stationLegs(steps: readonly StepExecution[], d: Pick<MfgData, "stations">, next: string | null = null): StationLeg[] {
  const stationIdx = steps.map((s, i) => (isStationStep(s.step_code) ? i : -1)).filter((i) => i >= 0);
  if (!stationIdx.length) return looseLegs(steps, d);
  const legs: StationLeg[] = stationIdx.map((i) => ({ key: steps[i].step_code, code: steps[i].step_code, label: stationShort(steps[i].step_code), steps: [], doneAt: steps[i].occurred_at }));
  const tail: StepExecution[] = [];
  const byPlace = new Map<string, number>();
  stationIdx.forEach((i, k) => {
    const place = steps[i].station_id;
    if (place && !byPlace.has(place)) byPlace.set(place, k);
  });
  steps.forEach((s, i) => {
    const own = stationIdx.indexOf(i);
    if (own >= 0) return void legs[own].steps.push(s);
    const after = stationIdx.findIndex((j) => j > i);
    const same = s.station_id ? byPlace.get(s.station_id) : undefined;
    // The same physical place as the station just closed or one still ahead: that station's (a QA check
    // recorded the same second as its station step, a sub-assembly fitted at the black-box cradle).
    const floor = after < 0 ? stationIdx.length - 1 : after - 1;
    const k = same !== undefined && same >= floor ? same : after;
    if (k < 0) tail.push(s);
    else legs[k].steps.push(s);
  });
  for (const l of legs) l.steps.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || Number(isStationStep(a.step_code)) - Number(isStationStep(b.step_code)));
  if (tail.length || next) legs.push({ key: next ?? "now", code: null, label: next ? stationShort(next) : "Since the last station", steps: tail, doneAt: null });
  return legs;
}

function looseLegs(steps: readonly StepExecution[], d: Pick<MfgData, "stations">): StationLeg[] {
  const legs: StationLeg[] = [];
  for (const s of steps) {
    const name = s.station_id ? stationWords(d.stations.get(s.station_id)) || "Unknown station" : "";
    const prev = legs[legs.length - 1];
    if (prev && prev.label === (name || "Steps")) {
      prev.steps.push(s);
      prev.doneAt = s.occurred_at;
    } else legs.push({ key: `${legs.length}:${name}`, code: null, label: name || "Steps", steps: [s], doneAt: s.occurred_at });
  }
  return legs;
}
