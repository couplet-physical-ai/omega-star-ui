import { describe, expect, it } from "vitest";
import { statusWord } from "../../ui/human";
import { historyLines } from "./data";
import { builtWith, canDo, foldHistory, placeLabel, readJourney, sentences, signalRow, signalRows, unitHistoryTitle, whereabouts, whoWords } from "./words";

// The parts of GET /serials/{id}/journey the page reads, as the server answers for X04R1-P3-SIM-0018.
const journey18 = {
  serial_no: "X04R1-P3-SIM-0018",
  status: "in_deployment",
  status_since: "2026-10-15T20:43:46Z",
  in_transit: null,
  units: [
    { depth: 0, serial_id: "u0", serial_no: "X04R1-P3-SIM-0018", part_number: "X04R1-SIM-P3", part_name: "P3 unit (simulated line)", status: "in_deployment", role: "p3", parent_serial_no: null, installed_at: null },
    { depth: 1, serial_id: "bb", serial_no: "X04R1-P3-SIM-0018-BB", part_number: "X04R1-SIM-P3-BB", part_name: "Black box (P3 core module)", status: "built", role: "black_box", parent_serial_no: "X04R1-P3-SIM-0018", installed_at: "2026-10-15T20:38:47.297Z" },
    { depth: 1, serial_id: "l1", serial_no: "X04R1-P3-SIM-0018-LENS-1", part_number: "X04R1-SIM-P3-LENS", part_name: "Fresnel lens panel", status: "planned", role: "lens_panel", parent_serial_no: "X04R1-P3-SIM-0018", installed_at: "2026-10-15T20:39:22.713Z" },
    { depth: 2, serial_id: "pcu", serial_no: "X04R1-P3-SIM-0018-SA-PCU", part_number: "X", part_name: "PCU power-stage sub-assembly", status: "built", role: "subassembly", parent_serial_no: "X04R1-P3-SIM-0018-BB", installed_at: null },
  ],
  moves: [
    { kind: "ship", from: "X04R1-MFG-SIM-ST-SHIP", to: "Simulated 20 ft container chassis (power block) X04R1-SIM-TRK-CT-03 (pool truck) (X04R1-SIM-TRK-CT-03)", to_kind: "vehicle", reference: "X04R1-SIM-BOL-LV0022", by: "x", at: "2026-10-15T20:40:46Z", valid_to: null },
    { kind: "move", from: "X04R1-SIM-TRK-CT-03", to: "X04R1-SITE-SIM-MIDEAST-01 yard lane 4 (simulated) (X04R1-SIM-MIDEAST-01-LAYDOWN/Y-04)", to_kind: "bin", reference: "SIM-STAGE-X04R1-P3-SIM-0018", by: "x", at: "2026-10-15T20:43:53Z", valid_to: null },
  ],
  deployment: { site: null, installs: [], scans: [], qr: null, logistics: [] },
};

describe("where the unit is", () => {
  it("reads its latest move when it isn't installed: the yard bay it was unloaded to, and the shipment it came on", () => {
    const w = whereabouts({ site: null, slot: null, status: "in_deployment" }, readJourney(journey18));
    expect(w.text).toBe("In the Middle East 01 laydown yard, bay Y-04");
    expect(w.since).toMatch(/^arrived Oct 15, \d\d:\d\d$/);
    expect(w.shipment).toBe("X04R1-SIM-BOL-LV0022");
  });

  it("flags a since-date in the future (a sim clock running ahead), as the Timeline does (R3 P2 9)", () => {
    const site = { name: "Simulated deployment (mideast-deployment-sim/X04R1)", code: "X04R1-SITE-SIM-MIDEAST-01" };
    const ahead = new Date(Date.now() + 40 * 86_400_000).toISOString();
    expect(whereabouts({ site, slot: null, status: "installed" }, readJourney({ ...journey18, status_since: ahead })).future).toBe(true);
    expect(whereabouts({ site, slot: null, status: "installed" }, readJourney(journey18)).future).toBe(false);
  });

  it("says it's on the truck while the last move is a load", () => {
    const j = readJourney({ ...journey18, moves: journey18.moves.slice(0, 1) });
    expect(whereabouts({ site: null, slot: null, status: "in_transit" }, j).text).toBe("On container truck 03, shipment LV0022");
  });

  it("puts an installed unit at its site and slot, and a new one at the factory", () => {
    const w = whereabouts({ site: { name: "P3 QR commissioning bench (sim)", code: "X04R1-SITE-QR-01" }, slot: { name: "P3 QR slot 06", code: "P3-QR-06" }, status: "operating" }, null);
    expect(w.text).toBe("At the P3 QR commissioning bench, slot 6");
    expect(whereabouts({ site: null, slot: null, status: "tested" }, null).text).toBe("At the factory");
    expect(whereabouts({ site: null, slot: null, status: "scrapped" }, null).text).toBe("Location not recorded yet");
  });

  it("names yard bins, gates and sites in words, never their codes", () => {
    expect(placeLabel("X04R1-SITE-SIM-MIDEAST-01 gate (simulated) (X04R1-SIM-MIDEAST-01-GATE)")).toBe("Middle East 01 site gate");
    expect(placeLabel("X04R1-SITE-SIM-MIDEAST-01")).toBe("Middle East 01 site");
  });
});

