import { describe, expect, it } from "vitest";
import { siteName, siteScenario, siteIsSim } from "../deploy/siteName";
import type { ConnectionRow, SiteBom } from "./data";
import { cableName, classMix, classOf, defaultSite, designedRows, factsLine, feederLine, lede, materials, metres, parseRun, progressOf, stepLine, unitTiles } from "./design";
import { fls, parts } from "./__tests__/designedFixture";

const rows = () => designedRows(fls, parts);

describe("designed runs (cable_run functional locations)", () => {
  it("reads a run's ends, length, spec and source from its name", () => {
    expect(parseRun(fls.find((f) => f.id === "r1")!)).toEqual({
      flId: "r1",
      code: "run:unit:bx0:by0:r0:c5:Hive-0:power",
      from: "unit:bx0:by0:r0:c5:tap",
      to: "unit:bx0:by0:r0:c5:Hive-0",
      lengthM: 8,
      spec: "hive-power",
      sourceStatus: "illustrative",
      simulated: true,
    });
    expect(parseRun({ id: "x", code: "x", name: "Something else" })).toBeNull();
  });

  it("joins the ends to the site's places, counting hives from 1 like the positions", () => {
    const r = rows();
    expect(r.map((x) => x.id)).toEqual(["fl:r1", "fl:r2", "fl:r3", "fl:r4"]);
    const hive = r[0];
    expect([hive.from.label, hive.from.port, hive.to.label, hive.to.code]).toEqual(["Spot 5", "trench tap", "Spot 5 · Hive 1", "B00-R0-C5/HIVE-1"]);
    expect(hive.group?.label).toBe("Spot 5");
    expect([hive.status, hive.cls, hive.spec]).toEqual(["planned", "lv_power", "spec:hive-power"]);
    expect(r[1].cls).toBe("control");
    // the feeder belongs to its unit; the trunk is a site cable, its far end a place with no record
    expect([r[2].group?.label, r[2].to.label, r[2].to.port]).toEqual(["Spot 0", "Block 0", "combiner"]);
    expect([r[3].group, r[3].from.label, r[3].to.label, r[3].to.kind]).toEqual([null, "Block 0", "Substation", "substation"]);
    expect(r[3].cls).toBe("mv_power");
  });

  it("skips runs a cable operation record already covers", () => {
    expect(designedRows(fls, parts, [{ code: "run:block:bx0:by0:trunk" }]).map((x) => x.id)).not.toContain("fl:r4");
  });

  it("maps producer class words", () => {
    expect(["mv", "lv", "control", "fiber", "earth"].map((w) => classOf(w))).toEqual(["mv_power", "lv_power", "control", "fibre", "ground"]);
    expect(classOf(undefined, "hive-control")).toBe("control");
    expect(classOf(undefined, "block-trunk")).toBe("mv_power");
  });
});

describe("progress and words", () => {
  const status = (r: ConnectionRow[], s: string[]) => r.map((x, i) => ({ ...x, status: s[i] ?? x.status }));

  it("counts the lifecycle cumulatively and says it once", () => {
    const r = status(rows(), ["tested", "terminated", "pulled", "planned"]);
    expect(progressOf(r)).toMatchObject({ total: 4, pulled: 3, terminated: 2, tested: 1, metres: 298 });
    expect(lede(r)).toBe("3 of 4 runs pulled · 1 tested · 298 m");
    expect(lede(rows())).toBe("4 cable runs designed · none pulled yet · 298 m");
    expect(lede([])).toBe("No cable runs at this site yet.");
    expect(stepLine(progressOf(r))).toBe("1 of 4 tested");
    expect(stepLine(progressOf(status(rows(), ["tested", "tested", "tested", "tested"])))).toBe("All 4 tested");
  });

  it("writes class mixes as text and lengths for people", () => {
    expect(classMix(rows())).toBe("1 control · 2 LV power · 1 MV power");
    expect([metres(8.138), metres(516), metres(7165.2), metres(55580.4), metres(140121.5)]).toEqual(["8.1 m", "516 m", "7.2 km", "55.6 km", "140 km"]);
  });

  it("makes one tile per unit and says which units have a feeder", () => {
    const { units, site } = unitTiles(rows());
    expect(units.map((u) => [u.label, u.rows.length, u.mix])).toEqual([
      ["Spot 0", 1, "1 LV power"],
      ["Spot 5", 2, "1 control · 1 LV power"],
    ]);
    expect(site.map((r) => r.id)).toEqual(["fl:r4"]);
    expect(feederLine(rows(), units)).toBe("Feeder designed for 1 of 2 units");
  });
});

