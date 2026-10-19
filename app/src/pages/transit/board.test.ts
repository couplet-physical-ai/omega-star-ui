import { describe, expect, it } from "vitest";
import { etaBadge, isLate, stageCounts, stageFrom } from "./board";
import { trackingRow } from "./testRows";

const late = (s: number | null, status = "in_transit") => trackingRow({ shipment: { status }, eta: { ...trackingRow().eta, late_by_s: s } });

describe("the Transit strip", () => {
  it("counts shipments by stage", () => {
    expect(stageCounts([late(0), late(0, "planned"), late(0, "arrived"), late(0, "arrived")])).toEqual({ planned: 1, in_transit: 1, arrived: 2, cancelled: 0 });
  });

  it("opens where the trucks are, unless a link says otherwise", () => {
    const c = { planned: 1, in_transit: 2, arrived: 3, cancelled: 0 };
    expect(stageFrom({}, c)).toBe("in_transit");
    expect(stageFrom({}, { ...c, in_transit: 0 })).toBe("planned");
    expect(stageFrom({}, { ...c, in_transit: 0, planned: 0 })).toBe("arrived");
    expect(stageFrom({}, { planned: 0, in_transit: 0, arrived: 0, cancelled: 0 })).toBeNull();
    // the Deployment dashboard's link, then the older status= links (live = the default, all = every stage)
    expect(stageFrom({ stage: "arrived" }, c)).toBe("arrived");
    expect(stageFrom({ stage: "" }, c)).toBeNull();
    expect(stageFrom({ status: "planned" }, c)).toBe("planned");
    expect(stageFrom({ status: "live" }, c)).toBe("in_transit");
    expect(stageFrom({ status: "all" }, c)).toBeNull();
  });
});

describe("a shipment's ETA badge", () => {
  it("says late, early or on time against the plan, in hours and minutes", () => {
    expect(etaBadge(late(7200))).toEqual({ badge: "Late 2 h", tone: "bad" });
    expect(etaBadge(late(1800))).toEqual({ badge: "Late 30 min", tone: "warn" });
    expect(etaBadge(late(20))).toEqual({ badge: "On time", tone: "good" });
    expect(etaBadge(late(-900)).badge).toBe("Early 15 min");
    expect(etaBadge(late(null)).badge).toBeNull();
    expect(etaBadge(late(600, "cancelled")).badge).toBe("Cancelled");
  });

  it("calls a trip late only while it is still coming", () => {
    expect(isLate(late(1800))).toBe(true);
    expect(isLate(late(1800, "arrived"))).toBe(false);
    expect(isLate(late(30))).toBe(false);
  });
});
