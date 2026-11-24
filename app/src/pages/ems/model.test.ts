import { describe, expect, it } from "vitest";
import {
  ageText, agoText, alarmState, countsText, coverageText, durationText, faultSummary, filterSites, fullTimeText, healthWord, heartbeatLate, hourText, kwText,
  linePath, niceCeil, plotPoints, raisedTitle, recentAlarms, sinceText, slaFigure, slaValue, slaWord, socPair, socText, siteStatus, sortFaults, sortSites,
  sourceProblems, statusWord, systemsText,
} from "./model";
import { alarm, alarms, fleetSites, olderGateway, reading, siteDetail, siteRow, sources } from "./model.fixture";

const NOW = Date.parse("2026-11-23T15:20:00Z");

describe("state of charge: two stores, never one number", () => {
  it("formats a percentage and shows — for not reported (null is never 0)", () => {
    expect(socText(62.4)).toBe("62 %");
    expect(socText(0)).toBe("0 %");
    expect(socText(null)).toBe("—");
    expect(socText(undefined)).toBe("—");
    expect(socText(Number.NaN)).toBe("—");
  });

  it("keeps thermal and electrical apart and never averages them", () => {
    const pair = socPair(reading(NOW, { soc_thermal_pct: 40, soc_electrical_pct: 80 }));
    expect(pair).toEqual({ thermal: "40 %", electrical: "80 %" });
    expect(Object.values(pair)).not.toContain("60 %");
    expect(socPair(reading(NOW, { soc_thermal_pct: 41.6, soc_electrical_pct: null }))).toEqual({ thermal: "42 %", electrical: "—" });
  });

  it("gives a heartbeat-only site no SOC at all", () => {
    expect(socPair(null)).toEqual({ thermal: "—", electrical: "—" });
  });
});

describe("power, ages and hours", () => {
  it("formats kW by size and — for not reported", () => {
    expect(kwText(4.24)).toBe("4.2 kW");
    expect(kwText(0)).toBe("0.0 kW");
    expect(kwText(312.4)).toBe("312 kW");
    expect(kwText(1240)).toBe("1,240 kW");
    expect(kwText(null)).toBe("—");
  });

  it("says a duration in two units at most", () => {
    expect(ageText(12.7)).toBe("12 s");
    expect(ageText(59.9)).toBe("59 s");
    expect(ageText(240)).toBe("4 min");
    expect(ageText(7_200)).toBe("2 h");
    expect(ageText(7_800)).toBe("2 h 10 min");
    expect(ageText(3 * 86_400 + 4 * 3_600)).toBe("3 d 4 h");
    expect(ageText(null)).toBe("—");
    expect(ageText(-3)).toBe("—");
  });

  it("says when something was fetched, and flags a heartbeat past cloud-EMS's 90 s line", () => {
    expect(agoText(new Date(NOW - 20_000).toISOString(), NOW)).toBe("20 s ago");
    expect(agoText(new Date(NOW - 2_000).toISOString(), NOW)).toBe("just now");
    expect(agoText(null, NOW)).toBe("");
    expect(heartbeatLate(91)).toBe(true);
    expect(heartbeatLate(90)).toBe(false);
    expect(heartbeatLate(null)).toBe(false);
  });

  it("names the hour a mean covers, with the day when it isn't today", () => {
    expect(hourText("2026-11-23T14:00:00Z", NOW, "UTC")).toBe("14:00");
    expect(hourText("2026-11-20T09:00:00Z", NOW, "UTC")).toBe("Nov 20, 09:00");
    expect(hourText("not a time", NOW)).toBe("");
    expect(coverageText(60)).toBe("full hour");
    expect(coverageText(38)).toBe("38 of 60 min");
  });
});

