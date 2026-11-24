// EMS gateway answers for tests and screenshots: a red site with two fault codes and a P3 thermal store only, an
// amber site with both stores, and a green heartbeat-only site (no power, no SOC). Times are relative to `now`.
// The red site's detail carries five alarms (active and cleared, from the site's own events and from heartbeats);
// `olderGateway` strips everything a gateway without alarm events doesn't send.

import type { EmsAlarm, EmsFleet, EmsReading, EmsSite, EmsSiteDetail, EmsSources, EmsSystem } from "./model";

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (t: number) => new Date(t).toISOString();
const hourStart = (t: number) => Math.floor(t / HOUR) * HOUR;

export function sources(now: number, patch: Partial<EmsSources> = {}): EmsSources {
  const fresh = { fetched_at: iso(now - 20_000), stale: false, error: null };
  return { fleet: fresh, fleet_generated_at: iso(now - 25_000), sla: fresh, power: fresh, alarms: fresh, ...patch };
}

export function reading(t: number, patch: Partial<EmsReading> = {}): EmsReading {
  return { hour: iso(t), minutes: 60, delivered_kw: 300, available_kw: 420, load_kw: 280, setpoint_kw: 320, soc_thermal_pct: 60, soc_electrical_pct: 85, ...patch };
}

export function siteRow(patch: Partial<EmsSite> = {}): EmsSite {
  return {
    site_id: "site-0057aa01",
    name: "Alpine",
    location: "Alpine, TX",
    latitude: 30.3583,
    longitude: -103.6612,
    timezone: "America/Chicago",
    status: "online",
    directory_status: "online",
    heartbeat_stale: false,
    health: "green",
    reasons: [],
    heartbeat_age_s: 12,
    controller_version: "1.14.2",
    systems: { total: 4, offline: 0, faulted: 0, degraded: 0 },
    worst_severity: null,
    faults: [],
    faults_truncated: false,
    sla: { status: "met", headline: "Availability", actual: 99.8, target: 99.5, unit: "pct", objectives_met: 3, objectives_total: 3, open_incidents: 0, measured_pct: 96.4, site_minutes: "live" },
    power: null,
    power_source: { rated_kw: 500, contracted_kw: 400, source: "site" },
    ...patch,
  };
}

export function fleetSites(now: number): EmsSite[] {
  const last = hourStart(now) - HOUR;
  return [
    siteRow({
      site_id: "site-3ad8f5d8",
      name: "Crane Tank",
      location: "Crane, TX",
      status: "offline",
      directory_status: "degraded",
      heartbeat_stale: true,
      health: "red",
      reasons: ["Heartbeat 412 s old", "CRITICAL fault TES_OVERTEMP on 1 of 4 P3s"],
      heartbeat_age_s: 412,
      systems: { total: 4, offline: 1, faulted: 1, degraded: 0 },
      worst_severity: "CRITICAL",
      faults: [
        { kind: "nebula_v1", code: "PCU_COMMS_LOST", severity: "WARNING", systems: 2, of: 4, system_ids: ["ct-neb-002", "ct-neb-003"], raised_at: iso(now - 2 * DAY), raised_source: "heartbeat" },
        { kind: "nebula_v1", code: "TES_OVERTEMP", severity: "CRITICAL", systems: 1, of: 4, system_ids: ["ct-neb-001"], raised_at: iso(now - 40 * MIN), raised_source: "site" },
      ],
      sla: { status: "breached", headline: "Availability", actual: 97.1, target: 99.5, unit: "pct", objectives_met: 1, objectives_total: 3, open_incidents: 2, measured_pct: 91.2, site_minutes: "stale" },
      power: reading(last - HOUR, { delivered_kw: 0, soc_thermal_pct: 41.6, soc_electrical_pct: null, minutes: 38 }),
      power_source: { rated_kw: 400, contracted_kw: 350, source: "site" },
    }),
    siteRow({
      site_id: "site-0057aa01",
      health: "amber",
      reasons: ["WARNING BESS_TEMP_HIGH on 1 of 1 BESS"],
      worst_severity: "WARNING",
      faults: [{ kind: "posh_bess", code: "BESS_TEMP_HIGH", severity: "WARNING", systems: 1, of: 1, system_ids: ["al-bess-01"], raised_at: null, raised_source: null }],
      sla: { status: "at_risk", headline: "Availability", actual: 99.2, target: 99.5, unit: "pct", objectives_met: 2, objectives_total: 3, open_incidents: 1, measured_pct: 96.4, site_minutes: "live" },
      power: reading(last, { delivered_kw: 312.4, soc_thermal_pct: 62.3, soc_electrical_pct: 88.9 }),
    }),
    siteRow({
      site_id: "site-me01c0de",
      name: "Middle East 01",
      location: "Riyadh",
      timezone: "Asia/Riyadh",
      heartbeat_age_s: 8,
      sla: { status: "no_data", headline: null, actual: null, target: null, unit: null, objectives_met: 0, objectives_total: 3, open_incidents: 0, measured_pct: null, site_minutes: "not_reporting" },
      power: null,
      power_source: { rated_kw: null, contracted_kw: null, source: null },
    }),
  ];
}

export function fleet(now: number, patch: Partial<EmsFleet> = {}): EmsFleet {
  return {
    counts: { green: 1, amber: 1, red: 1, unknown: 0 },
    sla_period: { key: "2026-11", label: "November 2026", from: "2026-11-01", to: "2026-11-30" },
    sites: fleetSites(now),
    sources: sources(now, { sla: { fetched_at: iso(now - 300_000), stale: true, error: "cloud-ems-api timed out" } }),
    ...patch,
  };
}

