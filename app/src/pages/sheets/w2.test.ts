// Wave 2 (sheets): runs in words, a run group's rows, and assembly picker labels.
import { describe, expect, it } from "vitest";
import type { Location, Part, PartRevision, WorkOrder } from "../../omega/data";
import { runWords, siteLabel } from "./live/places";
import { runLabel } from "./inventory/model";
import { unitTitle } from "./mfg/build";
import { assemblyLabels, type Assembly, type WoRow } from "./mfg/model";

const site = (code: string, name: string) => ({ id: code, code, name, parent_id: null }) as unknown as Location;
const part = (id: string, part_number: string, name: string) => ({ id, part_number, name }) as unknown as Part;
const rev = (id: string, r: string, created_at = "2026-10-01T00:00:00Z") => ({ id, rev: r, created_at }) as unknown as PartRevision;
const asm = (p: Part, r: PartRevision) => ({ part: p, rev: r }) as unknown as Assembly;
const wo = (wo_number: string): WoRow => ({ key: wo_number, wo: { wo_number } as unknown as WorkOrder, rev: null, part: null, station: null, text: "" });

describe("runs in words", () => {
  it("names a run as the unit names do, never its code", () => {
    expect(runWords("LIVE0")).toBe("Live demo 0");
    expect(runWords("X04R1")).toBe("Middle East");
    expect(runWords("")).toBe("");
    expect(runLabel(part("p", "LIVE3-SIM-P3", "P3 unit"))).toBe("Live demo 3");
  });

  it("a site's label drops 'Simulated' (the Sim badge says it) and its run code", () => {
    const label = siteLabel(site("LIVE0-SITE", "Simulated P3 line"));
    expect(label).toBe("P3 line · Live demo 0");
    expect(siteLabel(site("WH-A", "Hondo warehouse A"))).toBe("Hondo warehouse A");
  });
});

describe("a work order inside its run group", () => {
  it("says only its run under 'Live demo', the run in full elsewhere", () => {
    const r = wo("WO-LIVE6-P3-SIM-0001");
    const full = unitTitle(r, true);
    expect(full).toMatch(/^P3 #0001 · Live demo 6$/);
    expect(unitTitle(r, true, "Live demo")).toBe("Run 6 · P3 #0001");
    expect(unitTitle(r, false, "Live demo")).toBe("P3 #0001");
  });
});

describe("assembly picker labels", () => {
  it("tells same-named assemblies apart by run in words, then by version, oldest first", () => {
    const p3a = part("a", "LIVE4-SIM-P3", "P3 unit");
    const p3b = part("b", "CWT10161010-SIM-P3", "P3 unit");
    const kit = part("k", "KIT-1", "Site kit");
    const labels = assemblyLabels([
      asm(p3a, rev("r1", "A")),
      asm(p3b, rev("r2", "A")),
      asm(kit, rev("r3", "SIM-b1e0b763", "2026-10-02T00:00:00Z")),
      asm(kit, rev("r4", "SIM-5b74ca17", "2026-10-01T00:00:00Z")),
    ]);
    expect(labels.get("r1")).toBe("P3 unit · rev A · Live demo 4");
    expect(labels.get("r2")).toBe("P3 unit · rev A · Test run");
    expect(labels.get("r4")).toBe("Site kit · version 1");
    expect(labels.get("r3")).toBe("Site kit · version 2");
    expect([...labels.values()].join(" ")).not.toMatch(/LIVE|CWT|SIM-/);
  });
});
