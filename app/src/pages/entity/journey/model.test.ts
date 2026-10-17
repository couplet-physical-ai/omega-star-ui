import { describe, expect, it } from "vitest";
import fixture from "../journey.fixture.json";
import rich from "../journey.p3-0007.fixture.json";
import old from "./old-server.fixture.json";
import { commissioning, lede, leadTime, lineSeconds, partsCount, partsText, partsTree, provenance, stagesOf, vehicleName, where } from "./model";
import { byDay, fold, hiddenCount, timelineRows, visible, type TlView } from "./timeline";
import type { Journey, JourneyStep } from "./types";
import { nameText, noteTime, partText, place, setSimClock, slotWords, stepTitle } from "./words";

const J = (j: unknown) => j as Journey;
const step = (started_at: string | null, occurred_at: string, duration_s: number | null = null) =>
  ({ step_id: occurred_at, serial_no: "P3", step_code: "x", station: null, result: "pass", performed_by: null, actor: null, started_at, occurred_at, duration_s, skill: null, tool: null, crew: [] }) as JourneyStep;
const ALL: TlView = { filter: "all", sub: false, all: false };

describe("provenance", () => {
  it("the server's flags win; without them, codes, the part's name and sim actors mark a simulation", () => {
    expect(provenance(J({ ...fixture, simulated: false, sim_clock: false })).sim).toBe(false);
    expect(provenance(J({ ...fixture, simulated: true, scenario: "x", sim_clock: true }))).toEqual({ sim: true, scenario: "x", simClock: true });
    // A QR-commissioning sim: no classification, a QRSIM serial and a "(sim)" part.
    const qr = J({ ...fixture, serial_no: "P3-QRSIM-0001", part_number: "P3-ASSY", part_name: "P3 assembly (sim)", classification: null, status_changes: [], timeline: [] });
    expect(provenance(qr).sim).toBe(true);
    const named = J({ ...fixture, serial_no: "P3-0001", part_number: "P3-ASSY", part_name: "P3 unit (simulated line)", classification: null, status_changes: [] });
    expect(provenance(named).sim).toBe(true);
  });

  it("an older server's sim clock is read off notes dated away from their record", () => {
    expect(provenance(J(old)).simClock).toBe(true);
    expect(provenance(J(old)).scenario).toBe("mideast-deployment-sim/X04R1");
    expect(provenance(J(rich)).simClock).toBe(false);
    // Only a trailing "at <time>" dates a note; a log line quoting another event's time does not.
    expect(noteTime("SIM-BOL-X04R1-P3-SIM-0001 at 2026-11-23T05:00:00Z")).toBe("2026-11-23T05:00:00Z");
    const ems = "ems-bridge operate (orb-omegastar): EMS online. EMS-ONLINE pass at 2026-10-16T03:58:15.717002060Z; EMS link active";
    expect(noteTime(ems)).toBeNull();
    const qr = J({ ...fixture, serial_no: "X04R1-QR-P3-0006", status_changes: [{ serial_no: "X04R1-QR-P3-0006", status: "operating", note: ems, at: "2026-10-16T14:29:48Z" }], timeline: [] });
    expect(provenance(qr)).toMatchObject({ sim: true, simClock: false });
  });
});

describe("stages", () => {
  it("dates an older server's stages by the simulation's clock, so the rail runs in order", () => {
    const s = stagesOf(J(old));
    const at = Object.fromEntries(s.map((x) => [x.key, x.at]));
    expect(at.final_assembly).toBe("2026-11-02T13:07:43.667Z");
    expect(at.in_deployment).toBe("2026-12-07T04:30:00Z");
    const dated = s.filter((x) => x.at).map((x) => Date.parse(x.at!));
    expect(dated).toEqual([...dated].sort((a, b) => a - b));
    expect(s.find((x) => x.key === "installed")?.state).toBe("current");
  });

  it("a stage the server only implied is not evidenced", () => {
    const j = J({ ...fixture, materials: [], stages: fixture.stages.map((s) => (s.key === "received" ? { ...s, detail: "" } : s)) });
    expect(stagesOf(j).find((s) => s.key === "received")?.evidenced).toBe(false);
  });
});

