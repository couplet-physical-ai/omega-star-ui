// The serial page's pure parts: the one rail (from real Journey answers), words, people, runs,
// the timeline's folds and the build tree. Fixtures are trimmed copies of real /journey answers.

import { describe, expect, it } from "vitest";
import type { Commissioning, HistoryItem, WorkOrder } from "../../../omega/data";
import { phaseKinds, phaseOf } from "../lifecycle";
import { buildTree, nodeName, treeOrder, type TraceNode } from "../Genealogy";
import { dedupeSaid, foldCycleTimes } from "../SerialTimeline";
import fixtures from "./__fixtures__/journeys.json";
import type { JourneyData } from "./journey";
import { workerOf, workersFromLabor } from "./People";
import { componentRail, historyRail, unitRail, type Rail } from "./rail";
import { roleOf } from "./role";
import { runLabel, runOutcome, runsOf } from "./Runs";
import { componentWords, historySaid, placeCode, secs, stepText, unitWords } from "./words";
import { isTest, sharedWho, stepSeconds, stepSummary, type StepExecution } from "./WorkOrderBody";

const J = fixtures as unknown as Record<"0088" | "qrsim" | "bb", JourneyData>;
const stamp = { created_at: "2026-10-15T10:00:00Z", updated_at: "2026-10-15T10:00:00Z" };
const cx = (id: string, status: Commissioning["status"], at: string, checks = 4, passed = checks): Commissioning => ({
  id, serial_id: "s", site_id: "site", functional_location_id: null, ems_link_id: null, status, completed_at: status === "open" ? null : at,
  checklist: Array.from({ length: checks }, (_, i) => ({ code: ["QR-SCAN", "GPS-FIX", "EMS-ENROLL", "EMS-ONLINE"][i] ?? `C${i}`, title: "", status: i < passed ? "pass" : "pending", note: "" })),
  created_at: at, updated_at: at,
});
const wo = (id: string): WorkOrder => ({ id, wo_number: `WO-${id}`, part_revision_id: "r", serial_id: "s", station_id: null, status: "complete", started_at: null, completed_at: null, notes: "", ...stamp });
const by = (rail: Rail, id: string) => rail.groups.find((g) => g.id === id)!;

