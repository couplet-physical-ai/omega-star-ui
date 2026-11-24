import { describe, expect, it } from "vitest";
import {
  ageText, agoText, countsText, coverageText, faultSummary, filterSites, healthWord, heartbeatLate, hourText, kwText, linePath, niceCeil, plotPoints,
  slaFigure, slaValue, slaWord, socPair, socText, siteStatus, sortFaults, sortSites, sourceProblems, statusWord, systemsText,
} from "./model";
import { fleetSites, reading, siteRow, sources } from "./model.fixture";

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
    expect(faultSummary(red)).toEqual({ count: "2 codes", worst: "TES_OVERTEMP", tone: "bad" });
    expect(faultSummary(amber)).toEqual({ count: "1 code", worst: "BESS_TEMP_HIGH", tone: "warn" });
    expect(faultSummary(green)).toEqual({ count: "None", worst: null, tone: "muted" });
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