describe("health, faults and SLA in words", () => {
  it("words each health and sorts and filters worst first", () => {
    expect(healthWord("red")).toMatchObject({ word: "Red", tone: "bad" });
    expect(healthWord("bogus")).toMatchObject({ word: "Unknown", tone: "muted" });
    const sites = [siteRow({ name: "B", health: "green" }), siteRow({ name: "A", health: "unknown" }), siteRow({ name: "C", health: "red" }), siteRow({ name: "D", health: "amber" })];
    expect(sortSites(sites).map((s) => s.name)).toEqual(["C", "D", "A", "B"]);
    expect(filterSites(sites, "amber").map((s) => s.name)).toEqual(["D"]);
    expect(filterSites(sites, "")).toHaveLength(4);
    expect(statusWord("not_reporting")).toBe("Not reporting");
    expect(statusWord(null)).toBe("—");
  });

  it("reads a site past cloud-EMS's stale line as offline, from the gateway or by itself", () => {
    const austin = { status: "online", heartbeat_age_s: 126_977 };
    expect(siteStatus(austin)).toMatchObject({ word: "Offline", stale: true });
    expect(siteStatus(austin).title).toBe("No heartbeat for 1 d 11 h (over 90 s); cloud-EMS's directory still says online");
    expect(siteStatus({ ...austin, status: "offline", directory_status: "online", heartbeat_stale: true }).word).toBe("Offline");
    expect(siteStatus({ status: "online", heartbeat_age_s: 90 })).toMatchObject({ word: "Online", stale: false });
    expect(siteStatus({ status: "provisioning", heartbeat_age_s: null }).word).toBe("Provisioning");
    expect(siteStatus({ status: "provisioning", heartbeat_age_s: 1e6 }).stale).toBe(false);
  });

  it("summarises fault codes by the worst one", () => {
    const [red, amber, green] = fleetSites(NOW);
    expect(faultSummary(red)).toEqual({ count: "2 codes", worst: "TES_OVERTEMP", tone: "bad", raised_at: "2026-11-23T14:40:00.000Z", raised_source: "site" });
    expect(faultSummary(amber)).toEqual({ count: "1 code", worst: "BESS_TEMP_HIGH", tone: "warn", raised_at: null, raised_source: null });
    expect(faultSummary(green)).toEqual({ count: "None", worst: null, tone: "muted", raised_at: null, raised_source: null });
    // An older gateway sends no raise times: the summary still works, with none.
    expect(faultSummary(olderGateway({ ...siteDetail(NOW), site: red }).site)).toMatchObject({ worst: "TES_OVERTEMP", raised_at: null, raised_source: null });
    expect(faultSummary({ faults: amber.faults, faults_truncated: true }).count).toBe("1+ codes");
    expect(sortFaults(red.faults).map((f) => f.code)).toEqual(["TES_OVERTEMP", "PCU_COMMS_LOST"]);
  });

  it("shows the SLA headline against its target in its unit", () => {
    const [red, , green] = fleetSites(NOW);
    expect(slaWord(red.sla)).toEqual({ word: "Breached", tone: "bad" });
    expect(slaFigure(red.sla)).toBe("Availability 97.1 / 99.5 %");
    expect(slaFigure({ ...red.sla!, headline: "Downtime", actual: 12, target: 60, unit: "minutes" })).toBe("Downtime 12 / 60 min");
    expect(slaFigure({ ...red.sla!, headline: null, target: null, actual: 1234, unit: "kwh" })).toBe("1,234 kWh");
    expect(slaFigure(green.sla)).toBe("");
    expect(slaWord(null).word).toBe("—");
    expect(slaValue(96.4, "pct")).toBe("96.4 %");
    expect(slaValue(null, "pct")).toBe("—");
  });

  it("says which sources are stale or failed, and the fleet counts", () => {
    expect(sourceProblems(sources(NOW))).toEqual([]);
    const problems = sourceProblems(sources(NOW, { sla: { fetched_at: "", stale: true, error: "cloud-ems-api timed out" } }));
    expect(problems).toEqual([{ source: "SLA", text: "stale (showing the last good answer): cloud-ems-api timed out" }]);
    expect(countsText({ green: 5, amber: 2, red: 1, unknown: 0 })).toBe("1 red · 2 amber · 5 green");
    expect(countsText({ green: 0, amber: 0, red: 0, unknown: 0 })).toBe("No sites");
    expect(systemsText({ total: 4, offline: 1, faulted: 1, degraded: 0 })).toBe("4 systems · 1 offline · 1 faulted");
    expect(systemsText({ total: null, offline: null, faulted: null, degraded: null })).toBe("");
    expect(systemsText({ total: 18, offline: 0, faulted: 0, degraded: 0 }, 15)).toBe("18 systems · 15 placeholders");
  });
});