describe("the one rail", () => {
  it("a tested unit at the factory: build done, ship is where it stands (not final assembly), nothing red", () => {
    const rail = unitRail({ status: "tested", journey: J["0088"], commissionings: [], workOrders: [wo("w1")] });
    expect(rail.groups.map((g) => g.label)).toEqual(["Parts", "Build", "Ship", "Install", "Commission", "Operate"]);
    expect(rail.groups.map((g) => g.state)).toEqual(["done", "done", "current", "todo", "todo", "todo"]);
    expect(by(rail, "ship").note).toBe("Ship check passed · waiting to load");
    expect(by(rail, "ship").steps.find((s) => s.key === "shipped")?.waiting).toBe(true);
    expect(by(rail, "deploy").next).toBe(true);
    // One work order: the chip reads its title ("Build of P3 #0001"), so no label of its own.
    expect(by(rail, "build").link).toEqual({ type: "work_order", id: "w1", label: "" });
    expect(rail.groups.some((g) => g.state === "failed")).toBe(false);
  });

  it("a newer server already puts a tested unit at Loaded (and adds a commissioning stage): the same rail", () => {
    const stages = J["0088"].stages.flatMap((s) =>
      s.key === "final_assembly" ? [{ ...s, state: "done" }] : s.key === "shipped" ? [{ ...s, state: "current", detail: "tested · waiting to ship" }]
        : s.key === "operating" ? [{ ...s, key: "commissioning", label: "Commissioned" }, s] : [s]);
    const rail = unitRail({ status: "tested", journey: { ...J["0088"], stages } as JourneyData, commissionings: [], workOrders: [] });
    expect(rail.groups.map((g) => g.state)).toEqual(["done", "done", "current", "todo", "todo", "todo"]);
    expect(by(rail, "ship").note).toBe("Ship check passed · waiting to load");
    expect(by(rail, "commission").steps).toEqual([]);
  });

  it("an operating unit: every stage done, commission from its runs, operate current", () => {
    const runs = Array.from({ length: 35 }, (_, i) => cx(`c${String(i).padStart(2, "0")}`, "complete", `2026-10-15T${String(10 + Math.floor(i / 12)).padStart(2, "0")}:${String((i * 5) % 60).padStart(2, "0")}:00Z`));
    const rail = unitRail({ status: "operating", journey: J.qrsim, commissionings: runs, workOrders: [] });
    expect(rail.groups.map((g) => g.state)).toEqual(["done", "done", "done", "done", "done", "current"]);
    expect(by(rail, "commission").note).toBe("35 runs · passed");
    expect(by(rail, "operate").note).toMatch(/^Since /);
  });

  it("an open commissioning is current with its checks; a failed one is the only red", () => {
    const open = unitRail({ status: "installed", journey: J.qrsim, commissionings: [cx("c1", "open", "2026-10-15T12:00:00Z", 4, 2)], workOrders: [] });
    expect(by(open, "commission")).toMatchObject({ state: "current", note: "2 of 4 checks" });
    const failed = unitRail({ status: "installed", journey: J.qrsim, commissionings: [cx("c1", "failed", "2026-10-15T12:00:00Z")], workOrders: [] });
    expect(failed.groups.filter((g) => g.state === "failed").map((g) => g.id)).toEqual(["commission"]);
  });

  it("operating with no commissioning on record reads as a gap, not as upcoming", () => {
    const rail = unitRail({ status: "operating", journey: J.qrsim, commissionings: [], workOrders: [] });
    expect(by(rail, "commission")).toMatchObject({ state: "gap", note: "No record" });
  });

  it("a component's own short story: parts in → built → fitted into its unit", () => {
    const rail = componentRail({ status: "built", partsAt: "2026-10-16T16:45:00Z", hasParts: true, builtAt: "2026-10-16T16:47:00Z", parent: { id: "u", serialNo: "X04R1-P3-SIM-0088" }, fittedAt: "2026-10-16T16:48:00Z" });
    expect(rail.groups.map((g) => [g.label, g.state])).toEqual([["Parts in", "done"], ["Built", "done"], ["Fitted into P3 #0088", "done"]]);
    expect(by(rail, "fitted").link).toEqual({ type: "serial", id: "u", label: "P3 #0088" });
  });

  it("a component still Planned but already fitted: Built is a gap with no build record", () => {
    const rail = componentRail({ status: "planned", partsAt: null, hasParts: false, builtAt: null, parent: { id: "u", serialNo: "X04R1-P3-SIM-0032" }, fittedAt: "2026-10-16T01:36:00Z" });
    expect(rail.groups.map((g) => [g.id, g.state, g.note])).toEqual([["built", "gap", "No build record"], ["fitted", "done", null]]);
  });

  it("the history fallback keeps the same shape", () => {
    const rail = historyRail([
      { id: "procure", label: "Parts", state: "done", at: "2026-10-01T00:00:00Z", note: null, current: false },
      { id: "build", label: "Build", state: "active", at: null, note: null, current: true },
    ] as never);
    expect(rail.source).toBe("history");
    expect(rail.groups.map((g) => g.state)).toEqual(["done", "current"]);
  });
});

describe("role", () => {
  it("a sub-assembly or black box is a component (its code says so, or it is fitted into a unit)", () => {
    expect(roleOf("X04R1-P3-SIM-0088-BB", []).kind).toBe("component");
    expect(roleOf("X04R1-P3-SIM-0088", []).kind).toBe("unit");
    expect(roleOf("ANY-123", [{ serial_id: "u", serial_no: "P3-1", part_number: "P3", position: null, depth: 1, current: true, site: null }]).kind).toBe("component");
  });
});

