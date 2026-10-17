// R4a-01 / R4a-04 / R5 F9: an open unit is found by its code, units tell their series apart, and
// record rows that read the same fold into one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { distinctUnit, knownCode, rememberCode, resetRecordCodes } from "./recordCodes";
import { tabTitleFor } from "./tabTitle";
import { foldRecords, type Command } from "./Palette";
import type { Tab } from "../omega";

afterEach(() => resetRecordCodes());

const serialTab = (id: string, title: string): Tab => ({ id: `t-${id}`, page: { kind: "os.entity", params: { type: "serial", id } }, title, parent: null, createdAt: "", lastSeen: "" });

describe("units by series", () => {
  it("names the run or bench a unit belongs to; each run, bench and site line", () => {
    expect(distinctUnit("X04R1-QR-P3-0006")).toBe("P3 #0006 · QR bench");
    expect(distinctUnit("P3-QRSIM-0001")).toBe("P3 #0001 · QR rehearsal");
    expect(distinctUnit("LIVE2-P3-SIM-0001")).toBe("P3 #0001 · Live demo 2");
    expect(distinctUnit("X04R1-P3-SIM-0094")).toBe("P3 #0094 · Middle East");
    expect(distinctUnit("FRAME-BRKT-01")).toBe("");
  });

  it("a unit tab carries its code (learned on open), so ⌘K finds it by the scanned code", () => {
    const tab = serialTab("u-6", "P3 #0006");
    expect(tabTitleFor(tab).code).toBe("");
    rememberCode("serial", "u-6", "X04R1-QR-P3-0006");
    expect(knownCode("serial", "u-6")).toBe("X04R1-QR-P3-0006");
    expect(tabTitleFor(tab)).toMatchObject({ title: "P3 #0006 · QR bench", code: "X04R1-QR-P3-0006" });
    // An old tab still titled with the code reads the same, without having learned anything.
    expect(tabTitleFor(serialTab("u-7", "LIVE2-P3-SIM-0001"))).toMatchObject({ title: "P3 #0001 · Live demo 2", code: "LIVE2-P3-SIM-0001" });
  });

  it("ignores what isn't a code", () => {
    rememberCode("serial", "u-8", "hello there");
    expect(knownCode("serial", "u-8")).toBe("");
  });
});

describe("record rows", () => {
  const row = (id: string, title: string, type = "part"): Command => ({ id: `rec:${type}:${id}`, title, group: "Records", icon: "box", run: vi.fn() });

  it("fold rows that read the same into one that opens the finder; rows with every typed word come first", () => {
    const finder = vi.fn();
    const out = foldRecords([row("a", "Frame"), row("b", "Frame + brackets kit"), row("c", "Frame"), row("d", "Frame"), row("e", "Frame", "lot")], "frame kit", finder);
    expect(out.map((c) => c.title)).toEqual(["Frame + brackets kit", "Frame", "Frame"]);
    expect(out[1]).toMatchObject({ hint: "3 part numbers ›", id: "rec:part:same:Frame" });
    out[1].run();
    expect(finder).toHaveBeenCalledWith("part");
    expect(out[2].id).toBe("rec:lot:e");
  });

  it("an exact code match stays first", () => {
    const out = foldRecords([row("x", "P3 #0006", "serial"), row("a", "Frame kit"), row("b", "Frame kit")], "frame kit", vi.fn(), true);
    expect(out[0].id).toBe("rec:serial:x");
    expect(out).toHaveLength(2);
  });
});
