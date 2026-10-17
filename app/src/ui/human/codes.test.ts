import { describe, expect, it } from "vitest";
import { cleanLabel, explainCode, looksLikeCode, measureLabel, parseSimNote, scenarioInfo, shortenCodes, stepLabel, stepParts } from "./codes";
import { LOTS, SERIALS } from "./__tests__/prodSamples";

describe("explainCode: Felipe's lot page", () => {
  it("reads the lot code as the kit and the unit it was packed for", () => {
    const c = explainCode("X04R1-E280-6894-0058-00A4")!;
    expect(c).toMatchObject({ kind: "lot", short: "Frame + brackets kit · P3 #0088", isSim: true, unit: "0088", run: "X04R1" });
    expect(c.explain).toContain("frame + brackets kit case packed for P3 #0088");
    expect(c.explain).toContain("simulated RFID tag");
  });
  it("decodes the hex case number (0058 is unit 88, 005E is 94)", () => {
    expect(explainCode("X04R1-E280-6894-005E-00A0")?.short).toBe("PCU power-stage kit · P3 #0094");
  });
  it("reads the RFID tag, case key, part number and sim note", () => {
    expect(explainCode("E280-6894-0058-00A4")).toMatchObject({ kind: "rfid", unit: "0088", isSim: true });
    expect(explainCode("X04R1-P3-SIM-0088/frame-kit")).toMatchObject({ kind: "case", short: "Frame + brackets kit for P3 #0088" });
    expect(explainCode("X04R1-SIM-FRAME-KIT")).toMatchObject({ kind: "part", short: "Frame + brackets kit (sim)", isSim: true });
    expect(explainCode("sim mideast-deployment-sim/X04R1:X04R1-P3-SIM-0088:0052")).toMatchObject({ kind: "sim_step", short: "Simulation step 52 · P3 #0088", isSim: true });
    expect(explainCode("is-manufacturing-sim")).toMatchObject({ kind: "scenario", short: "Manufacturing simulation" });
    expect(explainCode("01a05bfb-7000-7b0e-b4b9-7717cd953847")).toMatchObject({ kind: "uuid", short: "ID …953847" });
  });
});

describe("explainCode: every production lot code", () => {
  it.each(LOTS)("$lot_code names the unit its case was packed for", (l) => {
    const c = explainCode(l.lot_code)!;
    expect(c.kind).toBe("lot");
    const serial = (l.case ?? l.for_serial ?? "").split("/")[0];
    const unit = explainCode(serial)?.unit;
    expect(unit).toBeTruthy();
    expect(c.unit).toBe(unit);
    expect(c.isSim).toBe(true);
  });
});