describe("words", () => {
  it("codes the kit doesn't know yet; the kit's words (acronyms, dotted and station codes) for the rest", () => {
    expect(stepText("install/lens-2")).toBe("Fit lens panel 2");
    expect(stepText("htf_loop_pressure_decay")).toBe("HTF loop pressure decay");
    expect(stepText("p3.final_assembly")).toBe("P3 final assembly");
    expect(stepText("station/sa-tess")).toBe("TESS sub-assembly station");
    expect(stepText("build/htf-loop")).toBe("Build HTF loop");
    expect(placeCode("QRS1-VEH-FLATBED-01")).toBe("Flatbed truck 01");
    const ship = (title: string) => historySaid({ at: "2026-10-15T07:30:00Z", key_id: "s", kind: "shipped", title, person_id: null, agent_id: null } as unknown as HistoryItem).text;
    expect(ship("Shipped to QRS1-VEH-FLATBED-01")).toBe("Shipped on the flatbed truck 01");
    expect(componentWords("X04R1-P3-SIM-0032-LENS-2")).toBe("lens panel 2");
    expect(componentWords("X04R1-P3-SIM-0088")).toBeNull();
    expect(unitWords("X04R1-P3-SIM-0088")).toBe("P3 #0088");
  });

  it("durations keep their seconds under ten minutes", () => {
    expect(secs(73.737)).toBe("1 min 14 s");
    expect(secs(45)).toBe("45 s");
  });
});

describe("people & time", () => {
  it("a simulation reads as one, never as a person; stations in words", () => {
    const w = workerOf(J.qrsim.people![0]);
    expect(w).toMatchObject({ name: "P3 QR commissioning simulation", kind: "Simulation", seconds: 39000 });
    expect(w.did.length).toBeGreaterThan(0);
    expect(w.did.join(" ")).not.toMatch(/ST-/);
  });

  it("the labor record (which the facts used to print as JSON) becomes rows", () => {
    const rows = workersFromLabor([
      { station: "X04R1-MFG-SIM-ST-INBOUND", crew: [{ name: "Technician A", role: "technician", time_on_task_s: 30 }, { name: "Forklift", role: "vehicle", time_on_task_s: 10 }] },
      { station: "X04R1-MFG-SIM-ST-P3-FINAL", crew: [{ name: "Technician A", role: "technician", time_on_task_s: 60 }] },
    ]);
    expect(rows.map((r) => [r.name, r.kind, r.seconds, r.did.length])).toEqual([["Technician A", "Person", 90, 2], ["Forklift", "Vehicle", 10, 1]]);
    expect(workersFromLabor("[object Object]")).toEqual([]);
  });
});

describe("commissioning runs", () => {
  it("numbers runs from the oldest, newest first, and says how each went", () => {
    const runs = runsOf([cx("b", "complete", "2026-10-15T11:00:00Z"), cx("a", "complete", "2026-10-15T10:00:00Z"), cx("c", "open", "2026-10-15T12:00:00Z", 4, 1)]);
    expect(runs.map((r) => [r.c.id, r.n])).toEqual([["c", 3], ["b", 2], ["a", 1]]);
    expect(runLabel(runs[0], true)).toBe("Run 3 of 3 · current");
    expect(runOutcome(runs[0].c)).toBe("In progress · 1 of 4 checks");
    expect(runOutcome(runs[1].c)).toMatch(/^Passed /);
  });
});

