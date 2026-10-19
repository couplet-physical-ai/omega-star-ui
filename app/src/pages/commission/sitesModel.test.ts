import { describe, expect, it } from "vitest";
import type { ProvisioningRow, Site } from "./contract";
import type { SiteUnits, UnitFacts } from "../../omega/fleet";
import { askFleet, countUnits, defaultSite, filterFor, filterParam, lagging, matches, selectionOf, siteMix, siteStageOf, siteSummaries, summaryLine, unitsOf, unscannedRows } from "./sitesModel";

let n = 0;
const row = (serialId: string, status: string, extra: Partial<ProvisioningRow> = {}): ProvisioningRow => {
  n += 1;
  return {
    id: `01a1${String(n).padStart(4, "0")}-0000-7000-8000-000000000000`,
    serial: `P3-QRSIM-${serialId.slice(-4)}`,
    serialId,
    hw: "0.5.1",
    manufacturedOn: "2026-10-15",
    qr: null,
    siteId: "austin",
    slot: null,
    protocol: "opcua",
    host: "h",
    port: 4840,
    contract: "v5",
    moduleId: 1,
    emsSystemId: null,
    status,
    scenario: "p3-qr-sim",
    lastScan: null,
    lastError: null,
    updatedAt: null,
    createdAt: `2026-10-15T14:${String(n % 60).padStart(2, "0")}:00Z`,
    ...extra,
  };
};

describe("Sites: one row per unit", () => {
  it("counts a unit with 1 enrolled + 30 retired rows once, asking the fleet once per unit", () => {
    const retired = Array.from({ length: 30 }, () => row("s-0001", "retired"));
    const enrolled = row("s-0001", "enrolled");
    const planned = row("s-0012", "planned");
    const asked: string[] = [];
    const units = unitsOf([...retired, enrolled, planned], (r) => (asked.push(r.status), r.serialId === "s-0001"));
    expect(units).toHaveLength(2);
    const u = units.find((x) => x.key === "s-0001")!;
    expect(u.current).toBe(enrolled);
    expect(u.past).toHaveLength(30);
    expect(u.online).toBe(true);
    expect(asked).toEqual(["enrolled", "planned"]);
    expect(countUnits(units)).toMatchObject({ all: 2, online: 1, todo: 1, past: 30, waiting: 0 });
  });

  it("keeps an enrolled unit the mirror doesn't show operating as waiting, not online", () => {
    const units = unitsOf([row("a", "enrolled"), row("b", "failed"), row("c", "scanned")], () => false);
    expect(countUnits(units)).toMatchObject({ all: 3, online: 0, waiting: 1, failed: 1, todo: 1 });
    expect(
      units
        .filter((u) => matches(u, "todo"))
        .map((u) => u.key)
        .sort(),
    ).toEqual(["b", "c"]);
  });

  it("puts a unit whose only rows are retired behind past attempts", () => {
    const units = unitsOf([row("gone", "retired"), row("gone", "retired")], () => false);
    expect(units[0].bucket).toBe("past");
    expect(countUnits(units)).toMatchObject({ all: 0, past: 2 });
    expect(matches(units[0], "all")).toBe(false);
  });

  it("calls a unit online whenever the fleet does, whatever its newest scan row says", () => {
    // Online is a fact about the unit (omega/fleet), so the Overview and Sites count it the same.
    const units = unitsOf([row("re", "retired"), row("pl", "planned")], () => true);
    expect(units.map((u) => u.bucket)).toEqual(["online", "online"]);
    expect(countUnits(units)).toMatchObject({ all: 2, online: 2, past: 0 });
  });

  it("defaults to the units to commission, and reads older links", () => {
    const c = countUnits(unitsOf([row("a", "planned"), row("b", "enrolled")], (r) => r.serialId === "b"));
    expect(filterParam(undefined, c)).toBe("todo");
    expect(filterParam("operating", c)).toBe("online");
    expect(filterParam("all", c)).toBe("all");
    expect(filterParam("", countUnits(unitsOf([row("b", "enrolled")], () => true)))).toBe("all");
  });

  it("summarises each site in words and picks the one with work to do", () => {
    const rows = [
      ...Array.from({ length: 5 }, (_, i) => row(`bench-${i}`, "planned", { siteId: "bench" })),
      row("bench-9", "enrolled", { siteId: "bench" }),
      row("aus-1", "enrolled"),
      row("aus-1", "retired"),
    ];
    const sums = siteSummaries(rows, (r) => r.status === "enrolled");
    expect(summaryLine(sums.get("bench"))).toBe("6 installed · 1 online now · 5 to commission");
    expect(summaryLine(sums.get("austin"))).toBe("1 installed · 1 online now");
    expect(summaryLine(undefined)).toBe("No units yet");
    const site = (id: string, name: string): Site => ({ id, code: id, name, ems_site_id: null, address: "", lat: null, lon: null, status: "planned" });
    expect(defaultSite([site("austin", "Austin"), site("bench", "Bench"), site("empty", "Empty")], sums)?.id).toBe("bench");
  });

  it("buckets by the fleet's facts, so a site and the Overview say the same (R5 F1)", () => {
    const fact = (serialId: string, f: Partial<UnitFacts>): UnitFacts => ({ serialId, state: null, online: false, commissioned: false, commissionedAt: null, installed: true, siteId: "austin", emsSiteId: null, ...f });
    const facts = [fact("on", { online: true, commissioned: true, state: "operating" }), fact("lost", { commissioned: true }), fact("new", {})];
    const bySerial = new Map(facts.map((f) => [f.serialId, f]));
    const { isOnline, stepOf } = askFleet(bySerial);
    // "lost": commissioned, its EMS link removed, its scan row still says planned → not online yet, not "to commission".
    const rows = [row("on", "enrolled"), row("lost", "planned"), row("new", "planned"), row("later", "planned")];
    const units = unitsOf(rows, isOnline, stepOf);
    expect(Object.fromEntries(units.map((u) => [u.key, u.bucket]))).toEqual({ on: "online", lost: "waiting", new: "todo", later: "planned" });
    const site: SiteUnits = { installed: 3, online: 1, commissioning: 0, toCommission: 1, notOnlineYet: 1, units: facts };
    const sums = siteSummaries(rows, isOnline, new Map([["austin", site]]), stepOf);
    expect(summaryLine(sums.get("austin"))).toBe("3 installed · 1 online now · 1 not online yet · 1 to commission · 1 more planned");
  });

  it("opens the chip that holds a linked unit when the link names no status (R3 P1-11)", () => {
    const rows = [row("a", "planned"), row("b", "enrolled")];
    const units = unitsOf(rows, (r) => r.serialId === "b");
    const c = countUnits(units);
    const b = units.find((u) => u.key === "b")!;
    expect(filterFor(undefined, c, units, b.current.id)).toMatchObject({ filter: "online", moved: true });
    expect(filterFor("todo", c, units, b.current.id)).toMatchObject({ filter: "todo", moved: false });
    expect(filterFor(undefined, c, units, "")).toMatchObject({ filter: "todo", moved: false, unit: null });
    // A hand-written link may name the unit by its serial id instead.
    expect(filterFor(undefined, c, units, "b")).toMatchObject({ filter: "online", moved: true, unit: { key: "b" } });
  });
});

