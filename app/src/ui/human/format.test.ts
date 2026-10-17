import { describe, expect, it } from "vitest";
import { agentName, cellTime, count, describeActor, deviceName, duration, isSimulated, personName, plural, quantity, scenarioName, scenarioOf, when, workerName, yesNo } from "./format";
import { FELIPE_LOT, FELIPE_PART, LOT_CONSUMED_EVENT } from "./__tests__/prodSamples";

const NOW = Date.parse("2026-10-16T19:00:00Z");
const opts = { now: NOW, zone: "America/Chicago" };

describe("when", () => {
  it("is relative, with an absolute title in the display zone", () => {
    const w = when(FELIPE_LOT.received_at, opts); // 16:37 UTC = 11:37 CDT, 2 h 22 min before NOW
    expect(w.rel).toBe("2 h ago");
    expect(w.abs).toBe("Fri, Oct 16, 2026, 11:37 CDT");
    expect(w.iso).toBe("2026-10-16T16:37:52.528Z");
  });
  it("walks from just now to dates", () => {
    expect(when(NOW - 20_000, opts).rel).toBe("just now");
    expect(when(NOW - 12 * 60_000, opts).rel).toBe("12 min ago");
    expect(when("2026-10-16T08:05:00Z", opts).rel).toBe("Today 03:05");
    expect(when("2026-10-15T19:05:00Z", opts).rel).toBe("Yesterday 14:05");
    expect(when("2026-10-13T14:05:00Z", opts).rel).toBe("Tue 09:05");
    expect(when("2026-09-03T14:05:00Z", opts).rel).toBe("Sep 3");
    expect(when("2025-09-03T14:05:00Z", opts).rel).toBe("Sep 3, 2025");
    expect(when(NOW + 5 * 60_000, opts).rel).toBe("in 5 min");
  });
  it("is empty for nothing or garbage", () => {
    expect(when(null).rel).toBe("");
    expect(when("not a date").abs).toBe("");
  });
  it("formats table cells with the year only when it differs", () => {
    expect(cellTime("2026-10-15T19:05:00Z", opts)).toBe("Oct 15, 14:05");
    expect(cellTime("2025-10-15T19:05:00Z", opts)).toBe("Oct 15, 2025, 14:05");
  });
});

describe("durations, counts, quantities, yes/no", () => {
  it.each([
    [0, "0 s"], [400, "<1 s"], [45_000, "45 s"], [12 * 60_000, "12 min"], [(5 * 60 + 10) * 60_000, "5 h 10 min"], [3 * 86_400_000 + 4 * 3_600_000, "3 d 4 h"],
  ])("%d ms → %s", (ms, s) => expect(duration(ms)).toBe(s));
  it("pluralises", () => {
    expect(count(1, "kit")).toBe("1 kit");
    expect(count(3, "level")).toBe("3 levels");
    expect(count(2, "assembly")).toBe("2 assemblies");
    expect(count(2, "person")).toBe("2 people");
    expect(count(0, "kit", { zero: "No" })).toBe("No kits");
    expect(count(1204, "change")).toBe("1,204 changes");
    expect(plural("wiring harness")).toBe("wiring harnesses");
  });
  it("quantities with units", () => {
    expect(quantity(FELIPE_LOT.qty_received, null, "case")).toBe("1 case");
    expect(quantity(2, "ea")).toBe("2");
    expect(quantity(2, "ea", "kit")).toBe("2 kits");
    expect(quantity(-3, "m")).toBe("−3 m");
    expect(quantity(37.5, "m")).toBe("37.5 m");
    expect(quantity(null)).toBe("—");
  });
  it("yes/no instead of true/false", () => {
    expect(yesNo(true)).toBe("Yes");
    expect(yesNo(false)).toBe("No");
    expect(yesNo(null)).toBe("");
  });
});

describe("simulation", () => {
  it("knows Felipe's lot and part are simulated", () => {
    expect(isSimulated(FELIPE_LOT)).toBe(true);
    expect(isSimulated(FELIPE_PART)).toBe(true);
    expect(scenarioOf(FELIPE_LOT)).toBe("is-manufacturing-sim");
  });
  it("catches QR sims that carry no flag, by their code", () => {
    expect(isSimulated({ serial_no: "P3-QRSIM-0001", attrs: {} })).toBe(true);
    expect(isSimulated({ serial_no: "P3-0001", attrs: {} })).toBe(false);
  });
  it("names scenarios", () => {
    expect(scenarioName("is-manufacturing-sim")).toBe("Manufacturing simulation");
    expect(scenarioName("mideast-deployment-sim/X04R1")).toBe("Middle East deployment simulation · run X04R1");
    expect(scenarioName("omega-demo/QRSIM-0001", { run: false })).toBe("Omega Star demo");
    expect(scenarioName("wiring-bench/X04R1")).toBe("Wiring bench · run X04R1");
    expect(scenarioName("Weird Slug!")).toBe("Weird Slug!");
  });
});

