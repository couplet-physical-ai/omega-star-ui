// Operations › EMS: what Omegastar's EMS gateway answers (/api/v1/ems/*, src/integrations/ems/model.rs) and
// the words the page and its tools show for it. Pure: no React, no fetching. A null is "not reported", never 0.

export type Health = "green" | "amber" | "red" | "unknown";
export type Tone = "ok" | "warn" | "bad" | "muted" | "plain";

export interface EmsFreshness {
  fetched_at: string;
  stale: boolean;
  error: string | null;
}

export interface EmsCounts {
  green: number;
  amber: number;
  red: number;
  unknown: number;
}

export interface EmsSystemCounts {
  total: number | null;
  offline: number | null;
  faulted: number | null;
  degraded: number | null;
}

export interface EmsFaultCode {
  kind: string;
  code: string;
  severity: string;
  systems: number;
  of: number;
  system_ids: string[];
  /** Earliest raise of this code's active alarms on its systems (cloud-EMS alarm events); null = not known.
   *  Absent from older gateways. */
  raised_at?: string | null;
  /** Where `raised_at` came from: "site" (the site's own clock) or "heartbeat" (first seen in one). */
  raised_source?: string | null;
}

/** One alarm episode as cloud-EMS records it (alarms_list): raised, then cleared once (or still active). */
export interface EmsAlarm {
  alarm_id: string;
  site_id: string;
  site_name: string | null;
  system_id: string;
  system_kind: string | null;
  code: string;
  severity: string;
  raised_at: string;
  /** Heartbeat-derived: the raise happened in (raised_after, raised_at]. */
  raised_after: string | null;
  cleared_at: string | null;
  cleared_after: string | null;
  active: boolean;
  /** Null while active. */
  duration_s: number | null;
  /** "site" (the site's own event, 2 s sampling) or "heartbeat" (cloud-EMS diffing heartbeats, 30 s). */
  source: string;
  /** "site" | "heartbeat" | "superseded" (raised again while open) | null. */
  clear_source: string | null;
  event_id: string | null;
  clear_event_id: string | null;
}

export interface EmsSlaStanding {
  status: string;
  headline: string | null;
  actual: number | null;
  target: number | null;
  unit: string | null;
  objectives_met: number;
  objectives_total: number;
  open_incidents: number;
  measured_pct: number | null;
  site_minutes: string | null;
}

/** One hour: means of the site's metered SLA minutes in that UTC hour. */
export interface EmsReading {
  hour: string;
  minutes: number;
  delivered_kw: number | null;
  available_kw: number | null;
  load_kw: number | null;
  setpoint_kw: number | null;
  soc_thermal_pct: number | null;
  soc_electrical_pct: number | null;
}

export interface EmsPowerSource {
  rated_kw: number | null;
  contracted_kw: number | null;
  source: string | null;
}

export interface EmsSite {
  site_id: string;
  name: string;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string | null;
  /** As live: "offline" once the heartbeat is past cloud-EMS's stale line. */
  status: string;
  /** What cloud-EMS's directory stores (online until a site re-registers); absent from older gateways. */
  directory_status?: string;
  heartbeat_stale?: boolean;
  health: string;
  reasons: string[];
  heartbeat_age_s: number | null;
  controller_version: string | null;
  systems: EmsSystemCounts;
  worst_severity: string | null;
  faults: EmsFaultCode[];
  faults_truncated: boolean;
  sla: EmsSlaStanding | null;
  power: EmsReading | null;
  power_source: EmsPowerSource;
}

export interface EmsPeriod {
  key: string;
  label: string;
  from: string;
  to: string;
}

export interface EmsSources {
  fleet: EmsFreshness;
  fleet_generated_at: string | null;
  sla: EmsFreshness;
  power: EmsFreshness;
  /** Cloud-EMS's alarm events; absent from older gateways. */
  alarms?: EmsFreshness;
}