describe("explainCode: serials, orders, sites, shipments", () => {
  it.each(SERIALS)("%s is a serial", (s) => {
    const c = explainCode(s)!;
    expect(c.kind).toBe("serial");
    expect(c.short).toMatch(/P3 #\d{4}/);
    expect(c.isSim).toBe(true);
  });
  it("names sub-assemblies", () => {
    expect(explainCode("X04R1-P3-SIM-0007-SA-TESS")?.short).toBe("TESS sub-assembly · P3 #0007");
    expect(explainCode("X04R1-P3-SIM-0006-BB")?.short).toBe("Black box · P3 #0006");
    expect(explainCode("X04R1-P3-SIM-0001-LENS-3")?.short).toBe("Lens panel 3 · P3 #0001");
  });
  it.each([
    ["WO-X04R1-P3-SIM-0094", "work_order", "Build of P3 #0094"],
    ["X04R1-SITE-SIM-MIDEAST-01", "site", "Middle East 01 site (sim)"],
    ["X04R1-SIM-BOL-LV0017", "shipment", "Shipment LV0017"],
    ["X04R1-SIM-TRK-FB-04", "vehicle", "Flatbed truck 04"],
    ["exowatt://p3-v0-5-1-20261015-P3-QRSIM-0008", "qr", "QR label · P3 #0008"],
    ["X04R1-MFG-SIM-ST-RFID", "location", "RFID check station"],
    ["B32-R5-C7", "position", "Block 32, row 5, spot 7"],
    ["X04R1-SP-POND-B", "fault", "Pond B (site prep)"],
    ["p3-p3-qrsim-0008", "ems", "EMS ID · P3 #0008"],
    ["Omega Star (mac-mini)#e2eb58d2", "agent", "Omega Star app on mac-mini"],
    ["LIVE3-P3-SIM-0001 @ LIVE3-P3-SLOT-01", "installed", "P3 #0001 at slot 1"],
    ["X04R1-P3-SIM-0064 station/inbound", "step", "Inbound station · P3 #0064"],
    ["CWT10161010-SIM-FLUID-KIT rev A", "revision", "Manifold + fittings kit · rev A"],
    ["SIM-BOL-X04R1-P3-SIM-0006", "shipment", "Shipment of P3 #0006"],
    ["P3-QRSIM-KIT-TESS", "part", "TESS thermal-core kit (sim)"],
  ])("%s → %s “%s”", (code, kind, short) => {
    expect(explainCode(code)).toMatchObject({ kind, short });
  });
  it("falls back to the glossary's patterns", () => {
    expect(explainCode("run:unit:bx0:by0:r0:c5:Hive-1:power")?.short).toBe("Cable run ID");
  });
});

describe("explainCode never throws and says null for prose", () => {
  it.each([null, undefined, 42, {}, [], "", "   ", "hello world", "X04R1", "Frame + brackets", "a".repeat(500)])("%s", (v) => {
    expect(() => explainCode(v)).not.toThrow();
    expect(explainCode(v)).toBeNull();
  });
  it("survives random input", () => {
    const chars = "AZaz09-_/:#@ .E280";
    for (let i = 0; i < 2000; i++) {
      const s = Array.from({ length: 1 + (i % 40) }, (_, j) => chars[(i * 7 + j * 13) % chars.length]).join("");
      expect(() => explainCode(s)).not.toThrow();
    }
  });
});

describe("scenarioInfo, looksLikeCode, shortenCodes", () => {
  it("names scenarios and keeps the run", () => {
    expect(scenarioInfo("mideast-deployment-sim/X04R1")).toMatchObject({ name: "Middle East deployment simulation", run: "X04R1" });
    expect(scenarioInfo("p3-qr-sim")?.name).toBe("P3 QR commissioning simulation");
    expect(scenarioInfo("heartbeat-dodo-sim-3")).toBeNull();
  });
  it("tells codes from words", () => {
    expect(looksLikeCode("X04R1-E280-6894-0058-00A4")).toBe(true);
    expect(looksLikeCode("simulated inbound truck")).toBe(false);
  });
  it("replaces codes inside sentences", () => {
    expect(shortenCodes("X04R1-SIM-BOL-LV0017 departs on X04R1-SIM-TRK-FB-04")).toBe("Shipment LV0017 departs on Flatbed truck 04");
    expect(shortenCodes("Simulated build run report X04R1-P3-SIM-0063")).toBe("Simulated build run report P3 #0063");
  });
});

describe("build steps and producer notes (production step-executions)", () => {
  it.each([
    ["station/rfid", "RFID check station"],
    ["station/p3", "P3 final assembly station"],
    ["station/subassembly", "Sub-assembly station"],
    ["build/sa-pcu/5", "Build PCU sub-assembly · step 5"],
    ["build/blackbox/5", "Build black box · step 5"],
    ["build/hive-lens", "Fit Hive lens panels"],
    ["build/tess-core", "Build TESS thermal core"],
    ["test/eol", "End-of-line test"],
    ["test/p3/qa", "P3 quality check"],
  ])("%s → %s", (code, label) => expect(stepLabel(code)).toBe(label));
  it("reads the crew/actor grammar", () => {
    const n = parseSimNote("simulated; crew: Technician A (technician); actor=tech_a; mideast-deployment-sim/X04R1:X04R1-P3-SIM-0096:0072")!;
    expect(n).toMatchObject({ short: "Technician A (simulated)", actor: "Technician A", unit: "P3 #0096", step: 72, scenario: "mideast-deployment-sim/X04R1" });
    const line = parseSimNote("simulated; crew: DEXI-5 drone (RFID) (robot); materials: X04R1-SIM-PCU-KIT lot X04R1-E280-6894-0060-00A0, X04R1-SIM-HARNESS lot X04R1-E280-6894-0060-00A1; actor=line; mideast-deployment-sim/X04R1:X04R1-P3-SIM-0096:0025")!;
    expect(line.short).toBe("DEXI-5 drone (RFID) (simulated)");
    expect(line.materials).toEqual(["X04R1-E280-6894-0060-00A0", "X04R1-E280-6894-0060-00A1"]);
  });
  it("reads the free-text grammar and the short sim note", () => {
    expect(parseSimNote("simulated (omega-demo/QRSIM-0001); Fresnel lens panels fitted at ST-HIVE-1")?.short).toMatch(/^Fresnel lens panels fitted at .+ \(simulated\)$/);
    expect(parseSimNote("sim mideast-deployment-sim/X04R1:X04R1-P3-SIM-0088:0052")?.short).toBe("Simulation step 52 · P3 #0088 (simulated)");
    expect(parseSimNote("p3_commission seed")).toBeNull();
  });
  it("shortens fingerprints", () => {
    expect(explainCode("sha256:" + "a".repeat(64))?.short).toBe("Fingerprint aaaaaaaa");
    expect(explainCode("SIM-BOS-368aa" + "0".repeat(59) + "-0")?.short).toBe("SIM-BOS-368aa0…-0");
  });
});

describe("kit v2 codes", () => {
  it("reads receiving codes, bare yard lanes, robots without a sim tag, and the harness case", () => {
    expect(explainCode("LAYDOWN/Y-01")?.short).toBe("Laydown yard, bay Y-01");
    expect(explainCode("X04R1-SIM-LAYDOWN/Y-01")).toMatchObject({ short: "Laydown yard, bay Y-01 (sim)", isSim: true, run: "X04R1" });
    expect(explainCode("ASN-X04R1-0001")).toMatchObject({ kind: "shipment", short: "Shipping notice 0001", run: "X04R1" });
    expect(explainCode("pallet-0007")?.short).toBe("Pallet 7");
    expect(explainCode("ASN-20261016-0007")).toMatchObject({ short: "Shipping notice 20261016-0007", isSim: false });
    expect(explainCode("LAYDOWN/Y-01")?.explain).toBe("Laydown yard, bay Y-01.");
    expect(explainCode("X04R1-VEH-GO2")?.short).toBe("Go2 robot dog");
    expect(explainCode("X04R1-P3-SIM-0094/harness")?.short).toBe("Wiring harness for P3 #0094");
    expect(explainCode("X04R1-P3-SIM-0094/tess")?.explain).toBe("The case the TESS thermal-core kit for P3 #0094 was packed in.");
  });
  it("reads yard bins, gates, short site handles and site slots", () => {
    expect(explainCode("X04R1-SIM-MIDEAST-01-LAYDOWN/Y-04")).toMatchObject({ kind: "location", short: "Middle East 01 laydown yard, bay Y-04 (sim)", isSim: true, run: "X04R1" });
    expect(explainCode("X04R1-SIM-MIDEAST-01-GATE")?.short).toBe("Middle East 01 site gate (sim)");
    expect(explainCode("X04R1-SITE-CT")?.short).toBe("CT site");
    expect(explainCode("X04R1-SITE-SIM-MIDEAST-01/B00-R0-C4")).toMatchObject({ kind: "position", short: "Middle East 01 site, block 0, row 0, spot 4 (sim)" });
    expect(explainCode("LIVE-SITE-OMEGA-01/HIVE-4")?.short).toBe("Omega 01 site, Hive 4 (sim)");
  });
  it("names modeled vehicles by what they are", () => {
    expect(explainCode("X04R1-VEH-GO2-SIM")).toMatchObject({ short: "Go2 robot dog (sim)", isSim: true, run: "X04R1" });
    expect(explainCode("X04R1-VEH-DEXI-5-SIM")?.short).toBe("DEXI-5 drone (sim)");
  });
  it("names slots, Hive positions, EMS ids of live units and sim logs", () => {
    expect(explainCode("LIVE3-P3-SLOT-01")).toMatchObject({ kind: "position", short: "Slot 1", run: "LIVE3" });
    expect(explainCode("P3-QR-06")).toMatchObject({ kind: "position", short: "Slot 6", isSim: true });
    expect(explainCode("B00-R0-C4/HIVE-4")).toMatchObject({ kind: "position", short: "Block 0, row 0, spot 4, Hive 4" });
    expect(explainCode("B00")).toMatchObject({ kind: "position", short: "Block 0" });
    expect(explainCode("B00-R1")).toMatchObject({ kind: "position", short: "Block 0, row 1" });
    expect(explainCode("live3-p3-sim-0001")).toMatchObject({ kind: "ems", short: "EMS ID · P3 #0001", isSim: true });
    expect(explainCode("X04R1-P3-SIM-0096-sim-run.ndjson")).toMatchObject({ short: "Simulation log for P3 #0096", isSim: true });
    expect(explainCode("heartbeat-dodo-sim-3")).toMatchObject({ kind: "agent", short: "Heartbeat for Warehouse robot sim 3", isSim: true });
  });
  it("reads every step code the production sims write", () => {
    expect(stepLabel("install/lens-3")).toBe("Fit lens panel 3");
    expect(stepLabel("install/bb")).toBe("Fit black box");
    expect(stepLabel("install/sa-pcu")).toBe("Fit PCU sub-assembly");
    expect(stepLabel("test/blackbox/inspect")).toBe("Black box inspection");
    expect(stepParts("build/sa-tess/4")).toMatchObject({ type: "build", what: "TESS sub-assembly", n: 4 });
    expect(stepParts("install/lens-2")).toMatchObject({ type: "install", what: "lens panel 2" });
    expect(explainCode("X04R1-P3-SIM-0094 build/sa-harness/2")).toMatchObject({ kind: "step", of: "P3 #0094", step: "build/sa-harness/2" });
  });
  it("names fault codes", () => {
    expect(explainCode("HIVE-DT-HIGH")).toMatchObject({ kind: "fault", short: "Hive running too hot" });
    expect(explainCode("LENS-CRACK")).toMatchObject({ kind: "fault", short: "Cracked lens" });
  });
  it("names measurements", () => {
    expect(measureLabel("station_cycle_time")).toBe("Station cycle time");
    expect(measureLabel("p3.black_box_installed")).toBe("Black box fitted");
    expect(measureLabel("X04R1.sim4.terraform.cells_within_tol_pct")).toBe("Terraform: cells within tolerance");
    expect(explainCode("X04R1-P3-SIM-0097 bb.enclosure_panels_closed")).toMatchObject({ kind: "measurement", short: "Black box panels closed · P3 #0097" });
  });
  it("cleans producer tags out of names", () => {
    expect(cleanLabel("Bill of lading BOL-LIVE3-0001 (simulated)")).toBe("Bill of lading BOL-LIVE3-0001");
    expect(cleanLabel("Sim 4 · trenches, terraform and cables (integrated run) (simulated, sha256:a44d87895eb4e1f3) [scenario mideast-deploymen")).toBe("Sim 4 · trenches, terraform and cables (integrated run)");
    expect(cleanLabel("Frame kit")).toBe("Frame kit");
  });
});