describe("what it's built with", () => {
  it("lists the as-built tree under the unit, children after their parent, in words", () => {
    const parts = builtWith(readJourney(journey18));
    expect(parts.map((p) => [p.name, p.depth])).toEqual([
      ["Black box", 1],
      ["PCU sub-assembly", 2],
      ["Lens panel 1", 1],
    ]);
    expect(parts[0].part).toBe("Black box (P3 core module)");
    expect(builtWith(null)).toEqual([]);
  });
});

describe("the history in words", () => {
  it("says the sims' freight legs in words, not as codes", () => {
    expect(unitHistoryTitle("ship to X04R1-SIM-MIDEAST-FREIGHT SIM-BOL-X04R1-P3-SIM-0001")).toMatch(/^Shipped to the Middle East freight/);
    expect(unitHistoryTitle("move from X04R1-SIM-MIDEAST-FREIGHT to X04R1-SIM-MIDEAST-01-LAYDOWN SIM-STAGE-X04R1-P3-SIM-0001")).toBe("Moved from the Middle East freight to Middle East 01 laydown yard");
  });

  it("reads the live-demo producer's titles (R3 P1-6) and names a known site by its name", () => {
    expect(unitHistoryTitle("p3.lens_panels_installed 3 count pass")).toBe("Lens panels installed: 3 (passed)");
    expect(unitHistoryTitle("p3.black_box_installed 1 count fail")).toBe("Black box installed: 1 (failed)");
    expect(unitHistoryTitle("install LIVE2-P3-SIM-0001-BB at 10")).toBe("Fitted the black box");
    expect(unitHistoryTitle("install LIVE2-P3-SIM-0001-LENS-1 at 20")).toBe("Fitted lens panel 1");
    expect(unitHistoryTitle("ship from LIVE2-MFG-SIM-ST-SHIP to LIVE2-MFG-SIM-VEH-TRUCK-OUT omega-live/LIVE2:LIVE2-P3-SIM-0001:0107 departs for deployment on Outbound flatbed (vehicle) (simulated)")).toBe(
      "Loaded on the outbound flatbed for deployment",
    );
    const site = { code: "LIVE-SITE-OMEGA-01", name: "Omega live demo site (sim)" };
    expect(unitHistoryTitle("Commissioning opened at LIVE-SITE-OMEGA-01/LIVE2-P3-SLOT-01", [site])).toBe("Commissioning started at the Omega live demo site, slot 1");
    expect(unitHistoryTitle("Linked to EMS sim-omega-live/live2-p3-sim-0001", [site])).toBe("Linked to the site EMS at the Omega live demo site");
  });

  it("humanizes the producers' titles the kit doesn't know yet", () => {
    expect(unitHistoryTitle("EMS link created: site-exodyne-local/p3-x04r1-qr-p3-0006")).toBe("Linked to the site EMS at the local ExoDyne site");
    expect(unitHistoryTitle("Commissioning completed at X04R1-SITE-QR-01/P3-QR-06")).toBe("Commissioning finished at the QR 01 site, slot 6");
    expect(unitHistoryTitle("Status -> in_deployment")).toBe(`Now ${statusWord("serial", "in_deployment").label.toLowerCase()}`);
    expect(unitHistoryTitle("install X04R1-P3-SIM-0018-LENS-3")).toBe("Lens panel 3 fitted");
    expect(unitHistoryTitle("move from X04R1-SIM-TRK-CT-03 to X04R1-SIM-MIDEAST-01-LAYDOWN/Y-04 SIM-STAGE-X04R1-P3-SIM-0018")).toBe(
      "Unloaded from container truck 03 to the Middle East 01 laydown yard, bay Y-04",
    );
    expect(unitHistoryTitle("move from X04R1-MFG-SIM-ST-SHIP to X04R1-MFG-SIM-ST-QA")).not.toMatch(/X04R1/);
  });

  it("folds a same-second enrollment burst into one line, and a station step with its cycle time", () => {
    const at = "2026-10-16T03:58:15Z";
    const rows = [
      ["ems_enroll", "Enrolled in the site EMS at X04R1-SITE-QR-01/P3-QR-06"],
      ["commissioning_completed", "Commissioning completed at X04R1-SITE-QR-01/P3-QR-06"],
      ["ems_online", "EMS marks unit online"],
      ["commission_item", "Checklist EMS-ENROLL pass"],
      ["ems_linked", "Linked to EMS site-exodyne-local/p3-x04r1-qr-p3-0006"],
      ["ems_link_created", "EMS link created: site-exodyne-local/p3-x04r1-qr-p3-0006"],
    ].map(([kind, title], i) => ({ at, kind, title, ref: { kind, id: `r${i}`, code: "", title: "" } }));
    const steps = [
      { at: "2026-10-15T20:41:43Z", kind: "measurement", title: "station_cycle_time 73.737 s", ref: { kind: "m", id: "m1", code: "", title: "" } },
      { at: "2026-10-15T20:41:43Z", kind: "step", title: "station/ship pass", ref: { kind: "s", id: "s1", code: "", title: "" } },
    ];
    const folded = foldHistory(historyLines([...rows, ...steps], new Map()));
    expect(folded.map((l) => l.text)).toEqual(["Enrolled in the site EMS and online now; commissioning finished", "Shipping station passed (74 s)"]);
    expect(folded[0].more).toContain("Linked to the site EMS at the local ExoDyne site");
    expect(folded[0].more).not.toContain("Enrolled in the site EMS and online now; commissioning finished");
  });

  it("links the shipment a line mentions, and names agents in words", () => {
    const [l] = historyLines([{ at: "t", kind: "shipped", title: "ship from X04R1-MFG-SIM-ST-SHIP to X04R1-SIM-TRK-CT-03 X04R1-SIM-BOL-LV0022", ref: { kind: "ship", id: "x", code: "", title: "" } }], new Map());
    expect(l.text).toBe("Loaded on container truck 03, shipment LV0022");
    expect(l.shipment).toBe("X04R1-SIM-BOL-LV0022");
    expect(whoWords("is-deployment-sim")).toBe("Deployment simulation");
    expect(whoWords("an agent")).toBeNull();
    expect(whoWords("operator")).toBe("An operator");
    const same = (source: "omegastar" | "ems", at: string) => ({ id: `${source}${at}`, at, source, text: "Now operating" }) as never;
    expect(foldHistory([same("ems", "2026-10-16T14:29:48Z"), same("omegastar", "2026-10-16T14:29:50Z"), same("omegastar", "2026-10-16T16:00:00Z")])).toHaveLength(2);
  });
});

