// The journey's truck card in words, on Transit's helpers: arrival, distance, last seen, and no
// simulator speed passed off as a truck's.
import { describe, expect, it } from "vitest";
import { trackingRow } from "../../transit/testRows";
import { arrivalWords, distanceWords, seenWords } from "./Trip";

const NOW = Date.parse("2026-11-22T10:05:00Z");

describe("the journey's trip card", () => {
  it("arrival in words, with the time beside it; arrived says how long the trip took", () => {
    expect(arrivalWords(trackingRow(), NOW)).toMatch(/^Arrives in about 2 h 25 min \(Nov 22, \d\d:\d\d\)$/);
    const done = trackingRow({ shipment: { status: "arrived", arrived_at: "2026-11-22T12:31:00Z" } });
    expect(arrivalWords(done, NOW)).toMatch(/^Arrived Nov 22, \d\d:\d\d · the trip took 4 h 26 min$/);
    expect(arrivalWords(trackingRow({ eta: { ...trackingRow().eta, eta: null } }), NOW)).toBe("No arrival estimate yet");
  });

  it("a simulated trip is timed against its last fix, never this clock", () => {
    const sim = trackingRow({ shipment: { attrs: { simulated: true } } });
    expect(arrivalWords(sim, Date.parse("2030-01-01T00:00:00Z"))).toBe("Arrives Nov 22, " + arrivalWords(sim, 0).split(", ")[1]);
    expect(arrivalWords(sim, 0)).toMatch(/\(2 h 40 min after the last fix\)$/);
  });

  it("distance to the named site, and inside its fence on arrival", () => {
    expect(distanceWords(trackingRow())).toBe("37 km to go of 67 km to Crane Tank");
    expect(distanceWords(trackingRow({ eta: { ...trackingRow().eta, at_destination: true } }))).toBe("Inside Crane Tank's fence");
  });

  it("last seen with a truck's speed and pace; a sped-up simulator clock is named, not shown as km/h", () => {
    expect(seenWords(trackingRow(), NOW)).toMatch(/^Last seen Nov 22, \d\d:\d\d \(15 min ago\) at 79 km\/h · averaging 19 km\/h$/);
    const fast = trackingRow({ last_fix: { lat: 30.29, lon: -100.88, speed_mps: 120, heading_deg: 90, occurred_at: "2026-11-22T09:50:00Z" } });
    expect(seenWords({ ...fast, eta: { ...fast.eta, pace_kmh: 900 } }, NOW)).toMatch(/\(the simulator runs its clock fast\)$/);
    expect(seenWords(trackingRow({ last_fix: null }), NOW)).toBe("No GPS fix yet");
  });
});