export interface EmsFleet {
  counts: EmsCounts;
  stale_after_s?: number;
  sla_period: EmsPeriod | null;
  sites: EmsSite[];
  sources: EmsSources;
}

export interface EmsSystem {
  system_id: string;
  name: string;
  kind: string;
  status: string;
  online: boolean;
  fault_active: boolean;
  fault_code: string | null;
  severity: string | null;
  message: string | null;
  age_s: number | null;
  /** When the active fault was raised (cloud-EMS alarm events); null = not known. Absent from older gateways. */
  fault_raised_at?: string | null;
}

export interface EmsSiteDetail {
  site: EmsSite;
  sla_period: EmsPeriod | null;
  systems: EmsSystem[] | null;
  systems_freshness: EmsFreshness;
  recent: EmsReading[];
  sources: EmsSources;
  /** The site's newest 10 alarms over the last 7 days, newest first; null when the read failed, absent from
   *  older gateways. */
  alarms?: EmsAlarm[] | null;
  alarms_freshness?: EmsFreshness;
}

export const DASH = "—";
/** Above this the site counts as silent (cloud-EMS's own red line). */
export const HEARTBEAT_LATE_S = 90;
export const CONSOLE = "https://cloud-ems.dev.example.internal/site-console";

export const consoleUrl = (siteId: string) => `${CONSOLE}/${encodeURIComponent(siteId)}/`;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// ---------- health and status ----------

export const HEALTHS: readonly Health[] = ["red", "amber", "unknown", "green"];

const HEALTH_WORDS: Record<Health, { word: string; tone: Tone; meaning: string }> = {
  green: { word: "Green", tone: "ok", meaning: "Heartbeat on time, no active fault." },
  amber: { word: "Amber", tone: "warn", meaning: "A warning, a degraded or offline system, or a late heartbeat." },
  red: { word: "Red", tone: "bad", meaning: "Heartbeat over 90 s old, a critical fault, or every system offline." },
  unknown: { word: "Unknown", tone: "muted", meaning: "Cloud-EMS has no heartbeat to judge by." },
};

export const healthOf = (h: string | null | undefined): Health => (h === "green" || h === "amber" || h === "red" ? h : "unknown");
export const healthWord = (h: string | null | undefined) => HEALTH_WORDS[healthOf(h)];

