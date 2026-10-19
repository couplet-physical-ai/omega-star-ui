import { describe, expect, it } from "vitest";
import { emsSiteName, serialOfWo, siteName, unitName, withoutSimTail } from "./words";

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

describe("units and work orders", () => {
  it("names a unit the way people say it", () => {
    expect(unitName("X04R1-P3-SIM-0094")).toBe("P3 #0094");
    expect(unitName("SN-REAL-7")).toBe("SN-REAL-7");
    expect(unitName(null)).toBe("");
    expect(serialOfWo("WO-X04R1-P3-SIM-0094")).toBe("X04R1-P3-SIM-0094");
    expect(serialOfWo("BUILD-1")).toBeNull();
  });
});