describe("who did it", () => {
  it("leads with the simulation (the person only owns its key)", () => {
    const a = describeActor({ ...LOT_CONSUMED_EVENT.actor });
    expect(a.text).toBe("Manufacturing simulation · for Puranjay Prashanth");
    expect(a.kind).toBe("sim");
    expect(a.initials).toBe("");
    expect(a.title).toBe("Manufacturing simulation, on behalf of Puranjay Prashanth (made-up data)");
  });
  it("puts the person first on request", () => {
    const a = describeActor({ ...LOT_CONSUMED_EVENT.actor }, { personFirst: true });
    expect(a.text).toBe("Puranjay Prashanth · via manufacturing simulation");
    expect(a.initials).toBe("PP");
  });
  it("treats *-sim agents as simulations", () => {
    expect(describeActor({ kind: "agent", name: "heartbeat-dodo-sim-3", on_behalf_of: "Felipe Arce" }).text).toBe("Dodo warehouse simulation · for Felipe Arce");
  });
  it("reads agents, apps, people and the system", () => {
    expect(describeActor({ kind: "agent", name: "orb-seam" }).text).toBe("Agent orb-seam");
    expect(describeActor({ kind: "agent", name: "Omega Star (mac-mini)#e2eb58d2", on_behalf_of: "Felipe Arce" }).text).toBe("Felipe Arce · via Omega Star app on mac-mini");
    expect(describeActor({ kind: "llm", name: "phi-farce-machines", on_behalf_of: "Felipe Arce" }).text).toBe("Felipe Arce · via AI agent phi-farce-machines");
    expect(describeActor({ kind: "person", name: "felipe.arce@exowatt.com" }).text).toBe("Felipe Arce");
    expect(describeActor({ kind: "system", name: null }).text).toBe("Omega Star (automatic)");
    expect(describeActor(null).primary).toBe("Omega Star");
  });
  it("names sim workers and agents", () => {
    expect(workerName("tech_a")).toBe("Technician A");
    expect(workerName("line")).toBe("Production line");
    expect(agentName("p3-qr-sim")).toBe("P3 QR commissioning simulation");
    expect(personName("puranjay.prashanth@exowatt.com")).toBe("Puranjay Prashanth");
  });
});

describe("kit v2 actors", () => {
  it("names heartbeat sims and drops agent hash tails", () => {
    expect(describeActor({ kind: "agent", name: "heartbeat-ems-sim" })).toMatchObject({ kind: "sim", text: "EMS simulation" });
    expect(describeActor({ kind: "agent", name: "heartbeat-dodo-sim-3" }).title).toBe("Dodo warehouse simulation (heartbeat for warehouse robot 3) (made-up data)");
    expect(describeActor({ kind: "agent", name: "dodo-sim-2", on_behalf_of: "Felipe Arce" }).text).toBe("Dodo warehouse simulation · for Felipe Arce");
    expect(describeActor({ kind: "agent", name: "orchestrator e2e smoke#96b906d3", on_behalf_of: "Felipe Arce" }).text).toBe("Felipe Arce · via agent orchestrator e2e smoke");
    expect(describeActor({ kind: "agent", name: "heartbeat-mac-mini", on_behalf_of: "Felipe Arce" }).kind).toBe("agent");
    expect(describeActor({ kind: "agent", name: "DEXI-5 drone (RFID) (robot)", on_behalf_of: "Felipe Arce" }).text).toBe("Felipe Arce · via DEXI-5 drone");
    expect(describeActor({ kind: "agent", name: "ems-bridge" }).text).toBe("EMS bridge");
    expect(deviceName("DEXI-5 (drone)")).toBe("DEXI-5 drone");
    expect(deviceName("Telescopic conveyor (RFID)")).toBe("Telescopic conveyor");
    expect(deviceName("Go2 dog (robot)")).toBe("Go2 dog");
    expect(describeActor({ kind: "agent", name: "DEXI-5 (drone)", on_behalf_of: "Felipe Arce" }).text).toBe("Felipe Arce · via DEXI-5 drone");
  });
});
