import { describe, expect, it } from "vitest";
import { changeText, eventSentence, foldByAction, groupBursts, recordEvent, sameActor, type EventInput } from "./events";
import { EVENTS, LOT_CONSUMED_EVENT, LOT_CREATED_AUDIT } from "./__tests__/prodSamples";

describe("eventSentence: Felipe's lot", () => {
  it("says the kit was used in the unit", () => {
    const s = eventSentence(LOT_CONSUMED_EVENT as EventInput);
    expect(s.text).toBe("Frame + brackets kit was used in P3 #0088");
    expect(s.who.text).toBe("Manufacturing simulation · for Puranjay Prashanth");
    expect(s.code).toBe("X04R1-E280-6894-0058-00A4");
    expect(s.isSim).toBe(true);
  });
  it("reads an audit row (payload, no label)", () => {
    expect(eventSentence({ ...LOT_CREATED_AUDIT, label: LOT_CREATED_AUDIT.payload.lot_code }).text).toBe("Frame + brackets kit for P3 #0088 was received");
  });
  it("turns the sim note into a short phrase", () => {
    expect(changeText("lot", LOT_CONSUMED_EVENT.changes[0])).toEqual({ label: "Note", from: "", to: "Simulation step 52 · P3 #0088" });
    expect(changeText("lot", LOT_CONSUMED_EVENT.changes[1])).toEqual({ label: "Status", from: "Received", to: "Used in a build" });
  });
});

const byAction = (a: string) => EVENTS.find((e) => e.action === a) as unknown as EventInput;