describe("timeline folds", () => {
  const ref = (kind: string, code: string) => ({ kind, id: `${kind}-${code}`, code, title: code });
  const h = (at: string, kind: string, title: string, code = kind): HistoryItem => ({ at, key_id: `${kind}:${at}:${title}`, kind, title, ref: ref(kind === "step" ? "step_execution" : kind, code), person_id: null, agent_id: null }) as HistoryItem;

  it("a station's cycle time rides on its step", () => {
    const { items, took } = foldCycleTimes([
      h("2026-10-16T16:51:07.237Z", "measurement", "station_cycle_time 73.737 s", "station_cycle_time"),
      h("2026-10-16T16:51:07.237Z", "step", "station/ship pass", "station/ship"),
      h("2026-10-16T16:49:00Z", "measurement", "insulation_resistance 1450 MOhm", "insulation_resistance"),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["step", "measurement"]);
    expect([...took.values()]).toEqual(["took 1 min 14 s"]);
  });

  it("two records of one happening read once, keeping the one with more to say", () => {
    const out = dedupeSaid([
      h("2026-10-15T10:19:30Z", "status", "Status -> installed"),
      h("2026-10-15T10:19:24Z", "site_install", "installed at SIM-AUSTIN-NUCLEUS/P3-QR-01"),
      h("2026-10-15T07:30:00Z", "status", "Status -> shipped"),
    ]);
    expect(out.map((i) => i.kind)).toEqual(["site_install", "status"]);
  });

  it("a stage filter asks the server for that stage's kinds (plus status changes)", () => {
    const build = phaseKinds("build")!;
    expect(build).toContain("status");
    expect(build.every((k) => k === "status" || phaseOf({ kind: k, title: "" }) === "build")).toBe(true);
    expect(phaseKinds("other")).toBeNull();
  });
});

describe("build tree", () => {
  const n = (edge: string, parent: string, child: string, code: string, type = "serial", pn = "PN"): TraceNode => ({
    depth: 1, edge_id: edge, parent_serial_id: parent, child_type: type, child_id: child, code, part_number: pn, position: null, qty: 1, valid_from: "2026-10-16T16:48:00Z", valid_to: null,
  });
  const nodes = [n("e1", "u", "bb", "X04R1-P3-SIM-0088-BB"), n("e2", "bb", "sa", "X04R1-P3-SIM-0088-SA-PCU"), n("e3", "sa", "lot", "X04R1-E280-1", "lot", "X04R1-SIM-PCU-KIT"), n("e4", "u", "l1", "X04R1-P3-SIM-0088-LENS-1")];

  it("names first, nested under their parent", () => {
    const tree = buildTree("u", nodes, (pn) => (pn === "X04R1-SIM-PCU-KIT" ? "PCU power-stage kit (sim)" : null));
    expect(tree.map((t) => t.name)).toEqual(["Black box", "Lens panel 1"]);
    expect(tree[0].kids[0].name).toBe("PCU sub-assembly");
    expect(tree[0].kids[0].kids[0].name).toBe("PCU power-stage kit lot");
    expect(treeOrder("u", nodes).map((x) => x.edge_id)).toEqual(["e1", "e2", "e3", "e4"]);
    expect(nodeName({ child_type: "lot", code: "L", part_number: "X" }, "Frame + brackets")).toBe("Frame + brackets lot");
  });
});

describe("work order steps", () => {
  const step = (p: Partial<StepExecution>): StepExecution => ({
    id: "s1", work_order_id: "w", serial_id: "u", step_code: "station/ship", performed_by: null, performed_by_agent_id: null, station_id: null, result: "pass", notes: null,
    started_at: "2026-10-16T16:49:53.500Z", occurred_at: "2026-10-16T16:51:07.237Z", person_id: null, agent_id: null, ...p,
  });

  it("durations, a summary, and tests apart from cycle times", () => {
    expect(stepSeconds(step({}))).toBeCloseTo(73.737, 2);
    expect(stepSeconds(step({ started_at: null }))).toBeNull();
    expect(stepSummary([step({}), step({ id: "s2", result: "fail" })])).toMatchObject({ passed: 1, failed: 1, total: 2 });
    expect(isTest({ pass: null, lower_limit: null, upper_limit: null })).toBe(false);
    expect(isTest({ pass: true, lower_limit: 100, upper_limit: null })).toBe(true);
    expect(sharedWho([])).toBeNull();
  });
});
