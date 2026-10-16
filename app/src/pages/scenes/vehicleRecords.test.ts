import { describe, expect, it } from "vitest";
import { OsError } from "../../omega/data";
import { parseVehicle, siteVehicles } from "./vehicleRecords";
import { SITE, uuid } from "./testScenes";

export const vehicleRow = (n: number, status = "available", site: string | null = SITE) => ({
  id: uuid(700 + n), code: `X04R1-VEH-${n}`, name: `robot ${n} (simulated)`, kind: "drone", status, site_id: site,
  status_since: "2026-10-15T22:38:54.500Z", attrs: { simulated: true, scenario: "mideast-deployment-sim/X04R1" },
  created_at: "2026-10-16T14:00:00Z", updated_at: "2026-10-16T14:00:00Z",
});
export const eventRow = (n: number, vehicle: number, status: string, at: string) => ({
  id: uuid(760 + n), vehicle_id: uuid(700 + vehicle), site_id: SITE, status, purpose: status === "in_use" ? "survey" : null,
  occurred_at: at, evidence_document_id: uuid(900), note: null, person_id: null, agent_id: uuid(1), created_at: at,
});
const signal = new AbortController().signal;

describe("native vehicles", () => {
  it("reads this site's vehicles and their events newest first", async () => {
    const calls: unknown[] = [];
    const found = await siteVehicles(SITE, signal, async (path, query) => {
      calls.push([path, query]);
      return path === "/vehicles" ? { items: [vehicleRow(1), vehicleRow(2, "in_use"), { id: "bad" }], next_cursor: null }
        : { items: [eventRow(1, 1, "in_use", "2026-10-15T22:37:02Z"), eventRow(2, 1, "available", "2026-10-15T22:38:54.5Z"),
          eventRow(3, 9, "in_use", "2026-10-15T23:00:00Z")], next_cursor: null };
    });
    expect(calls).toEqual([["/vehicles", { site_id: SITE, limit: 200 }], ["/vehicle-events", { site_id: SITE, limit: 200 }]]);
    if (!found.supported) throw new Error("expected support");
    expect(found.vehicles.map((v) => [v.code, v.status, v.simulated])).toEqual([["X04R1-VEH-1", "available", true], ["X04R1-VEH-2", "in_use", true]]);
    expect(found.events.map((e) => e.status)).toEqual(["available", "in_use"]);
    expect(found.refused).toBe(1);
  });

  it("treats a missing route as unsupported but surfaces other failures", async () => {
    await expect(siteVehicles(SITE, signal, async () => { throw new OsError("no route", 404, "not_found"); }))
      .resolves.toEqual({ supported: false });
    await expect(siteVehicles(SITE, signal, async () => null)).resolves.toEqual({ supported: false });
    await expect(siteVehicles(SITE, signal, async () => { throw new OsError("Sign in again", 401); })).rejects.toThrow("Sign in again");
  });

  it("refuses unknown statuses and vehicles bound elsewhere", () => {
    expect(parseVehicle(vehicleRow(1, "flying"))).toBeNull();
    expect(parseVehicle({ ...vehicleRow(1), status_since: "soon" })).toBeNull();
    expect(parseVehicle(vehicleRow(1, "retired", null))?.siteId).toBeNull();
  });
});
