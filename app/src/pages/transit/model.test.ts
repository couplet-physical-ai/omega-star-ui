import { describe, expect, it } from "vitest";
import {
  boardRows, boardSummary, duration, etaRelative, fitView, fixAge, isTracking, km, lateness, mapPoints, methodInfo, percent, relative,
  scenarioOptions, statusFilterOf,
} from "./model";
import { NOW, TRAIL, trackingRow } from "./testRows";

describe("transit formatting", () => {
  it("says durations, distances and progress plainly", () => {
    expect(duration(30)).toBe("under 1 min");
    expect(duration(-600)).toBe("10 min");
    expect(duration(7500)).toBe("2 h 5 min");
    expect(duration(7200)).toBe("2 h");
    expect(duration(50 * 3600)).toBe("2 d 2 h");
    expect(km(null)).toBe("—");
    expect(km(3.14159)).toBe("3.1 km");
    expect(km(1234.4)).toBe("1,234 km");
    expect(percent(0.457)).toBe(46);
    expect(percent(1.3)).toBe(100);
    expect(percent(-0.2)).toBe(0);
    expect(percent(null)).toBeNull();
  });

  it("puts late and early against the plan, with a tone", () => {
    expect(lateness(null)).toBeNull();
    expect(lateness(30)).toEqual({ text: "on plan", tone: "ok" });
    expect(lateness(-900)).toEqual({ text: "15 min early", tone: "ok" });
    expect(lateness(1800)).toEqual({ text: "30 min late", tone: "warn" });
    expect(lateness(5400)).toEqual({ text: "1 h 30 min late", tone: "bad" });
  });

  it("is honest about the ETA method: only GPS methods count as GPS, the plan says so", () => {
    expect(methodInfo("gps_pace")).toMatchObject({ gps: true, tone: "ok" });
    expect(methodInfo("gps_speed").gps).toBe(true);
    expect(methodInfo("planned")).toMatchObject({ label: "Plan · no GPS", gps: false, tone: "warn" });
    expect(methodInfo("unknown")).toMatchObject({ label: "No ETA", gps: false });
    expect(methodInfo("teleport")).toMatchObject({ label: "teleport", gps: false });
  });

  it("gives relative times against now, and a sim trip's against its last fix", () => {
    expect(relative("2026-11-22T12:30:00Z", NOW)).toBe("in 2 h 30 min");
    expect(relative("2026-11-22T09:40:00Z", NOW)).toBe("20 min ago");
    expect(relative("2026-11-22T10:00:20Z", NOW)).toBe("now");
    expect(relative(null, NOW)).toBeNull();
    const real = trackingRow();
    expect(etaRelative(real, NOW)).toBe("in 2 h 30 min");
    expect(fixAge(real, NOW)).toBe("10 min ago");
    const sim = trackingRow({ shipment: { attrs: { simulated: true } } });
    expect(etaRelative(sim, Date.parse("2030-01-01T00:00:00Z"))).toBe("2 h 40 min after the last fix");
    expect(fixAge(sim, NOW)).toBe("sim time");
    expect(etaRelative(trackingRow({ eta: { ...real.eta, eta: null, method: "unknown" } }), NOW)).toBeNull();
  });
});

describe("the fleet board", () => {
  it("lists each shipment once: on the road first, soonest ETA first, then planned", () => {
    const late = trackingRow({ eta: { ...trackingRow().eta, eta: "2026-11-22T15:00:00Z" } });
    const soon = trackingRow({ eta: { ...trackingRow().eta, eta: "2026-11-22T11:00:00Z" } });
    const noEta = trackingRow({ eta: { ...trackingRow().eta, eta: null, method: "unknown" } });
    const planned = trackingRow({ shipment: { status: "planned", departed_at: null }, last_fix: null, eta: { ...trackingRow().eta, method: "planned" } });
    const rows = boardRows([[planned, late], [noEta, soon, late], [{ junk: true } as never]]);
    expect(rows.map((r) => r.shipment.reference)).toEqual([soon, late, noEta, planned].map((r) => r.shipment.reference));
  });

  it("counts what is on the road, late, without a GPS ETA, and simulated", () => {
    const rows = [
      trackingRow(),
      trackingRow({ eta: { ...trackingRow().eta, method: "planned", late_by_s: 0 } }),
      trackingRow({ shipment: { status: "planned", attrs: { simulated: true } } }),
      trackingRow({ shipment: { status: "arrived" } }),
    ];
    expect(boardSummary(rows)).toEqual({ onRoad: 2, planned: 1, late: 2, noGps: 1, simulated: 1 });
  });

  it("defaults the status filter to live (in_transit + planned) and keeps scenario options", () => {
    expect(statusFilterOf(undefined).statuses).toEqual(["in_transit", "planned"]);
    expect(statusFilterOf("all").statuses).toBeNull();
    expect(statusFilterOf("nonsense").id).toBe("live");
    const rows = [trackingRow({ shipment: { scenario: "X04R1-B" } }), trackingRow({ shipment: { scenario: "X04R1-A" } }), trackingRow()];
    expect(scenarioOptions(rows, ["X04R1-A", "OLD"], "PICKED")).toEqual(["OLD", "PICKED", "X04R1-A", "X04R1-B"]);
  });

  it("only accepts tracking-shaped answers", () => {
    expect(isTracking(trackingRow())).toBe(true);
    expect(isTracking({ items: [] })).toBe(false);
    expect(isTracking(null)).toBe(false);
  });
});

describe("the trail map", () => {
  it("fits origin, trail, last fix and destination (with its geofence) inside the frame, north up", () => {
    const t = trackingRow({ trail: TRAIL });
    const m = mapPoints(t);
    expect(m.trail).toHaveLength(3);
    expect(m.origin).toEqual({ lat: 30.3, lon: -101.2 });
    const v = fitView([m.origin!, ...m.trail, m.dest!], 640, 360, 28, { at: m.dest!, km: 0.5 })!;
    for (const p of [m.origin!, ...m.trail, m.dest!]) {
      expect(v.x(p.lon)).toBeGreaterThanOrEqual(27.9);
      expect(v.x(p.lon)).toBeLessThanOrEqual(612.1);
      expect(v.y(p.lat)).toBeGreaterThanOrEqual(0);
      expect(v.y(p.lat)).toBeLessThanOrEqual(360);
    }
    expect(v.x(m.dest!.lon)).toBeGreaterThan(v.x(m.origin!.lon));
    expect(v.y(30.4)).toBeLessThan(v.y(30.2));
    expect(v.pxPerKm).toBeGreaterThan(0);
  });

  it("draws nothing without coordinates, and one point without dividing by zero", () => {
    const bare = trackingRow({ last_fix: null, destination: null, shipment: { origin_lat: null, origin_lon: null } });
    const m = mapPoints(bare);
    expect([m.origin, m.last, m.dest, ...m.trail]).toEqual([null, null, null]);
    expect(fitView([], 640, 360)).toBeNull();
    const one = fitView([{ lat: 10, lon: 10 }], 640, 360)!;
    expect(Number.isFinite(one.x(10)) && Number.isFinite(one.y(10))).toBe(true);
  });
});
