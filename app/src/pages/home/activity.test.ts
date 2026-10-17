import { describe, expect, it } from "vitest";
import { activityRow, activityRows, actorOf, foldedText, lookups, type AuditEvent } from "./activity";

const T0 = Date.parse("2026-10-16T12:00:00Z");
let seq = 0;
const ev = (action: string, entity_type: string, payload: Record<string, unknown> = {}, minsAgo = 1, patch: Partial<AuditEvent> = {}): AuditEvent => ({
  seq: ++seq,
  id: `e${seq}`,
  action,
  entity_type,
  entity_id: `id${seq}`,
  payload,
  person_id: null,
  agent_id: "sim",
  occurred_at: new Date(T0 - minsAgo * 60_000).toISOString(),
  ...patch,
});

const L = lookups({
  sites: [{ id: "s1", code: "SITE-SIM-MIDEAST-01", name: "Middle East deployment site (sim)", status: "constructing" }] as never,
  work_orders: [{ id: "w1", wo_number: "WO-X04R1-P3-SIM-0007", serial_id: "u7", status: "complete" }] as never,
  commissionings: [{ id: "c1", serial_id: "u7", site_id: "s1", status: "open", ems_link_id: null }] as never,
  parts: [{ id: "p1", part_number: "PCU-1", name: "PCU power stage" }] as never,
  machines: [{ id: "m1", name: "dodo-sim-2", kind: "sim_host", description: "Simulation host (warehouse)" }] as never,
  people: [{ id: "ada", name: "Ada Lovelace", email: "ada@exowatt.com" }],
  agents: [{ id: "sim", name: "is-deployment-sim", kind: "sim" }],
});

describe("an audit row in words", () => {
  it("names the unit and the place, not the record's ids", () => {
    const r = activityRow(ev("installed_asset.installed", "installed_asset", { serial_id: "u7", site_id: "s1" }), L);
    expect(r.text).toBe("P3 #0007 was installed at Middle East deployment site");
    expect(r.code).toBe("X04R1-P3-SIM-0007");
    expect(r.sim).toBe(true);
  });
  it("says a check as a sentence, keeping acronyms", () => {
    const L2 = lookups({ ...{ work_orders: [{ id: "w1", wo_number: "WO-X04R1-P3-SIM-0007", serial_id: "u7" }] as never }, commissionings: [{ id: "c1", serial_id: "u7", site_id: "s1", status: "open", ems_link_id: null }] as never });
    const e = ev("commissioning.item_recorded", "commissioning", { code: "GPS-FIX", status: "pass" });
    const r = activityRow({ ...e, entity_id: "c1" }, L2);
    expect(r.text).toBe("P3 #0007 passed the GPS position check");
    const s = activityRow({ ...ev("commissioning.item_recorded", "commissioning", { code: "SAFETY-ESTOP", status: "failed" }), entity_id: "c1" }, L2);
    expect(s.text).toBe("P3 #0007 failed the E-stop safety check");
  });
  it("starts and finishes commissioning, reports faults and drafts revisions in plain words", () => {
    expect(activityRow({ ...ev("commissioning.created", "commissioning"), entity_id: "c1" }, L).text).toBe("Commissioning of P3 #0007 started at Middle East deployment site");
    expect(activityRow(ev("commissioning.created", "commissioning"), lookups({})).text).toBe("Commissioning of a unit started");
    expect(activityRow(ev("fault.created", "fault", { title: "Ponding after grading (simulated site prep)", site_id: "s1" }), L).text).toBe(
      "Fault reported at Middle East deployment site: Ponding after grading",
    );
    expect(activityRow(ev("part_revision.released", "part_revision", { part_id: "p1", rev: "B" }), L).text).toBe("Revision B of PCU power stage was released for builds");
    expect(activityRow({ ...ev("machine.heartbeat", "machine", { status: "online" }), entity_id: "m1" }, L).text).toBe("Simulation host checked in (online)");
  });
  it("opens the record it is about, and nothing for deletions", () => {
    expect(activityRow({ ...ev("fault.created", "fault"), entity_id: "f1" }, L).to).toEqual({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    expect(activityRow(ev("stock_move.recorded", "stock_move", { lot_id: "l1" }), L).to).toEqual({ kind: "os.entity", params: { type: "lot", id: "l1" } });
    expect(activityRow(ev("fault.deleted", "fault"), L).to).toBeNull();
  });
  it("says who: a person, an agent for a person, or the system", () => {
    expect(actorOf({ person_id: "ada", agent_id: null }, L)).toEqual({ kind: "person", name: "Ada Lovelace" });
    expect(actorOf({ person_id: "ada", agent_id: "sim" }, L)).toEqual({ kind: "agent", name: "is-deployment-sim", agentKind: "sim", onBehalfOf: "Ada Lovelace" });
    expect(actorOf({ person_id: null, agent_id: null }, L)).toEqual({ kind: "system" });
  });
});

describe("bursts fold into one line", () => {
  it("folds the same change by the same writer across subjects, even when two kinds interleave", () => {
    const a = seq + 1;
    const events = [
      ev("stock_move.recorded", "stock_move", {}, 60 * 3),
      ev("stock_move.recorded", "stock_move", {}, 9),
      ev("serial.status_changed", "serial", {}, 8),
      ev("stock_move.recorded", "stock_move", {}, 7),
      ev("serial.status_changed", "serial", {}, 6),
      ev("stock_move.recorded", "stock_move", {}, 5),
      ev("stock_move.recorded", "stock_move", {}, 4, { agent_id: null, person_id: "ada" }),
    ];
    const rows = activityRows(events, () => true, L);
    expect(rows.map((r) => [r.id, r.count])).toEqual([
      [`e${a + 6}`, 1],
      [`e${a + 5}`, 3],
      [`e${a + 4}`, 2],
      [`e${a}`, 1],
    ]);
    expect(foldedText(rows[1])).toBe("and 2 more stock moves");
    expect(foldedText(rows[2])).toBe("and 1 more unit moved on");
    expect(foldedText(rows[0])).toBe("");
  });
  it("keeps to the space's types and stops at max rows, still counting into the rows shown", () => {
    const events = Array.from({ length: 20 }, (_, i) => ev(i % 2 ? "lot.created" : "api_key.created", i % 2 ? "lot" : "api_key", {}, 30 * i));
    const rows = activityRows(events, (e) => e.entity_type === "lot", L, 3);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => !/api/i.test(r.text))).toBe(true);
    expect(foldedText({ count: 3, noun: "part changes" })).toBe("and 2 more part changes");
    expect(foldedText({ count: 2, noun: "part changes" })).toBe("and 1 more part change");
  });
});