describe("alarm times", () => {
  it("says since when: the clock today, the day before that, nothing when not known", () => {
    expect(sinceText("2026-11-23T10:42:09Z", NOW, "UTC")).toBe("since 10:42");
    expect(sinceText("2026-11-22T10:42:09Z", NOW, "UTC")).toBe("since Nov 22, 10:42");
    expect(sinceText("2026-11-23T10:42:09Z", NOW, "America/Chicago")).toBe("since 04:42");
    expect(sinceText(null, NOW)).toBe("");
    expect(sinceText(undefined, NOW)).toBe("");
    expect(sinceText("garbage", NOW)).toBe("");
  });

  it("gives the full time on hover and says whether it is the site's own or first seen in a heartbeat", () => {
    expect(fullTimeText("2026-11-23T10:42:09.596Z", "UTC")).toBe("Nov 23, 2026, 10:42:09 UTC");
    expect(fullTimeText(null)).toBe("");
    expect(raisedTitle("2026-11-23T10:42:09Z", "site", null, "UTC")).toBe("Raised Nov 23, 2026, 10:42:09 UTC, the site's own time");
    expect(raisedTitle("2026-11-23T10:42:09Z", "heartbeat", null, "UTC")).toBe("First seen Nov 23, 2026, 10:42:09 UTC in a heartbeat; not the site's own time");
    expect(raisedTitle("2026-11-23T10:42:09Z", "heartbeat", "2026-11-23T10:41:39Z", "UTC")).toBe(
      "First seen Nov 23, 2026, 10:42:09 UTC in a heartbeat (raised after Nov 23, 2026, 10:41:39 UTC); not the site's own time",
    );
    expect(raisedTitle("2026-11-23T10:42:09Z", null, null, "UTC")).toBe("Raised Nov 23, 2026, 10:42:09 UTC");
    expect(raisedTitle(null, "site")).toBe("");
  });

  it("says how long a cleared alarm lasted", () => {
    expect(durationText(2.001)).toBe("2 s");
    expect(durationText(840)).toBe("14 min");
    expect(durationText(11_100)).toBe("3 h 5 min");
    expect(durationText(0.4)).toBe("under 1 s");
    expect(durationText(null)).toBe("");
    expect(durationText(-1)).toBe("");
  });

  it("lists alarms newest first, ten at most", () => {
    const list = alarms(NOW);
    expect(recentAlarms([...list].reverse()).map((a) => a.alarm_id)).toEqual(["alm-a1", "alm-a2", "alm-a3", "alm-a4", "alm-a5"]);
    const many = Array.from({ length: 14 }, (_, i) => alarm({ alarm_id: `alm-${String(i).padStart(2, "0")}`, raised_at: new Date(NOW - i * 60_000).toISOString() }));
    const shown = recentAlarms(many);
    expect(shown).toHaveLength(10);
    expect(shown[0].alarm_id).toBe("alm-00");
    expect(shown[9].alarm_id).toBe("alm-09");
  });

  it("words an alarm's state: active in its severity's colour, cleared quiet with its duration and how", () => {
    const [active, blip, superseded, beat, beatActive] = alarms(NOW);
    expect(alarmState(active)).toMatchObject({ word: "Active", tone: "bad" });
    expect(alarmState(beatActive)).toMatchObject({ word: "Active", tone: "warn" });
    expect(alarmState(blip, "UTC")).toEqual({ word: "Cleared after 2 s", tone: "muted", title: "Cleared Nov 23, 2026, 13:20:02 UTC: the site's own time" });
    expect(alarmState(superseded).word).toBe("Raised again after 14 min");
    expect(alarmState(superseded).title).toMatch(/raised the same code on this system again/);
    expect(alarmState(beat)).toMatchObject({ word: "Cleared after 3 h 5 min", tone: "muted" });
    expect(alarmState(beat).title).toMatch(/first missing from a heartbeat$/);
    expect(alarmState(alarm({ active: false, cleared_at: "2026-11-23T10:00:00Z", duration_s: null, clear_source: null }), "UTC")).toEqual({ word: "Cleared", tone: "muted", title: "Cleared Nov 23, 2026, 10:00:00 UTC" });
  });

  it("names a stale or failed alarm source, and has nothing to say about a gateway without one", () => {
    const failed = sources(NOW, { alarms: { fetched_at: "", stale: false, error: "alarms_list timed out" } });
    expect(sourceProblems(failed)).toEqual([{ source: "Alarm times", text: "incomplete: alarms_list timed out" }]);
    expect(sourceProblems(olderGateway(siteDetail(NOW)).sources)).toEqual([]);
  });
});

describe("the 24 h plot", () => {
  const H = 3_600_000;
  const end = Date.parse("2026-11-23T14:00:00Z");
  const box = { w: 230, h: 100, lo: 0, hi: 100, end };

  it("places hours by time, breaks the line at a gap or a missing value, and marks a lone hour", () => {
    const rs = [end - 23 * H, end - 22 * H, end - 20 * H, end - 19 * H, end - 18 * H, end].map((t, i) => reading(t, { soc_thermal_pct: i === 4 ? null : 50 }));
    const pts = plotPoints(rs, (r) => r.soc_thermal_pct, box);
    expect(pts[0]).toMatchObject({ x: 0, y: 50 });
    expect(pts[4]).toBeNull();
    expect(pts[5]).toMatchObject({ x: 230 });
    expect(linePath(pts)).toBe("M0.0,50.0 L10.0,50.0 M30.0,50.0 L40.0,50.0 M230.0,50.0 h0.1");
  });

  it("clamps to the box and drops hours outside the window", () => {
    const rs = [reading(end - 30 * H, { delivered_kw: 10 }), reading(end, { delivered_kw: 500 })];
    expect(plotPoints(rs, (r) => r.delivered_kw, { ...box, hi: 250 })).toEqual([{ t: end, x: 230, y: 0 }]);
    expect(niceCeil(420)).toBe(500);
    expect(niceCeil(212)).toBe(250);
    expect(niceCeil(0)).toBe(1);
  });
});