describe("controller signals and sentences", () => {
  it("decodes enums and puts units on values, dropping the engine's duplicate power", () => {
    expect(signalRow("PCU Engine Control State", "PCU_Engine_ControlState", 5)).toEqual({ name: "Engine state", value: "running", raw: "PCU_Engine_ControlState" });
    expect(signalRow("PCU Engine Power W", "PCU_Engine_Power_W", 17700).value).toBe("17.7 kW");
    expect(signalRow("PCU Engine Head Temp Control C", "PCU_Engine_HeadTemp_Control_C", 655)).toMatchObject({ name: "Engine head temperature", value: "655 °C" });
    expect(signalRow("E-stop pressed", "e_stop_button_state", false).value).toBe("not pressed");
    expect(signalRow("Storage charge (%)", "perf_tess_soc_pct", 63.2)).toMatchObject({ name: "Storage charge", value: "63.2 %" });
    const rows = signalRows([
      ["PCU Engine Power W", "PCU_Engine_Power_W", 17700],
      ["Engine electric power", "engine_electric_power", 17.7],
    ]);
    expect(rows.map((r) => r.raw)).toEqual(["PCU_Engine_Power_W"]);
  });

  it("joins fragments into sentences, one period each", () => {
    expect(sentences("under automatic control", "Charging because the site has 12 kW of surplus", null, "")).toBe(
      "Under automatic control. Charging because the site has 12 kW of surplus.",
    );
    expect(sentences("Done.")).toBe("Done.");
    expect(canDo(["estop", "nebula_set_optical_intent"])).toEqual(["emergency stop", "point or stow the hives"]);
  });
});