/** Worst first (red, amber, unknown, green), then by name: the server's order, kept if it ever isn't. */
export function sortSites(sites: readonly EmsSite[]): EmsSite[] {
  const rank = (s: EmsSite) => HEALTHS.indexOf(healthOf(s.health));
  return [...sites].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export const filterSites = (sites: readonly EmsSite[], health: string | null | undefined): EmsSite[] =>
  health && (HEALTHS as readonly string[]).includes(health) ? sites.filter((s) => healthOf(s.health) === health) : [...sites];

const STATUS_WORDS: Record<string, string> = {
  registered: "Registered",
  provisioning: "Provisioning",
  online: "Online",
  degraded: "Degraded",
  offline: "Offline",
};

/** A directory or system status in words: "online" → "Online", "not_reporting" → "Not reporting". */
export function statusWord(s: string | null | undefined): string {
  if (!s) return DASH;
  return STATUS_WORDS[s] ?? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replace(/_/g, " ");
}

const KIND_WORDS: Record<string, string> = { nebula_v1: "P3", posh_bess: "BESS (POSH)", bess_stub: "BESS (stub)" };
export const kindWord = (k: string) => KIND_WORDS[k] ?? k.replace(/_/g, " ");

// ---------- numbers ----------

/** A state of charge: "62 %", or "—" when not reported (never 0). */
export const socText = (v: number | null | undefined) => (isNum(v) ? `${Math.round(v)} %` : DASH);

/** Power: "4.2 kW" under 100, "312 kW", "1,240 kW"; "—" when not reported. */
export function kwText(v: number | null | undefined): string {
  if (!isNum(v)) return DASH;
  const n = Math.abs(v) < 100 ? v.toFixed(1) : Math.round(v).toLocaleString("en-US");
  return `${n} kW`;
}

/** A duration in seconds, two units at most: "12 s", "4 min", "2 h 10 min", "3 d 4 h"; "—" for none. */
export function ageText(s: number | null | undefined): string {
  if (!isNum(s) || s < 0) return DASH;
  if (s < 60) return `${Math.floor(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

/** "fetched 20 s ago" style: an ISO time against `now`; "just now" under 5 s, "" when unknown. */
export function agoText(iso: string | null | undefined, now: number): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const s = (now - t) / 1000;
  return s < 5 ? "just now" : `${ageText(s)} ago`;
}

/** A heartbeat older than cloud-EMS's red line. */
export const heartbeatLate = (s: number | null | undefined) => isNum(s) && s > HEARTBEAT_LATE_S;

const PRE_LIVE = ["registered", "provisioning"];

/** A site's status as live: past cloud-EMS's stale line it reads Offline whatever the directory stores (the
 *  gateway says so in `heartbeat_stale`; for an older gateway the same rule is applied here). */
export function siteStatus(s: Pick<EmsSite, "status" | "directory_status" | "heartbeat_stale" | "heartbeat_age_s">) {
  const stored = s.directory_status ?? s.status;
  const stale = s.heartbeat_stale ?? (!PRE_LIVE.includes(stored) && heartbeatLate(s.heartbeat_age_s));
  if (!stale) return { word: statusWord(s.status), stale: false, title: undefined };
  const title = `No heartbeat for ${ageText(s.heartbeat_age_s)} (over ${HEARTBEAT_LATE_S} s); cloud-EMS's directory still says ${statusWord(stored).toLowerCase()}`;
  return { word: "Offline", stale: true, title };
}

const hourFmt = (t: number, opts: Intl.DateTimeFormatOptions, zone?: string) => {
  try {
    return new Date(t).toLocaleString("en-US", { ...opts, hour12: false, timeZone: zone });
  } catch {
    return new Date(t).toLocaleString("en-US", { ...opts, hour12: false });
  }
};

/** The hour a reading covers: "14:00" today, "Nov 20, 14:00" otherwise (viewer's clock unless `zone`). */
export function hourText(iso: string | null | undefined, now: number, zone?: string): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const day = (x: number) => hourFmt(x, { year: "numeric", month: "numeric", day: "numeric" }, zone);
  const clock = hourFmt(t, { hour: "2-digit", minute: "2-digit" }, zone);
  return day(t) === day(now) ? clock : `${hourFmt(t, { month: "short", day: "numeric" }, zone)}, ${clock}`;
}

