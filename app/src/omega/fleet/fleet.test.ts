import { describe, expect, it } from "vitest";
import { fleetCounts, fleetFacts, fleetIndex, healthySites, isActiveFault, isNotOnlineYet, isSeriousFault, isToCommission, siteStep, unitsBySite, type FleetRows } from "./fleet";

const NOW = Date.parse("2026-10-16T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const ONLINE = [{ code: "EMS-ONLINE", status: "pass" }];

// u1 online (commissioned 3 times), u2 commissioned but the EMS doesn't read it, u3 installed only,
// u4 commissioning open, u5 commissioned long ago, uninstalled since.
const rows: FleetRows = {
  installs: [
    { serial_id: "u1", site_id: "s1", valid_to: null },
    { serial_id: "u2", site_id: "s1", valid_to: null },
    { serial_id: "u3", site_id: "s2", valid_to: null },
    { serial_id: "u4", site_id: "s2", valid_to: null },
    { serial_id: "u5", site_id: "s1", valid_to: daysAgo(1) },
  ],
  commissionings: [
    { id: "c1", serial_id: "u1", site_id: "s1", ems_link_id: "l1", status: "complete", completed_at: daysAgo(40), checklist: ONLINE },
    { id: "c2", serial_id: "u1", site_id: "s1", ems_link_id: "l1", status: "complete", completed_at: daysAgo(5), checklist: ONLINE },
    { id: "c3", serial_id: "u1", site_id: "s1", ems_link_id: "l1", status: "complete", completed_at: daysAgo(2), checklist: ONLINE },
    { id: "c4", serial_id: "u2", site_id: "s1", ems_link_id: null, status: "complete", completed_at: daysAgo(3), checklist: [] },
    { id: "c5", serial_id: "u4", site_id: "s2", ems_link_id: null, status: "open" },
    { id: "c6", serial_id: "u5", site_id: "s1", ems_link_id: null, status: "complete", completed_at: daysAgo(90) },
  ],
  emsLinks: [{ id: "l1", serial_id: "u1", active: true, ems_site_id: "site-1" }],
};

describe("one definition of where a unit is", () => {
  it("derives each unit's facts as the serial page does", () => {
    const f = Object.fromEntries(fleetFacts(rows).map((x) => [x.serialId, [x.state, x.installed, x.commissioned, x.online, x.siteId]]));
    expect(f).toEqual({
      u1: ["operating", true, true, true, "s1"],
      u2: ["installed", true, true, false, "s1"],
      u3: ["installed", true, false, false, "s2"],
      u4: ["commissioning", true, false, false, "s2"],
      u5: [null, false, true, false, "s1"],
    });
    expect(fleetIndex(rows).of("u1").emsSiteId).toBe("site-1");
    // The serial's own status passes through when nothing says otherwise.
    expect(fleetIndex(rows).of("u3", "installed").state).toBe("installed");
  });

  it("counts units, not commissioning records", () => {
    expect(fleetCounts(rows, NOW)).toEqual({
      installed: 4,
      installedSites: 2,
      online: 1,
      onlineSites: 1,
      commissioned: 2,
      checklistRuns: 3,
      commissioning: 1,
      notCommissioned: 1,
      notOnline: 1,
      // Every installed unit is on exactly one step: 1 to commission + 2 not online yet + 1 online = 4.
      toCommission: 1,
      notOnlineYet: 2,
    });
    expect(fleetCounts(rows, NOW, { days: 60 }).commissioned).toBe(2);
    expect(fleetCounts(rows, NOW, { days: 120 }).commissioned).toBe(3);
  });

  it("puts every installed unit on one step to online, per unit and per site", () => {
    const steps = Object.fromEntries(fleetFacts(rows).map((f) => [f.serialId, siteStep(f)]));
    expect(steps).toEqual({ u1: "online", u2: "commission", u3: "install", u4: "commission", u5: null });
    const f = fleetFacts(rows);
    expect(f.filter(isToCommission).map((x) => x.serialId)).toEqual(["u3"]);
    expect(f.filter(isNotOnlineYet).map((x) => x.serialId)).toEqual(["u2", "u4"]);
    const by = unitsBySite(f);
    expect([by.get("s1")?.toCommission, by.get("s1")?.notOnlineYet, by.get("s2")?.toCommission, by.get("s2")?.notOnlineYet]).toEqual([0, 1, 1, 1]);
  });

  it("takes the server's word for units it marks operating", () => {
    const c = fleetCounts(rows, NOW, { operating: new Set(["u3"]) });
    expect([c.online, c.notCommissioned]).toEqual([2, 0]);
  });

  it("calls a site healthy when it is operating with no open serious fault", () => {
    const sites = [{ id: "s1", status: "operating" }, { id: "s2", status: "operating" }, { id: "s3", status: "planned" }];
    const faults = [
      { site_id: "s1", severity: "major", status: "acknowledged" },
      { site_id: "s2", severity: "critical", status: "closed" },
      { site_id: "s2", severity: "minor", status: "open" },
      { site_id: "s3", severity: "critical", status: "open" },
    ];
    expect(healthySites(sites, faults)).toEqual({ healthy: 1, operating: 2 });
    expect([isActiveFault({ status: "acknowledged" }), isActiveFault({ status: "closed" })]).toEqual([true, false]);
    expect([isSeriousFault({ severity: "major" }), isSeriousFault({ severity: "minor" })]).toEqual([true, false]);
  });
});