describe("a site's build-out (the Sites strip)", () => {
  const u = (installed: number, online = 0, notOnlineYet = 0) => ({ installed, online, notOnlineYet });

  it("follows its units when they say more than the record", () => {
    expect(siteStageOf("planned", undefined)).toBe("planned");
    expect(siteStageOf("planned", u(3))).toBe("constructing");
    expect(siteStageOf("planned", u(3, 0, 2))).toBe("commissioning");
    expect(siteStageOf("constructing", u(3, 1, 2))).toBe("operating");
    // never moves a site back, and leaves statuses off the ladder alone
    expect(siteStageOf("operating", u(0))).toBe("operating");
    expect(siteStageOf("decommissioned", u(3, 3))).toBe("decommissioned");
  });

  it("says a record is behind only on the ladder", () => {
    expect(lagging("planned", "operating")).toBe(true);
    expect(lagging("operating", "operating")).toBe(false);
    expect(lagging("decommissioned", "decommissioned")).toBe(false);
  });

  it("reads the page's params: a site stage for the strip, a unit filter (the dashboard's unit stages too)", () => {
    const counts = countUnits([]);
    expect(selectionOf({}, counts)).toEqual({ siteStage: null, filter: "all" });
    expect(selectionOf({ stage: "operating" }, counts)).toEqual({ siteStage: "operating", filter: "all" });
    expect(selectionOf({ stage: "deploy" }, counts)).toEqual({ siteStage: null, filter: "todo" });
    expect(selectionOf({ stage: "commission" }, counts).filter).toBe("waiting");
    expect(selectionOf({ stage: "operate" }, counts).filter).toBe("online");
    expect(selectionOf({ stage: "planned", status: "failed" }, counts)).toEqual({ siteStage: "planned", filter: "failed" });
  });

  it("puts the worst first in a site header's mix", () => {
    expect(siteMix(undefined)).toEqual([]);
    const mix = siteMix({ failed: 1, todo: 2, waiting: 0, online: 4, planned: 0 } as never);
    expect(mix.map((m) => m.label)).toEqual(["failed", "to commission", "not online yet", "online", "planned"]);
    expect(mix[0]).toMatchObject({ count: 1, tone: "bad" });
  });
});

describe("installed units never scanned here", () => {
  const fact = (serialId: string, over: Partial<UnitFacts> = {}): UnitFacts => ({ serialId, state: null, online: false, commissioned: false, commissionedAt: null, installed: true, siteId: "s1", emsSiteId: null, ...over });

  it("get a row each, named by serial, bucketed by the fleet's step", () => {
    const nos = new Map([["a", "X04R1-P3-SIM-0002"], ["b", "X04R1-P3-SIM-0001"]]);
    const rows = unscannedRows([fact("a", { commissioned: true }), fact("b", { online: true, state: "operating" }), fact("c")], nos);
    expect(rows.map((r) => [r.name, r.bucket, r.serialNo])).toEqual([
      ["P3 #0001", "online", "X04R1-P3-SIM-0001"],
      ["P3 #0002", "waiting", "X04R1-P3-SIM-0002"],
      ["P3 unit", "todo", null],
    ]);
    expect(rows[0].sim).toBe(true);
  });
});