describe("eventSentence: one of each production action", () => {
  it.each([
    ["vehicle_position.recorded", "Flatbed truck 04 reported its position"],
    ["shipment.departed", "Shipment LV0017 left for the site"],
    ["shipment.arrived", "Shipment LV0009 arrived at the site"],
    ["lot.created", /^PCU power-stage kit for P3 #\d{4} was received$/],
    ["serial.status_changed", /^P3 #\d{4} went on the line$/],
    ["work_order.started", /^The build of P3 #\d{4} started$/],
    ["step_execution.created", /^P3 #\d{4} went through the inbound station$/],
    ["measurement.created", /^Station cycle time was measured on P3 #\d{4}$/],
    ["scan.recorded", "The QR label on P3 #0008 was scanned"],
    ["provisioning.enrolled", /^P3 #\d{4} was enrolled with EMS$/],
    ["commissioning.item_recorded", /^P3 #\d{4} passed the EMS online check$/],
    ["installed_asset.installed", "P3 #0001 was installed at slot 1"],
    ["fault.created", "Fault reported: Pond B (site prep)"],
    ["part.created", /^New part: .+ \(sim\)$/],
  ])("%s → %s", (action, want) => {
    const s = eventSentence(byAction(action));
    if (typeof want === "string") expect(s.text).toBe(want);
    else expect(s.text).toMatch(want);
    expect(s.text).not.toMatch(/X04R1|E280|_/);
  });
  it("never leaks raw codes or snake_case into any production sentence", () => {
    for (const e of EVENTS) {
      const s = eventSentence(e as unknown as EventInput);
      expect(s.text, e.action).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
      expect(s.text, e.action).not.toMatch(/X04R1-|E280-/);
    }
  });
  it("uses facts when the caller has them", () => {
    const lot = { ...LOT_CONSUMED_EVENT, action: "stock_move.recorded", entity_type: "stock_move", op: "event", changes: [] };
    expect(eventSentence({ ...lot, facts: { kind: "move", to: "Rack slot B2 (upper)" } }).text).toBe("Frame + brackets kit for P3 #0088 moved to Rack slot B2 (upper)");
    expect(eventSentence({ ...lot, facts: { kind: "issue" } }).text).toBe("Frame + brackets kit for P3 #0088 was taken for a build");
    const m = { action: "measurement.created", label: "X04R1-P3-SIM-0064 station_cycle_time", facts: { value: 42, unit: "s", pass: true } };
    expect(eventSentence(m).text).toBe("Station cycle time measured on P3 #0064: 42 s · passed");
    const sc = { action: "scan.recorded", label: "X04R1-E280-6894-0058-00A4", facts: { kind: "checkin", location: "Receiving stop 1" } };
    expect(eventSentence(sc).text).toBe("Frame + brackets kit for P3 #0088 was checked in at Receiving stop 1");
  });
  it("reads the ChangeWatch facts keys", () => {
    const say = (action: string, label: string, facts: Record<string, unknown>) => eventSentence({ action, label, facts }).text;
    const harness = "X04R1-E280-6894-005E-00A1";
    expect(say("stock_move.recorded", harness, { qty: 3, to_label: "Shipping bay D7" })).toBe("3 wiring harnesses for P3 #0094 moved to Shipping bay D7");
    expect(say("stock_move.recorded", harness, { qty: 1, from_label: "X04R1-MFG-SIM-RACK-A8U", to_label: "Bench 3", device: "Go2 dog (robot)" })).toBe("Wiring harness for P3 #0094 moved from Rack A8 (upper) to Bench 3 by Go2 dog");
    expect(say("stock_move.recorded", harness, { qty: 37.5, unit: "m", to_label: "Laydown yard" })).toBe("37.5 m of wiring harness for P3 #0094 moved to Laydown yard");
    expect(say("stock_move.recorded", "CABLE-LOT-77", { qty: "4", to_label: "Rack B" })).toBe("4 × CABLE-LOT-77 moved to Rack B");
    expect(say("measurement.created", "X04R1-P3-SIM-0094 station_cycle_time", { value: 42, unit: "s", pass: true })).toBe("Station cycle time measured on P3 #0094: 42 s · passed");
    expect(say("measurement.created", "X04R1-P3-SIM-0094 station_cycle_time", { value: 37.101, unit: "s" })).toBe("Station cycle time measured on P3 #0094: 37.1 s");
    expect(say("measurement.created", "X04R1-P3-SIM-0094 station_cycle_time", { value: 4523, unit: "s", pass: false })).toBe("Station cycle time measured on P3 #0094: 1 h 15 min · failed");
    expect(say("measurement.created", "X04R1-P3-SIM-0094 p3.lens_panels_installed", { value: 3, pass: true })).toBe("Lens panels fitted on P3 #0094: 3 · passed");
    expect(say("step_execution.created", "X04R1-P3-SIM-0094 station/rfid", { result: "pass" })).toBe("P3 #0094 cleared the RFID check station");
    expect(say("step_execution.created", "X04R1-P3-SIM-0094 build/sa-pcu/5", { result: "pass" })).toBe("P3 #0094: step 5 of the PCU sub-assembly build passed");
    expect(say("step_execution.created", "X04R1-P3-SIM-0094 install/lens-3", {})).toBe("Lens panel 3 was fitted to P3 #0094");
    expect(say("step_execution.created", "X04R1-P3-SIM-0094 test/blackbox/inspect", { result: "pass" })).toBe("P3 #0094 passed its black box inspection");
    expect(say("scan.recorded", "X04R1-E280-6894-005E-00A0", { scan_kind: "checkin", location_label: "Receiving stop 1", device: "DEXI-5 drone (RFID) (robot)" })).toBe("PCU power-stage kit for P3 #0094 was checked in at Receiving stop 1 by DEXI-5 drone");
    expect(say("genealogy_event.recorded", "X04R1-P3-SIM-0093", { child_label: "X04R1-P3-SIM-0093-LENS-3" })).toBe("Lens panel 3 was fitted to P3 #0093");
    expect(say("genealogy_event.recorded", "X04R1-P3-SIM-0093", { child_label: "X04R1-E280-6894-005D-00A4" })).toBe("Frame + brackets kit was used in P3 #0093");
  });
  it("reads the other real production events", () => {
    const say = (e: EventInput) => eventSentence(e).text;
    expect(say({ action: "person.synced", label: "Zhiwen Ma", op: "edit" })).toBe("Zhiwen Ma's profile was updated from the company directory");
    expect(say({ action: "machine.heartbeat", label: "dodo-sim-2", summary: "Heartbeat: online" })).toBe("Warehouse robot sim 2 checked in (online)");
    expect(say({ action: "installed_asset.installed", label: "X04R1-P3-SIM-0006 @ B00-R0-C7" })).toBe("P3 #0006 was installed at block 0, row 0, spot 7");
    expect(say({ action: "installed_asset.installed", label: "P3-QRSIM-0012 @ P3-QR-12" })).toBe("P3 #0012 was installed at slot 12");
    expect(say({ action: "document.created", label: "Bill of lading BOL-LIVE3-0001 (simulated)" })).toBe("Document “Bill of lading BOL-LIVE3-0001” was added");
    expect(say({ action: "blob.created", label: "X04R1-P3-SIM-0096-sim-run.ndjson" })).toBe("Simulation log for P3 #0096 was uploaded");
    expect(say({ action: "api_key.created", label: "is-manufacturing-sim" })).toBe("New API key for the Manufacturing simulation");
    expect(say({ action: "api_key.revoked", label: "hypergoose", op: "remove" })).toBe("API key for “hypergoose” was revoked");
    expect(say({ action: "fault.acknowledged", label: "HIVE-DT-HIGH", op: "edit" })).toBe("Fault acknowledged: Hive running too hot");
    expect(say({ action: "step_execution.created", label: "X04R1-P3-SIM-0094 build/sa-harness/2" })).toBe("P3 #0094: step 2 of the harness sub-assembly build done");
  });
  it("turns REST child-fact rows into the same sentences (recordEvent)", () => {
    const names: Record<string, string> = { loc1: "Rack A8 (upper)", loc2: "Bench 3", lot9: "X04R1-E280-6894-005D-00A4" };
    const ctx = { name: (id: string) => names[id] };
    const say = (t: string, row: Record<string, unknown>, label?: string) => eventSentence(recordEvent(t, row, { ...ctx, label })!).text;
    expect(say("stock_move", { kind: "move", qty: 1.0, from_location_id: "loc1", to_location_id: "loc2", occurred_at: "2026-10-16T10:00:00Z" }, "X04R1-E280-6894-005E-00A1")).toBe("Wiring harness for P3 #0094 moved from Rack A8 (upper) to Bench 3");
    expect(say("stock_move", { kind: "receive", qty: 2, to_location_id: "nope" }, "X04R1-E280-6894-005E-00A1")).toBe("2 wiring harnesses for P3 #0094 came into stock");
    expect(say("scan", { kind: "checkin", payload: "X04R1-P3-SIM-0006", location_id: "loc2" })).toBe("P3 #0006 was checked in at Bench 3");
    expect(say("step_execution", { step_code: "test/eol", result: "pass" }, "P3-QRSIM-0001")).toBe("P3 #0001 passed its end-of-line test");
    expect(say("measurement", { name: "X04R1.sim4.terraform.cells_within_tol_pct", value: 100, unit: "%", pass: true })).toBe("Terraform: cells within tolerance measured: 100% · passed");
    expect(say("genealogy_event", { kind: "consume", child_id: "lot9" }, "X04R1-P3-SIM-0093")).toBe("Frame + brackets kit was used in P3 #0093");
    expect(recordEvent("stock_move", { occurred_at: "2026-10-16T10:00:00Z", meta: { scenario: "is-manufacturing-sim" } })).toMatchObject({ at: "2026-10-16T10:00:00Z", scenario: "is-manufacturing-sim" });
    expect(recordEvent("lot", {})).toBeNull();
  });
  it("reads people, NCRs and removals", () => {
    expect(eventSentence({ action: "person.signed_in", label: "Anthony Reyna", op: "event" }).text).toBe("Anthony Reyna signed in");
    expect(eventSentence({ action: "ncr.updated", entity_type: "ncr", op: "edit", changes: [{ field: "disposition", to: "rework" }, { field: "note", to: "x" }] }).text).toBe("Quality problem: rework decided");
    expect(eventSentence({ action: "genealogy_event.deleted", op: "remove" }).text).toBe("A build history entry was removed");
    expect(eventSentence({ action: "step_execution.created", label: "X04R1-P3-SIM-0064 station/rfid" }).text).toBe("P3 #0064 went through the RFID check station");
  });
  it("collapses bursts", () => {
    const moves = [24713, 24696, 24669].map((seq, i) => ({ ...LOT_CONSUMED_EVENT, seq, action: "stock_move.recorded", changes: [], at: `2026-10-16T16:4${5 - i}:00Z` }));
    const g = groupBursts(moves);
    expect(g).toHaveLength(1);
    expect(g[0].text).toBe("Frame + brackets kit for P3 #0088 was moved 3 times");
  });
  it("folds by action and actor across subjects, and takes a caller-resolved subject", () => {
    const dodo = { kind: "agent", name: "dodo-sim-2", on_behalf_of: "Felipe Arce" };
    const mv = (label: string, m: number) => ({ action: "stock_move.recorded", entity_type: "stock_move", label, facts: { to_label: "Bench 3" }, actor: dodo, at: `2026-10-16T16:${10 + m}:00Z` });
    const scan = { action: "scan.recorded", entity_type: "scan", label: "X04R1-E280-6894-005E-00A1", actor: dodo, at: "2026-10-16T16:14:30Z" };
    const g = foldByAction([mv("X04R1-E280-6894-005E-00A1", 5), scan, mv("X04R1-E280-6894-005E-00A0", 4), mv("X04R1-E280-6894-005D-00A4", 3)]);
    expect(g).toHaveLength(2);
    expect(g[0].events).toHaveLength(3);
    expect(g[0].text).toBe("Wiring harness for P3 #0094 moved to Bench 3 and 2 more stock moves");
    expect(eventSentence({ action: "lot.created", label: "01a05bfb-7000-7b0e-b4b9-7717cd953847", subject: "PCU power-stage kit for P3 #0099" }).text).toBe("PCU power-stage kit for P3 #0099 was received");
  });
  it("keeps moves between different places apart, and spots a repeated actor", () => {
    const at = (m: number) => `2026-10-16T16:4${m}:00Z`;
    const mv = (to: string, m: number) => ({ ...LOT_CONSUMED_EVENT, action: "stock_move.recorded", changes: [], facts: { to_label: to }, at: at(m) });
    const g = groupBursts([mv("Bench 3", 5), mv("Bench 3", 4), mv("Shipping bay D7", 3)]);
    expect(g.map((b) => b.text)).toEqual(["Frame + brackets kit for P3 #0088 moved to Bench 3 twice", "Frame + brackets kit for P3 #0088 moved to Shipping bay D7"]);
    expect(sameActor(mv("a", 1), mv("b", 2))).toBe(true);
    expect(sameActor(mv("a", 1), { ...mv("b", 2), actor: { kind: "person", name: "Felipe Arce" } })).toBe(false);
    expect(sameActor(null, mv("a", 1))).toBe(false);
  });
  it("never throws on junk", () => {
    expect(eventSentence({ action: "" }).text).toBeTruthy();
    expect(eventSentence({ action: "weird", changes: [{ field: "x_y" }] } as EventInput).text).toBeTruthy();
    expect(eventSentence(null as unknown as EventInput).text).toBeTruthy();
  });
});
