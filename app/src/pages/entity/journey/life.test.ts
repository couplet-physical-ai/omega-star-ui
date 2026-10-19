import { describe, expect, it } from "vitest";
import fixture from "../journey.fixture.json";
import rich from "../journey.p3-0007.fixture.json";
import { lifeOf, nowOf, rowsByStep, sectionOf, stepOfRow, stepOfStage } from "./life";
import { provenance } from "./model";
import { unitGroups } from "./Picker";
import type { TlRow } from "./timeline";
import type { Journey, JourneyUnitRow } from "./types";

const j = fixture as unknown as Journey;
const r = rich as unknown as Journey;
const states = (x: Journey) => lifeOf(x).steps.map((s) => s.state);

describe("journey life: ten server stages → six steps", () => {
  it("folds sub-steps into their step and stands at the current one", () => {
    const life = lifeOf(j);
    expect(life.steps.map((s) => s.label)).toEqual(["Parts", "Build", "Ship", "Install", "Commission", "Operate"]);
    expect(states(j)).toEqual(["done", "done", "current", "upcoming", "upcoming", "upcoming"]);
    expect(life.current).toBe("ship");
    expect(life.steps[1].subs.map((s) => s.key)).toEqual(["subassemblies", "black_box", "final_assembly"]);
    expect(life.steps[1].date).toBe("2026-09-01T08:07:43.667Z");
  });

  it("a reached step with nothing on record is done with the note 'Done' (no 'no record' noise)", () => {
    const stages = j.stages.map((s) => (s.key === "received" ? { ...s, at: null, evidenced: false } : s));
    const parts = lifeOf({ ...j, stages }).steps[0];
    expect(parts).toMatchObject({ state: "done", note: "Done", date: null });
  });

  it("a step skipped by the server but passed by a later one reads done, not upcoming", () => {
    expect(states(r)).toEqual(["done", "done", "done", "done", "done", "current"]);
  });

  it("a failed commissioning is the problem step", () => {
    const failed = { ...r, deployment: { ...r.deployment!, commissionings: [{ ...r.deployment!.commissionings[0], status: "failed", checklist: [{ code: "a", status: "fail" }] }] } } as Journey;
    const life = lifeOf(failed);
    expect(life.steps[4]).toMatchObject({ state: "problem", note: "1 failed" });
  });

  it("a planned unit with nothing reached stands at Parts", () => {
    const stages = j.stages.map((s) => ({ ...s, state: "pending", at: null }));
    expect(lifeOf({ ...j, stages, journey_status: "planned" }).current).toBe("procure");
  });

  it("new stage keys find their step by their wording", () => {
    expect(stepOfStage({ key: "site_commissioned", section: "deployment" })).toBe("commission");
    expect(stepOfStage({ key: "gate_checkin", section: "deployment" })).toBe("deploy");
    expect(stepOfStage({ key: "eol_test", section: "manufacturing" })).toBe("build");
  });

  it("older ?section= links open the step that holds them now", () => {
    expect(["people", "checks", "shipping", "site", "timeline", ""].map(sectionOf)).toEqual(["build", "build", "ship", "install", "timeline", ""]);
  });
});

describe("journey Now line", () => {
  it("one sentence, no trailing period, with when; the lede on hover", () => {
    const n = nowOf(j, provenance(j));
    expect(n.text).toMatch(/^On the way · Outbound flatbed$/);
    expect(n.at).toBe(j.in_transit!.since);
    expect(n.tip).toMatch(/^On the way/);
  });

  it("an operating unit linked to its EMS is Online", () => {
    const n = nowOf(r, provenance(r));
    expect(n.text).toMatch(/^Running at /);
    expect(n.badge).toMatchObject({ label: "Online", tone: "good" });
  });
});

const row = (kind: string, detail: string, over: Partial<TlRow> = {}): TlRow =>
  ({ key: `${kind}${detail}`, at: "2026-09-01T08:00:00Z", clock: "event", undated: false, kind, side: "factory", cat: "parts", sub: false, text: "x", who: null, detail, milestone: false, count: 1, repeat: false, ...over }) as TlRow;

describe("timeline rows by step", () => {
  it("places each kind of event under its step", () => {
    expect(stepOfRow(row("received", "Lot A"))).toBe("procure");
    expect(stepOfRow(row("step", "build/x"))).toBe("build");
    expect(stepOfRow(row("move", "ship → Truck 1", { text: "Shipped on Truck 1" }))).toBe("ship");
    expect(stepOfRow(row("move", "transfer → X04R1-SITE-SIM-MIDEAST-01/YARD", { text: "Moved" }))).toBe("deploy");
    expect(stepOfRow(row("status", "P3 → operating"))).toBe("operate");
    expect(stepOfRow(row("ems", "linked"))).toBe("operate");
  });

  it("leaves out sub-unit rows, repeats and what the step says itself", () => {
    const by = rowsByStep([row("step", "a"), row("step", "b", { sub: true }), row("status", "P3 → built"), row("received", "c", { repeat: true })]);
    expect(by.get("build")!.map((x) => x.detail)).toEqual(["a"]);
    expect(by.get("procure")).toEqual([]);
  });
});

describe("the P3 picker's groups", () => {
  const u = (serial_no: string, journey_status: string): JourneyUnitRow =>
    ({ serial_id: serial_no, serial_no, part_number: "P3", part_name: "P3", status: journey_status, journey_status, simulated: false, scenario: null, site_id: null, site_code: null, site_name: null, slot_code: null, place: null, last_at: null }) as JourneyUnitRow;

  it("groups by life stage in order, units in build open, true counts", () => {
    const g = unitGroups([u("X04R1-P3-SIM-0002", "operating"), u("X04R1-P3-SIM-0001", "in_build")], { operating: 9, in_build: 1, planned: 2 }, false);
    expect(g.map((x) => [x.key, x.count, !!x.open, x.rows.length])).toEqual([["planned", 2, false, 0], ["in_build", 1, true, 1], ["operating", 9, false, 1]]);
    expect(g[2].rows[0]).toMatchObject({ title: "P3 #0002", hint: "X04R1-P3-SIM-0002" });
  });
});