describe("facts", () => {
  it("where: the open install, else on the road, else the factory", () => {
    expect(where(J(rich)).text).toMatch(/· Block 0, row 0, spot 7/);
    expect(where(J(rich)).kind).toBe("site");
    expect(where(J(fixture)).text).toMatch(/^On the road/);
  });

  it("parts: BOM counts in words; a P3 without a BOM counts what went in", () => {
    expect(partsText(partsCount(J(rich).bom))).toBe("11 of 11 fitted");
    expect(partsText(null)).toBe("");
    const tree = partsTree(J(rich));
    expect(tree.map((n) => n.name)).toEqual(["Black box", "Lens panel 1", "Lens panel 2", "Lens panel 3"]);
    const bb = tree[0];
    expect(bb.children.map((n) => n.name)).toEqual(expect.arrayContaining(["PCU sub-assembly", "TESS sub-assembly", "Harness sub-assembly"]));
    const lots = bb.children.flatMap((n) => n.children).filter((n) => n.material);
    expect(lots.length).toBe(6);
    expect(lots.every((n) => !/\(sim\)/.test(n.name))).toBe(true);
  });

  it("line time counts overlapping steps once; built-in runs from the first part to shipping", () => {
    expect(lineSeconds([step("2026-01-01T00:00:00Z", "2026-01-01T00:10:00Z"), step("2026-01-01T00:05:00Z", "2026-01-01T00:20:00Z"), step(null, "2026-01-01T01:00:00Z", 60)])).toBe(21 * 60);
    expect(lineSeconds([])).toBe(0);
    const lt = leadTime(J(old));
    expect(lt?.to_what).toBe("shipped");
    expect(Math.round(lt!.ms / 3_600_000)).toBe(20 * 24 + 16);
  });

  it("commissioning: passed checks and the note most of them repeat, said once", () => {
    const c = commissioning(J(old))!;
    expect([c.passed, c.checks.length]).toEqual([4, 4]);
    expect(c.sharedNote).toBeTruthy();
  });

  it("the lede is one sentence that says where it is and since when, on the simulation's clock", () => {
    setSimClock(true);
    expect(lede(J(old), provenance(J(old)))).toBe("Installed at Middle East deployment site · Block 0, row 0, spot 0, since Dec 7, 2026 (simulated time).");
    setSimClock(false);
  });
});

describe("words", () => {
  it("vehicles, places, slots, parts and people read as words", () => {
    expect(vehicleName("Outbound flatbed (MFG-SIM-VEH-TRUCK-OUT)")).toBe("Outbound flatbed");
    expect(vehicleName("Flatbed BOL-QRS1-0001, Austin HQ to Austin Lighthouse")).toBe("Flatbed");
    expect(place("X04R1-SITE-SIM-MIDEAST-01/B00-R0-C0")?.name).toBe("Middle East 01 site · Block 0, row 0, spot 0");
    expect(slotWords("X04R1-SITE-SIM-MIDEAST-01/B00-R0-C0")).toBe(slotWords("B00-R0-C0"));
    expect(partText("TESS thermal-core kit (sim)")).toBe("TESS thermal-core kit");
    expect(nameText("tech_c")).toBe("Technician C");
    expect(nameText("p3-qr-sim")).not.toMatch(/-/);
    expect(stepTitle("build/tess-core")).toBe("Build TESS thermal core");
  });
});

describe("timeline", () => {
  it("sentences, no raw codes; an older server's status rows fall in by their note time", () => {
    const p = provenance(J(old));
    setSimClock(p.simClock);
    const rows = timelineRows(J(old), p);
    expect(rows.every((r) => !/→|_/.test(r.text))).toBe(true);
    const dated = rows.filter((r) => !r.undated).map((r) => Date.parse(r.at));
    expect(dated).toEqual([...dated].sort((a, b) => a - b));
    expect(rows.some((r) => /^Commissioning passed/.test(r.text))).toBe(true);
    expect(rows.some((r) => /Commissioning commissioned/.test(r.text))).toBe(false);
    setSimClock(false);
  });

  it("milestones by default; every event on request; receipts fold into one line", () => {
    const p = provenance(J(rich));
    const rows = timelineRows(J(rich), p);
    const shown = fold(visible(rows, ALL));
    expect(shown.length).toBeLessThan(rows.length);
    expect(hiddenCount(rows, ALL)).toBeGreaterThan(0);
    expect(hiddenCount(rows, { ...ALL, all: true })).toBe(0);
    const received = shown.filter((r) => r.kind === "received");
    expect(received.length).toBe(1);
    expect(received[0].text).toMatch(/^\d+ parts received/);
    expect(visible(rows, { ...ALL, filter: "site" }).every((r) => r.side === "site")).toBe(true);
    const days = byDay(shown);
    expect(days.length).toBeGreaterThan(1);
    expect(new Set(days.map((d) => d.key)).size).toBe(days.length);
  });

  it("a status change a ship move or install already says is a repeat, hidden unless every event is shown", () => {
    const rows = timelineRows(J(rich), provenance(J(rich)));
    const repeats = rows.filter((r) => r.repeat);
    expect(repeats.length).toBeGreaterThan(0);
    expect(visible(rows, ALL).some((r) => r.repeat)).toBe(false);
    expect(visible(rows, { ...ALL, all: true }).some((r) => r.repeat)).toBe(true);
  });
});

describe("a component's own journey (server: received → built → fitted)", () => {
  it("the lede says where it went and that it travels with that unit from there", () => {
    const bb = J({ ...fixture, serial_no: "X04R1-P3-SIM-0088-BB", journey_status: "built", units: [{ ...fixture.units[0], serial_no: "X04R1-P3-SIM-0088-BB", role: "black_box", depth: 0, parent_serial_no: "X04R1-P3-SIM-0088", installed_at: "2026-10-16T16:47:53Z" }] });
    expect(lede(bb, provenance(bb))).toMatch(/^Fitted into P3 #0088 on Oct 16(, 2026)?.*; from here it travels with that unit\.$/);
    const p3 = J({ ...fixture, journey_status: "tested" });
    expect(lede(p3, provenance(p3))).toMatch(/^Built and tested/);
  });
});
