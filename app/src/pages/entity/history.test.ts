import { describe, expect, it } from "vitest";
import { docTitle, historyLines, selfless, type HistoryItem } from "./history";

const sim = { kind: "sim", name: "Manufacturing simulation", onBehalfOf: "Ada Lovelace" };
const at = (m: number) => `2026-10-16T12:${String(59 - m).padStart(2, "0")}:00Z`;
const item = (key: string, m: number, patch: Partial<HistoryItem>): HistoryItem => ({ key, at: at(m), refId: "L", tech: "", action: "lot.created", actor: sim, ...patch });

describe("History lines", () => {
  it("drop the record's own name: the page title already says it", () => {
    expect(selfless("Frame + brackets kit for P3 #0088 was used up", ["Frame + brackets kit for P3 #0088"])).toBe("Used up");
    expect(selfless("Commissioning of Commissioning of P3 #0001 started", ["Commissioning of P3 #0001"])).toBe("Commissioning started");
    expect(selfless("New part: “Hive power cable”", ["Hive power cable"])).toBe("New part");
    expect(selfless("Fault reported: Cracked lens (simulated site prep)", ["Cracked lens"])).toBe("Fault reported");
    expect(selfless("This lot moved from Bin to Bench", ["Kit", "This lot"])).toBe("Moved from Bin to Bench");
    // Nothing of its own in it: unchanged.
    expect(selfless("Shipment LV0017 arrived at the site", ["Middle East"])).toBe("Shipment LV0017 arrived at the site");
  });

  it("a file reads by its own name, not the recording's codes", () => {
    expect(docTitle("X04R1 recorded simulation survey: bundle/artifacts/robot-0/poses.csv (SURVEY-SIM3-ISAAC-20261015T213105Z)")).toBe("Survey file poses.csv");
    expect(docTitle("Build run report")).toBe("Build run report");
  });

  it("a simulation is never named on the line; a person is, once until it changes", () => {
    const ada = { kind: "person", name: "Ada Lovelace" };
    const lines = historyLines([
      item("a", 0, { action: "lot.status_changed", payload: { status: "consumed" }, changes: [{ field: "status", from: "released", to: "consumed" }], label: "Kit", actor: ada }),
      item("b", 20, { action: "lot.updated", label: "Kit", actor: ada, changes: [{ field: "supplier", from: "A", to: "B" }] }),
      item("c", 40, { action: "lot.created", label: "Kit" }),
    ], { names: ["Kit"] });
    expect(lines.map((l) => l.who)).toEqual(["Ada Lovelace", null, null]);
    expect(lines[2].tip).toMatch(/Manufacturing simulation/);
  });

  it("three or more moves and scans in a row fold into one line that opens", () => {
    const move = (key: string, m: number, from: string, to: string): HistoryItem =>
      item(key, m, { action: "stock_move.recorded", label: "This lot", facts: { kind: "move", qty: 1, from_label: from, to_label: to } });
    const lines = historyLines([
      item("used", 0, { action: "lot.status_changed", payload: { status: "consumed" }, label: "Kit" }),
      move("m3", 1, "Rack", "Bench"),
      move("m2", 30, "Dog", "Rack"),
      item("s1", 32, { action: "scan.recorded", label: "This lot", facts: { scan_kind: "checkin", location_label: "Stop 5" } }),
      move("m1", 50, "Conveyor", "Dog"),
    ], { names: ["Kit", "This lot"] });
    expect(lines).toHaveLength(2);
    expect(lines[1].text).toBe("Moved 3 times · Conveyor → Bench");
    expect(lines[1].fold?.map((l) => l.text)).toEqual(["Moved from Rack to Bench", "Moved from Dog to Rack", expect.stringMatching(/^Checked in/), "Moved from Conveyor to Dog"]);
  });

  it("rows about other records (a backfill's shipments) fold by what happened, within a day", () => {
    const ship = (key: string, m: number, ref: string) => item(key, m, { action: "shipment.arrived", entity_type: "shipment", refId: key, label: ref });
    const lines = historyLines([ship("s1", 0, "Shipment LV1"), ship("s2", 5, "Shipment LV2"), item("own", 6, { action: "site.created", entity_type: "site", label: "Middle East", refId: "S" }), ship("s3", 50, "Shipment LV3")], { names: ["Middle East"], own: "S" });
    expect(lines.map((l) => l.text)).toEqual([expect.stringMatching(/arrived.*, and 2 more$/), expect.any(String)]);
  });
});

describe("historyLines: a status set again", () => {
  it("folds a later identical status into the first, across other rows", () => {
    const set = (key: string, m: number) => item(key, m, { refId: "S", action: "site.status_changed", label: "Site", changes: [{ field: "status", from: "planned", to: "constructing" }], payload: { status: "constructing" } });
    const lines = historyLines([set("c", 0), item("b", 5, { refId: "D", action: "document.created", label: "Plan", payload: { title: "Plan" } }), set("a", 40)], { names: ["Site"], own: "S" });
    expect(lines.length).toBe(2);
    expect(lines[1].items.map((i) => i.key)).toEqual(["a", "c"]);
    expect(lines[1].text).toBe("Now under construction");
  });
});
