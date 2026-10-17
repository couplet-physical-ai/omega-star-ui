import { describe, expect, it } from "vitest";
import {
  appWhere, boardLabel, boardSpace, checkLabel, emsSiteName, machineLabel, pageBlurb, serialOfWo, siteName, unitName, withoutSimTail,
} from "./words";

describe("sites in words", () => {
  it("drops the simulation tail; the Sim chip says it once", () => {
    expect(withoutSimTail("Marfa West candidate parcel (simulated site prep)")).toBe("Marfa West candidate parcel");
    expect(withoutSimTail("Middle East deployment site (sim)")).toBe("Middle East deployment site");
    expect(withoutSimTail("Crane pad (mideast-deployment-sim/X04R1)")).toBe("Crane pad");
    expect(withoutSimTail("Inverter (DC side)")).toBe("Inverter (DC side)");
    expect(withoutSimTail("(sim)")).toBe("(sim)");
  });
  it("names a site by its name, a simulation's site by the simulation, else its code explained", () => {
    expect(siteName({ name: "Austin Lighthouse - Nucleus", code: "SITE-AUS" })).toBe("Austin Lighthouse – Nucleus"); // the kit's one name and dash (R5 F2)
    expect(siteName({ name: "Marfa West candidate parcel (simulated site prep)", code: "X04R1-SITE-SIM-MARFAW-01" })).toBe("Marfa West candidate parcel");
    expect(siteName(null)).toBe("");
    expect(siteName({ name: "", code: "" })).toBe("");
  });
  it("names a site EMS by the site that points at it, else says what the id is", () => {
    const sites = [{ ems_site_id: "site-mideast", name: "Middle East deployment site (sim)", code: "SITE-SIM-MIDEAST-01" }];
    expect(emsSiteName("site-mideast", sites)).toBe("Middle East deployment site EMS");
    expect(emsSiteName("site-exodyne-local")).toBe("the local ExoDyne site EMS");
    expect(emsSiteName("SIM-EMU-marfa-main")).toBe("Marfa EMS (simulated)");
    expect(emsSiteName("site-0057")).toBe("an unnamed site EMS");
  });
});

describe("units, checks and work orders", () => {
  it("names a unit the way people say it", () => {
    expect(unitName("X04R1-P3-SIM-0094")).toBe("P3 #0094");
    expect(unitName("SN-REAL-7")).toBe("SN-REAL-7");
    expect(unitName(null)).toBe("");
    expect(serialOfWo("WO-X04R1-P3-SIM-0094")).toBe("X04R1-P3-SIM-0094");
    expect(serialOfWo("BUILD-1")).toBeNull();
  });
  it("says checklist codes in words, with or without the SIM- prefix, keeping acronyms", () => {
    expect(checkLabel("SAFETY-ESTOP")).toBe("E-stop safety");
    expect(checkLabel("SIM-SAFETY-ESTOP")).toBe("E-stop safety");
    expect(checkLabel("ems_online")).toBe("Online in EMS");
    expect(checkLabel("GPS-FIX")).toBe("GPS position");
    expect(checkLabel("PCU-SELFTEST")).toBe("PCU selftest");
  });
  it("names a machine in a few words from its description", () => {
    expect(machineLabel({ name: "go2", description: "Unitree Go2 Pro robot dog (warehouse), on loan" })).toBe("Unitree Go2 Pro robot dog");
    expect(machineLabel({ name: "dodo-sim-2", description: "" })).toBe("dodo-sim-2");
    expect(machineLabel({ name: "x", description: "ab" })).toBe("x");
  });
});

describe("Tuesday boards", () => {
  it("maps only unambiguous boards to a space; software boards belong to none", () => {
    expect(boardSpace("Purchasing")).toBe("procurement");
    expect(boardSpace("[I] O&M")).toBe("operations");
    expect(boardSpace("Site commissioning")).toBe("deployment");
    expect(boardSpace("R&D")).toBe("rnd");
    expect(boardSpace("[I] Internal Tools")).toBeNull();
    expect(boardSpace("[I] Product SW")).toBeNull();
    expect(boardSpace(null)).toBeNull();
    expect(boardLabel("[I] Exowatt Foundry")).toBe("Exowatt Foundry");
  });
});

describe("pages and apps", () => {
  it("gives each page a few words, else its description's first clause", () => {
    expect(pageBlurb({ kind: "cad.viewer", blurb: "Open and measure 3D models", description: "A long agent-facing description." })).toBe("Open and measure 3D models");
    expect(pageBlurb({ kind: "x", blurb: "Mine" })).toBe("Mine");
    expect(pageBlurb({ kind: "x", description: "Short one. And more." })).toBe("Short one");
    expect(pageBlurb({ kind: "x", description: "one two three four five six seven eight nine ten" })).toBe("one two three four five six seven eight…");
  });
  it("says where an app lives in a word", () => {
    expect(appWhere("https://bingo.apps.exowatt.com/")).toBe("Exowatt app");
    expect(appWhere("https://omegastar.exowatt.com/x")).toBe("Omega Star");
    expect(appWhere("https://github.com/Exowatt-Labs/x")).toBe("GitHub");
    expect(appWhere("https://proxmox.docs.exowatt.com")).toBe("Exowatt site");
    expect(appWhere("https://example.org")).toBe("External site");
    expect(appWhere("not a url")).toBe("Link");
  });
});