describe("materials", () => {
  const bom = (lines: [string, string, number][]): SiteBom => ({
    site_id: "s",
    site_code: "S",
    as_of: "",
    kit_revision_id: "k",
    slots: [],
    lines: lines.map(([part_id, part_number, qty]) => ({ source: "kit_bom_line", part_id, part_number, cable_class: null, runs: 0, qty, uom: "m", pulled_m: 0, source_status: null })),
  });

  it("puts kit, design and pulled on one row per cable type, the gap in words", () => {
    const m = materials(
      bom([
        ["p-hc", "SIM-CBL-HIVE-CONTROL", 55580.4],
        ["p-bt", "SIM-CBL-BLOCK-TRUNK", 200],
        ["p-rf", "SIM-CBL-ROW-FEEDER", 9.1],
      ]),
      parts,
      rows(),
    );
    const by = Object.fromEntries(m.rows.map((r) => [r.name, r]));
    expect(Object.keys(by)).toEqual(["Hive control/comms cable", "Block trunk cable", "Row collection feeder cable", "LV power cable"]);
    expect(by["Hive control/comms cable"]).toMatchObject({ kitM: 55580.4, designedM: 8, designedRuns: 1, pulledM: 0, partNumber: "SIM-CBL-HIVE-CONTROL", cls: "control", pending: true, simulated: true });
    expect(by["Hive control/comms cable"].check).toEqual({ tone: "warn", text: "Kit is about 6950× the design. Check the kit." });
    expect(by["Block trunk cable"].check).toEqual({ tone: "bad", text: "Kit is 73 m short of the design" });
    expect(by["Row collection feeder cable"].check).toEqual({ tone: "ok", text: "Kit covers the design" });
    // runs no kit line covers: still counted, flagged
    expect(by["LV power cable"]).toMatchObject({ kitM: null, designedRuns: 1, check: { tone: "warn", text: "Not in the site kit" } });
    expect(m.pending).toBe(4);
  });

  it("shows the kit with no runs at all", () => {
    const m = materials(bom([["p-hp", "SIM-CBL-HIVE-POWER", 55580.4]]), parts, []);
    expect(m.rows.map((r) => [r.name, r.kitM, r.designedRuns, r.check.text])).toEqual([["Hive power cable", 55580.4, 0, "No designed runs use it"]]);
  });

  it("names a cable from its part", () => {
    expect(cableName({ name: "block trunk, block combiner -> site substation (simulated cable spec)", part_number: "X" }, "X")).toBe("Block trunk cable");
    expect(cableName(null, "SIM-CBL-X")).toBe("SIM-CBL-X cable");
  });
});

describe("the site switcher", () => {
  const sites = [
    { id: "a", code: "SIM-AUSTIN-NUCLEUS", name: "Austin Lighthouse - Nucleus (sim)", status: "planned" },
    { id: "m", code: "X04R1-SITE-SIM-MIDEAST-01", name: "Simulated deployment (mideast-deployment-sim/X04R1)", status: "constructing" },
    { id: "w", code: "X04R1-SITE-SIM-MARFAW-01", name: "Marfa West candidate parcel (simulated site prep)", status: "planned" },
  ];

  it("names sites without their simulation tails", () => {
    // The kit's names, the same on every page (R5 F2).
    expect(sites.map(siteName)).toEqual(["Austin Lighthouse – Nucleus", "Middle East deployment site", "Marfa West candidate parcel"]);
    expect(sites.map(siteIsSim)).toEqual([true, true, true]);
    expect(siteScenario(sites[1])).toBe("mideast-deployment-sim/X04R1");
    expect(siteName({ code: "SITE-A", name: "Grid tie site" })).toBe("Grid tie site");
  });

  it("opens the site with the most wiring and says what each holds", () => {
    const facts = new Map([
      ["a", { recorded: 0, pulled: 0, designed: 0, kitM: null }],
      ["m", { recorded: 0, pulled: 0, designed: 0, kitM: 140121.5 }],
    ]);
    expect(defaultSite(sites, facts, siteName)?.id).toBe("m");
    expect(factsLine({ recorded: 0, pulled: 0, designed: 80, kitM: 140121.5 })).toBe("80 cables · 0 pulled · 140 km kit");
    expect(factsLine({ recorded: 0, pulled: 0, designed: 0, kitM: null })).toBe("No wiring yet");
    expect(factsLine({ recorded: 18, pulled: 8, designed: 0, kitM: null })).toBe("18 cables · 8 pulled");
  });
});
