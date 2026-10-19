import { describe, expect, it } from "vitest";
import { lifeDates, unitLife } from "./lifetime";
import type { UnitRecord } from "./data";
import type { UnitJourney } from "./words";

const NOW = Date.parse("2026-10-18T12:00:00Z");
const journey = (over: Partial<UnitJourney> = {}): UnitJourney => ({
  status_since: "2026-10-16T14:29:00Z",
  units: [
    { depth: 0, serial_id: "u", serial_no: "P3-0006", part_number: "P3", part_name: "P3", status: "operating", role: "unit", parent_serial_no: null, installed_at: null },
    { depth: 1, serial_id: "bb", serial_no: "P3-0006-BB", part_number: "B", part_name: "Black box", status: "built", role: "black_box", parent_serial_no: "P3-0006", installed_at: "2026-10-10T08:00:00Z" },
    { depth: 1, serial_id: "l1", serial_no: "P3-0006-LENS-1", part_number: "L", part_name: "Lens", status: "built", role: "lens_panel", parent_serial_no: "P3-0006", installed_at: "2026-10-11T08:00:00Z" },
  ],
  moves: [{ kind: "ship", from: "a", to: "b", to_kind: "vehicle", reference: "BOL-1", by: null, at: "2026-10-12T08:00:00Z", valid_to: null }],
  scans: [],
  installs: [{ site_code: "S", slot_code: "C6", slot_name: "Slot 6", from: "2026-10-13T08:00:00Z", until: null }],
  qr: null,
  in_transit: null,
  ...over,
});
const rec = (status: string, over: Partial<UnitRecord> = {}): Pick<UnitRecord, "serial" | "commissioning" | "journey" | "ems"> => ({
  serial: { id: "u", serial_no: "P3-0006", part_id: "p", status },
  commissioning: null,
  journey: journey(),
  ems: null,
  ...over,
});
const comm = (status: string, completed_at: string | null = null) => ({ id: "c", status, completed_at, functional_location_id: null, site_id: "s", checklist: [] });
const states = (r: ReturnType<typeof unitLife>) => r.stages.map((s) => `${s.key}:${s.state}`);

describe("unit lifetime", () => {
  it("dates each step from the journey and the commissioning", () => {
    expect(lifeDates(rec("operating", { commissioning: comm("complete", "2026-10-14T08:00:00Z") }))).toEqual({
      procure: "2026-10-10T08:00:00Z",
      build: "2026-10-11T08:00:00Z",
      ship: "2026-10-12T08:00:00Z",
      deploy: "2026-10-13T08:00:00Z",
      commission: "2026-10-14T08:00:00Z",
      operate: "2026-10-16T14:29:00Z",
    });
  });

  it("an operating unit is done through Commission and now in Operate", () => {
    const r = unitLife(rec("operating", { commissioning: comm("complete", "2026-10-14T08:00:00Z") }), NOW);
    expect(r.current).toBe("operate");
    expect(states(r)).toEqual(["procure:done", "build:done", "ship:done", "deploy:done", "commission:done", "operate:current"]);
  });

  it("installed with an open commissioning run is in Commission; a failed run needs a look", () => {
    const open = unitLife(rec("installed", { commissioning: comm("open") }), NOW);
    expect(open.current).toBe("commission");
    expect(open.stages.find((s) => s.key === "commission")?.note).toBe("In progress");
    const failed = unitLife(rec("installed", { commissioning: comm("failed") }), NOW);
    expect(failed.stages.find((s) => s.key === "commission")?.state).toBe("problem");
    expect(failed.current).toBeNull();
  });

  it("a finished status has nothing now; under-way statuses are now", () => {
    expect(unitLife(rec("built", { journey: journey({ moves: [], installs: [] }) }), NOW).current).toBeNull();
    expect(states(unitLife(rec("built", { journey: null }), NOW)).slice(0, 3)).toEqual(["procure:done", "build:done", "ship:upcoming"]);
    expect(unitLife(rec("in_transit"), NOW).current).toBe("ship");
    expect(unitLife(rec("in_deployment"), NOW).current).toBe("deploy");
    expect(unitLife(rec("weird"), NOW).stages.every((s) => s.state === "upcoming")).toBe(true);
  });

  it("flags a step dated after today, and counts parts when there's no date", () => {
    const r = unitLife(rec("operating", { journey: journey({ status_since: "2026-12-07T00:00:00Z" }) }), NOW);
    const op = r.stages.find((s) => s.key === "operate")!;
    expect([op.state, op.note]).toEqual(["problem", "Dec 7 · future"]);
    // several future steps: only the first is flagged
    const ahead = journey({ moves: [{ kind: "ship", from: "a", to: "b", to_kind: "vehicle", reference: null, by: null, at: "2026-12-01T00:00:00Z", valid_to: null }], installs: [{ site_code: "S", slot_code: null, slot_name: null, from: "2026-12-02T00:00:00Z", until: null }] });
    const two = unitLife(rec("installed", { journey: ahead }), NOW).stages;
    expect(two.filter((s) => s.state === "problem").map((s) => s.key)).toEqual(["ship"]);
    const noDates = journey();
    noDates.units = noDates.units.map((u) => ({ ...u, installed_at: null }));
    expect(unitLife(rec("built", { journey: noDates }), NOW).stages[0].note).toBe("2 parts");
  });
});
