import { describe, expect, it } from "vitest";
import { codeOf, humanTitle } from "./titles";
import { checkName, enumWords, fieldLabel, fieldTier, statusCount, statusWord, term, valueText, words } from "./vocab";
import { FELIPE_LOT, FELIPE_PART } from "./__tests__/prodSamples";

describe("statusWord (glossary.json is the source)", () => {
  it("lot consumed reads as used, with its meaning", () => {
    expect(statusWord("lot", "consumed")).toEqual({ label: "Used in a build", tone: "neutral", meaning: expect.stringContaining("consumed by a build") });
    expect(statusWord("lot", "quarantined")).toMatchObject({ label: "On hold", tone: "warn" });
  });
  it("maps glossary tones to app tones", () => {
    expect(statusWord("serial", "operating").tone).toBe("ok");
    expect(statusWord("commissioning", "failed").tone).toBe("bad");
  });
  it("reads field families", () => {
    expect(statusWord("ncr", "major", "severity")).toMatchObject({ label: "Major", tone: "warn" });
    expect(statusWord("ncr", "use_as_is", "disposition").label).toBe("Accept as is");
    expect(statusWord("stock_move", "receive").label).toBe("Received");
    expect(statusWord("connection", "terminated").label).toBe("Terminated");
    expect(statusWord("part", "lot", "trace_level").label).toBe("By batch");
  });
  it("falls back to sentence case and a guessed tone", () => {
    expect(statusWord("widget", "in_progress")).toEqual({ label: "In progress", tone: "info", meaning: "" });
    expect(statusWord("widget", "failed_badly").tone).toBe("bad");
    expect(statusWord("lot", null).label).toBe("");
  });
});

describe("statusCount", () => {
  it("counts a status or kind in plural words", () => {
    expect(statusCount(20, "location", "bin", "kind")).toBe("20 shelves and bins");
    expect(statusCount(1, "location", "bin", "kind")).toBe("1 shelf or bin");
    expect(statusCount(3, "location", "warehouse", "kind")).toBe("3 warehouses");
    expect(statusCount(2, "location", "station", "kind")).toBe("2 workstations");
    expect(statusCount(2, "location", "", "kind")).toBe("");
    expect(statusWord("person", "inactive")).toMatchObject({ label: "No longer active", tone: "warn" });
    expect(checkName("SIM-SAFETY-ESTOP")).toBe("Emergency stop tested");
    expect(checkName("SIM-EMS-ENROLL")).toBe("Enrolled with EMS");
  });
});

describe("fields", () => {
  it("labels and tiers", () => {
    expect(fieldLabel("qty_received", "lot")).toBe("Quantity");
    expect(fieldLabel("received_at")).toBe("Received on");
    expect(fieldLabel("rfid_epc")).toBe("RFID tag code");
    expect(fieldTier("id")).toBe("internal");
    expect(fieldTier("received_by")).toBe("details");
    expect(fieldTier("status", "lot")).toBe("core");
  });
  it("turns unknown keys into words", () => {
    expect(words("hw_version")).toBe("Hardware version");
    expect(words("shipped_at")).toBe("Shipped");
    expect(words("ems_site_id")).toBe("EMS site");
    expect(enumWords("in_build")).toBe("In build");
    expect(checkName("EMS-ONLINE")).toBe("Online in EMS");
    expect(checkName("gps_fix")).toBe("GPS position recorded");
    expect(checkName("cable-megger")).toBe("Cable megger");
  });
  it("formats values", () => {
    expect(valueText("simulated", true).text).toBe("Yes");
    expect(valueText("supplier_lot", null).text).toBe("");
    expect(valueText("status", "consumed", "lot")).toMatchObject({ text: "Used in a build", tone: "neutral" });
    expect(valueText("scenario", "is-manufacturing-sim").text).toBe("Manufacturing simulation");
    expect(valueText("rfid_epc", "E280-6894-0058-00A4").code).toBe(true);
    expect(valueText("trace_level", "lot", "part").text).toBe("By batch");
    expect(valueText("attrs", {}).text).toBe("");
  });
});

describe("terms", () => {
  it("defines domain words from the glossary, first clause only", () => {
    expect(term("lot")?.def).toMatch(/^A received batch of parts/);
    expect(term("NCR")?.term).toBe("NCR");
    expect(term("tess")?.def).not.toContain(";");
    expect(term("work order")?.term).toBe("Work order");
    expect(term("nonsense")).toBeNull();
  });
});

describe("humanTitle", () => {
  it("titles Felipe's lot by what it is", () => {
    expect(humanTitle("lot", FELIPE_LOT)).toBe("Frame + brackets kit for P3 #0088");
    expect(codeOf("lot", FELIPE_LOT)).toBe("X04R1-E280-6894-0058-00A4");
    expect(humanTitle("part", FELIPE_PART)).toBe("Frame + brackets");
  });
  it("titles serials, orders and commissionings", () => {
    expect(humanTitle("serial", { serial_no: "X04R1-P3-SIM-0064-SA-TESS" })).toBe("TESS sub-assembly for P3 #0064");
    expect(humanTitle("work_order", { wo_number: "WO-X04R1-P3-SIM-0094" })).toBe("Build of P3 #0094");
    expect(humanTitle("commissioning", {}, { serialNo: "P3-QRSIM-0007" })).toBe("Commissioning of P3 #0007");
    expect(humanTitle("document", { title: "Simulated build run report X04R1-P3-SIM-0063" })).toBe("Simulated build run report P3 #0063");
  });
});