const system = (patch: Partial<EmsSystem>): EmsSystem => ({
  system_id: "ct-neb-004",
  name: "P3 #4",
  kind: "nebula_v1",
  status: "running",
  online: true,
  fault_active: false,
  fault_code: null,
  severity: null,
  message: null,
  age_s: 4,
  ...patch,
});

/** The red site: 24 hours with a two-hour gap, its four P3s (one offline, one at a critical fault) and two bench
 *  placeholders (no kind, not reporting). */
export function siteDetail(now: number): EmsSiteDetail {
  const site = fleetSites(now)[0];
  const end = Date.parse(site.power!.hour);
  const recent = Array.from({ length: 24 }, (_, i) => end - (23 - i) * HOUR)
    .filter((_, i) => i !== 15 && i !== 16)
    .map((t, i) => reading(t, { delivered_kw: 120 + 10 * (i % 6), soc_thermal_pct: 30 + i, soc_electrical_pct: null }));
  return {
    site,
    sla_period: fleet(now).sla_period,
    systems: [
      system({ system_id: "ct-neb-001", name: "P3 #1", fault_active: true, fault_code: "TES_OVERTEMP", severity: "CRITICAL", message: "TES bed 3 above 780 °C", age_s: 6, fault_raised_at: iso(now - 40 * MIN) }),
      system({ system_id: "ct-neb-002", name: "P3 #2", online: false, status: "offline", age_s: 4_100 }),
      system({ system_id: "ct-neb-003", name: "P3 #3", fault_active: true, fault_code: "PCU_COMMS_LOST", severity: "WARNING", message: "PCU link down", age_s: 9, fault_raised_at: iso(now - 2 * DAY) }),
      system({}),
      system({ system_id: "bench-p3-static-001", name: "bench-p3-static-001", kind: "", status: "standby", online: false, age_s: null }),
      system({ system_id: "bench-p3-static-002", name: "bench-p3-static-002", kind: "", status: "standby", online: false, age_s: null }),
    ],
    systems_freshness: { fetched_at: iso(now - 20_000), stale: false, error: null },
    recent,
    sources: sources(now),
    alarms: alarms(now),
    alarms_freshness: { fetched_at: iso(now - 20_000), stale: false, error: null },
  };
}

export function alarm(patch: Partial<EmsAlarm> = {}): EmsAlarm {
  return {
    alarm_id: "alm-0000000000000000000a",
    site_id: "site-3ad8f5d8",
    site_name: "Crane Tank",
    system_id: "ct-neb-001",
    system_kind: "nebula_v1",
    code: "TES_OVERTEMP",
    severity: "CRITICAL",
    raised_at: "2026-11-24T15:58:58.596Z",
    raised_after: null,
    cleared_at: null,
    cleared_after: null,
    active: true,
    duration_s: null,
    source: "site",
    clear_source: null,
    event_id: "evt-0000000a-e",
    clear_event_id: null,
    ...patch,
  };
}

/** The red site's last 7 days, newest first: TES_OVERTEMP still active (site event), a 2 s FAULT_1001 blip, an
 *  earlier TES_OVERTEMP the site raised again, a heartbeat-seen PCU outage that cleared after 3 h 5 min, and the
 *  PCU code still active on P3 #3 since a heartbeat two days ago (kind unknown). */
export function alarms(now: number): EmsAlarm[] {
  const cleared = (raised: number, s: number) => ({ active: false, cleared_at: iso(raised + s * 1000), duration_s: s });
  return [
    alarm({ alarm_id: "alm-a1", raised_at: iso(now - 40 * MIN), event_id: "evt-a1-e" }),
    alarm({ alarm_id: "alm-a2", system_id: "ct-neb-004", code: "FAULT_1001", severity: "WARNING", raised_at: iso(now - 2 * HOUR), ...cleared(now - 2 * HOUR, 2.001), clear_source: "site" }),
    alarm({ alarm_id: "alm-a3", raised_at: iso(now - 3 * HOUR), ...cleared(now - 3 * HOUR, 840), clear_source: "superseded" }),
    alarm({
      alarm_id: "alm-a4",
      system_id: "ct-neb-002",
      code: "PCU_COMMS_LOST",
      severity: "WARNING",
      raised_at: iso(now - 26 * HOUR),
      raised_after: iso(now - 26 * HOUR - 30_000),
      source: "heartbeat",
      event_id: null,
      ...cleared(now - 26 * HOUR, 11_100),
      clear_source: "heartbeat",
    }),
    alarm({ alarm_id: "alm-a5", system_id: "ct-neb-003", system_kind: null, code: "PCU_COMMS_LOST", severity: "WARNING", raised_at: iso(now - 2 * DAY), source: "heartbeat", event_id: null }),
  ];
}

/** What a gateway without alarm events answers: no raise times, no alarm list, no alarms source. */
export function olderGateway<T extends EmsSiteDetail | EmsFleet>(d: T): T {
  const strip = (s: EmsSite): EmsSite => ({ ...s, faults: s.faults.map(({ raised_at: _a, raised_source: _s, ...f }) => f) });
  const { alarms: _src, ...sources } = d.sources;
  if ("sites" in d) return { ...d, sources, sites: d.sites.map(strip) };
  const { alarms: _l, alarms_freshness: _f, ...rest } = d;
  return { ...rest, sources, site: strip(d.site), systems: d.systems?.map(({ fault_raised_at: _r, ...s }) => s) ?? null } as T;
}