/** A moment in full, seconds and zone included: "Nov 24, 2026, 10:42:17 UTC" (viewer's clock unless `zone`). */
export function fullTimeText(iso: string | null | undefined, zone?: string): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  return hourFmt(t, { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" }, zone);
}

/** "since 10:42" today, "since Nov 22, 10:42" before (viewer's clock unless `zone`); "" when not known. */
export function sinceText(iso: string | null | undefined, now: number, zone?: string): string {
  const at = hourText(iso, now, zone);
  return at ? `since ${at}` : "";
}

/** The full raise time and where it came from, for a tooltip: the site's own clock, or the heartbeat it first
 *  showed in (with the window it happened in when cloud-EMS knows the beat before). */
export function raisedTitle(iso: string | null | undefined, source?: string | null, after?: string | null, zone?: string): string {
  const at = fullTimeText(iso, zone);
  if (!at) return "";
  if (source === "heartbeat") {
    const from = fullTimeText(after, zone);
    return `First seen ${at} in a heartbeat${from ? ` (raised after ${from})` : ""}; not the site's own time`;
  }
  if (source === "site") return `Raised ${at}, the site's own time`;
  return `Raised ${at}`;
}

/** How long a cleared alarm lasted: "2 s", "14 min", "3 h 5 min"; "under 1 s" below a second; "" unknown. */
export function durationText(s: number | null | undefined): string {
  if (!isNum(s) || s < 0) return "";
  return s < 1 ? "under 1 s" : ageText(s);
}

/** How much of the hour the means cover: "full hour" or "42 of 60 min". */
export const coverageText = (minutes: number) => (minutes >= 60 ? "full hour" : `${Math.max(0, minutes)} of 60 min`);

// ---------- SOC: two numbers, never one ----------

export interface SocPair {
  thermal: string;
  electrical: string;
}

/** Thermal (P3 TES beds) and electrical (BESS) charge, each on its own: two stores, never averaged together.
 *  A heartbeat-only site (no power reading) reports neither. */
export const socPair = (p: EmsReading | null | undefined): SocPair => ({ thermal: socText(p?.soc_thermal_pct), electrical: socText(p?.soc_electrical_pct) });

// ---------- faults ----------

const SEVERITY_RANK: Record<string, number> = { CRITICAL: 0, WARNING: 1 };
const sevRank = (s: string | null | undefined) => SEVERITY_RANK[(s ?? "").toUpperCase()] ?? 2;

export const severityTone = (s: string | null | undefined): Tone => (sevRank(s) === 0 ? "bad" : sevRank(s) === 1 ? "warn" : "plain");
export const severityWord = (s: string | null | undefined) => (sevRank(s) === 0 ? "Critical" : sevRank(s) === 1 ? "Warning" : s ? statusWord(s) : DASH);

/** The fault codes, worst first, then by how many systems show them. */
export const sortFaults = (faults: readonly EmsFaultCode[]): EmsFaultCode[] =>
  [...faults].sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || b.systems - a.systems || a.code.localeCompare(b.code));

export interface FaultSummary {
  /** "3 codes", "16+ codes", "None". */
  count: string;
  /** The worst code, or null for none. */
  worst: string | null;
  tone: Tone;
  /** When the worst code was raised (null = not known) and where that time came from. */
  raised_at: string | null;
  raised_source: string | null;
}

export function faultSummary(s: Pick<EmsSite, "faults" | "faults_truncated">): FaultSummary {
  const n = s.faults.length;
  if (!n) return { count: "None", worst: null, tone: "muted", raised_at: null, raised_source: null };
  const top = sortFaults(s.faults)[0];
  const count = `${n}${s.faults_truncated ? "+" : ""} ${n === 1 && !s.faults_truncated ? "code" : "codes"}`;
  return { count, worst: top.code, tone: severityTone(top.severity), raised_at: top.raised_at ?? null, raised_source: top.raised_source ?? null };
}

// ---------- alarm history ----------

export const ALARMS_SHOWN = 10;

/** Newest raise first (then id), at most `n`: the gateway's order, kept if it ever isn't. */
export function recentAlarms(alarms: readonly EmsAlarm[], n = ALARMS_SHOWN): EmsAlarm[] {
  const t = (a: EmsAlarm) => Date.parse(a.raised_at) || 0;
  return [...alarms].sort((a, b) => t(b) - t(a) || a.alarm_id.localeCompare(b.alarm_id)).slice(0, n);
}

export interface AlarmState {
  /** "Active", "Cleared after 14 min", "Raised again after 2 s". */
  word: string;
  tone: Tone;
  title: string;
}

/** An alarm's state in words: active in its severity's colour; cleared quiet, with how long it lasted. */
export function alarmState(a: EmsAlarm, zone?: string): AlarmState {
  if (a.active || !a.cleared_at) return { word: "Active", tone: severityTone(a.severity), title: "Still active in cloud-EMS's last known state" };
  const lasted = durationText(a.duration_s);
  const superseded = a.clear_source === "superseded";
  const word = `${superseded ? "Raised again" : "Cleared"}${lasted ? ` after ${lasted}` : ""}`;
  const at = fullTimeText(a.cleared_at, zone);
  const how = superseded
    ? "the site raised the same code on this system again while it was open"
    : a.clear_source === "heartbeat"
      ? "first missing from a heartbeat"
      : a.clear_source === "site"
        ? "the site's own time"
        : "";
  return { word, tone: "muted", title: `Cleared ${at}${how ? `: ${how}` : ""}` };
}

// ---------- SLA ----------

const SLA_WORDS: Record<string, { word: string; tone: Tone }> = {
  met: { word: "Met", tone: "ok" },
  at_risk: { word: "At risk", tone: "warn" },
  breached: { word: "Breached", tone: "bad" },
  no_data: { word: "No data", tone: "muted" },
};

export const slaWord = (s: EmsSlaStanding | null | undefined) => (s ? (SLA_WORDS[s.status] ?? { word: statusWord(s.status), tone: "plain" as Tone }) : { word: DASH, tone: "muted" as Tone });

const UNIT_SUFFIX: Record<string, string> = { pct: " %", minutes: " min", count: "", kwh: " kWh", ms: " ms" };
const suffixOf = (unit: string | null | undefined) => UNIT_SUFFIX[unit ?? ""] ?? (unit ? ` ${unit}` : "");

/** Percentages keep one decimal (99.2), everything else is whole. */
function slaNumber(v: number, unit: string | null | undefined): string {
  const digits = unit === "pct" && !Number.isInteger(v) ? 1 : 0;
  return v.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

/** A number in an SLA unit: 99.2 → "99.2 %", 12 → "12 min". */
export const slaValue = (v: number | null | undefined, unit: string | null | undefined) => (isNum(v) ? `${slaNumber(v, unit)}${suffixOf(unit)}` : DASH);

/** The headline objective against its target: "Availability 99.2 / 99.5 %"; "" without a headline number. */
export function slaFigure(s: EmsSlaStanding | null | undefined): string {
  if (!s || !isNum(s.actual)) return "";
  const pair = isNum(s.target) ? `${slaNumber(s.actual, s.unit)} / ${slaNumber(s.target, s.unit)}` : slaNumber(s.actual, s.unit);
  const fig = `${pair}${suffixOf(s.unit)}`;
  return s.headline ? `${s.headline} ${fig}` : fig;
}

const MINUTES_WORDS: Record<string, string> = {
  live: "Live",
  stale: "Stale",
  not_reporting: "Not reporting",
  unsupported_controller: "Controller can't send them",
};
export const siteMinutesWord = (m: string | null | undefined) => (m ? (MINUTES_WORDS[m] ?? statusWord(m)) : DASH);

// ---------- freshness ----------

export interface SourceProblem {
  source: string;
  text: string;
}

const SOURCE_NAMES: Record<keyof Omit<EmsSources, "fleet_generated_at">, string> = { fleet: "Fleet health", sla: "SLA", power: "Power and SOC", alarms: "Alarm times" };

/** Each source that is stale or failed, in words ("SLA: stale, cloud-ems-api timed out"). An older gateway has no
 *  alarms source: nothing to say about it. */
export function sourceProblems(src: EmsSources | null | undefined): SourceProblem[] {
  if (!src) return [];
  const keys = ["fleet", "sla", "power", "alarms"] as const;
  return keys
    .filter((k) => src[k] && (src[k].stale || src[k].error))
    .map((k) => {
      const f = src[k]!;
      const what = f.stale ? "stale (showing the last good answer)" : "incomplete";
      return { source: SOURCE_NAMES[k], text: f.error ? `${what}: ${f.error}` : what };
    });
}

/** The fleet header's counts in words, worst first, zeros dropped: "1 red · 2 amber · 5 green". */
export function countsText(c: EmsCounts): string {
  const parts = HEALTHS.filter((h) => c[h] > 0).map((h) => `${c[h]} ${h}`);
  return parts.length ? parts.join(" · ") : "No sites";
}

// ---------- the last 24 hours (static small charts) ----------

const HOUR_MS = 3_600_000;

export interface PlotBox {
  w: number;
  h: number;
  lo: number;
  hi: number;
  /** The newest hour's start (ms): the right edge; the left edge is 23 hours before it. */
  end: number;
}

/** A round top for a kW axis: 0–50, 0–250, 0–1,000. */
export function niceCeil(v: number): number {
  if (!(v > 0)) return 1;
  const m = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((k) => k * m).find((x) => x >= v - 1e-9) ?? v;
}

export const lastHour = (rs: readonly EmsReading[]) => rs.reduce((m, r) => Math.max(m, Date.parse(r.hour) || 0), 0);

/** Where each reading sits in the box; null for a missing value. Times outside the 24 h window are dropped. */
export function plotPoints(rs: readonly EmsReading[], pick: (r: EmsReading) => number | null, box: PlotBox): ({ x: number; y: number; t: number } | null)[] {
  const start = box.end - 23 * HOUR_MS;
  const span = box.hi - box.lo || 1;
  return rs
    .map((r) => ({ t: Date.parse(r.hour), v: pick(r) }))
    .filter((p) => Number.isFinite(p.t) && p.t >= start && p.t <= box.end)
    .map((p) => (isNum(p.v) ? { t: p.t, x: ((p.t - start) / (23 * HOUR_MS)) * box.w, y: box.h - ((Math.min(box.hi, Math.max(box.lo, p.v)) - box.lo) / span) * box.h } : null));
}

type Pt = { x: number; y: number; t: number };

/** Runs of consecutive hours with a value; a missing value or a missing hour starts a new run. */
export function runs(pts: readonly (Pt | null)[]): Pt[][] {
  const out: Pt[][] = [];
  let prev: Pt | null = null;
  for (const p of pts) {
    if (p && prev && p.t - prev.t <= HOUR_MS * 1.5) out[out.length - 1].push(p);
    else if (p) out.push([p]);
    prev = p;
  }
  return out;
}

/** An SVG path through each run (never bridged across a gap); a lone hour is a short dash so it still shows. */
export function linePath(pts: readonly (Pt | null)[]): string {
  const xy = (p: Pt) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  return runs(pts)
    .map((r) => (r.length === 1 ? `M${xy(r[0])} h0.1` : r.map((p, i) => `${i ? "L" : "M"}${xy(p)}`).join(" ")))
    .join(" ");
}

/** A cloud-EMS placeholder: a polled system with no kind that isn't reporting (bench stubs). The heartbeat doesn't count them. */
export const isPlaceholder = (s: EmsSystem) => !s.online && !s.kind;

/** Real systems in the API's order (worst first), then the placeholders. */
export function splitSystems(systems: readonly EmsSystem[]) {
  return { real: systems.filter((s) => !isPlaceholder(s)), placeholders: systems.filter(isPlaceholder) };
}

const placeholdersText = (n: number) => `${n} ${n === 1 ? "placeholder" : "placeholders"}`;

/** A site's systems in words: "12 systems · 1 offline · 2 faulted · 15 placeholders"; "" when the site never
 *  sent a heartbeat. */
export function systemsText(c: EmsSystemCounts, placeholders = 0): string {
  if (!isNum(c.total)) return placeholders ? placeholdersText(placeholders) : "";
  const parts = [`${c.total} ${c.total === 1 ? "system" : "systems"}`];
  if (isNum(c.offline) && c.offline > 0) parts.push(`${c.offline} offline`);
  if (isNum(c.faulted) && c.faulted > 0) parts.push(`${c.faulted} faulted`);
  if (isNum(c.degraded) && c.degraded > 0) parts.push(`${c.degraded} degraded`);
  if (placeholders > 0) parts.push(placeholdersText(placeholders));
  return parts.join(" · ");
}
