import { describe, expect, it } from "vitest";
import type { Commissioning, Fault, FunctionalLocation, InstalledAsset, Site } from "../../../omega/data";
import { firstBursts, spanWords, type WorkItem } from "../records/people";
import { nbspPosition, shortDay } from "../records/text";
import { connLede, routePath } from "./connection";
import { docLede } from "./document";
import { faultLede } from "./fault";
import { ncrLede } from "./ncr";
import { isTestAccount, personLede } from "./person";
import { countsOf, locationFact, unitRows } from "./site";

const site = (over: Partial<Site> = {}) => ({ id: "s1", name: "Simulated deployment (mideast-deployment-sim/X04R1)", status: "constructing", attrs: { simulated: true, scenario: "mideast-deployment-sim/X04R1" }, lat: 30.319, lon: -104.096, address: "simulated site: no real location", ...over }) as unknown as Site;
const fl = (id: string, kind: string, code = id) => ({ id, kind, code, site_id: "s1" }) as unknown as FunctionalLocation;
const asset = (id: string, serial: string, flId: string, from: string, to: string | null = null) => ({ id, serial_id: serial, functional_location_id: flId, site_id: "s1", valid_from: from, valid_to: to }) as unknown as InstalledAsset;
const cx = (id: string, serial: string, status: string, at: string, flId = "") => ({ id, serial_id: serial, status, completed_at: status === "complete" ? at : null, created_at: at, updated_at: at, functional_location_id: flId, checklist: [{ status: "pass" }, { status: "pass" }] }) as unknown as Commissioning;

describe("site", () => {
  it("counts units, not commissioning runs", () => {
    const c = countsOf(site(), {
      fls: [fl("a", "slot"), fl("b", "slot"), fl("r", "cable_run")],
      assets: [asset("i1", "u1", "a", "2026-10-01"), asset("i2", "u2", "b", "2026-10-01"), asset("i0", "u3", "b", "2026-09-01", "2026-09-20")],
      cx: [cx("c1", "u1", "complete", "2026-10-02"), cx("c2", "u1", "complete", "2026-10-03"), cx("c3", "u2", "in_progress", "2026-10-03"), cx("c4", "u3", "complete", "2026-09-10")],
      faults: [{ status: "open" }, { status: "closed" }] as unknown as Fault[],
    });
    expect(c).toMatchObject({ positions: 2, installed: 2, commissioned: 1, openFaults: 1, simulated: true, scenario: "mideast-deployment-sim/X04R1" });
  });
  it("lists one row per unit, by position, with its latest run", () => {
    const code = (id: string | null | undefined) => ({ a: "B00-R0-C10", b: "B00-R0-C2" })[id as "a" | "b"] ?? "";
    const rows = unitRows(
      [asset("i1", "u1", "a", "2026-10-01"), asset("i2", "u2", "b", "2026-10-01")],
      [cx("c1", "u1", "complete", "2026-10-02"), cx("c2", "u1", "complete", "2026-10-05"), cx("c9", "u9", "complete", "2026-10-05", "a")],
      code,
    );
    expect(rows.map((r) => [r.serialId, r.posCode, r.latest?.id ?? null, r.earlier])).toEqual([
      ["u2", "B00-R0-C2", null, 0],
      ["u1", "B00-R0-C10", "c2", 1],
      ["u9", "B00-R0-C10", "c9", 0],
    ]);
    expect(rows[2].installed).toBeNull();
  });
  it("says a made-up site's coordinates are borrowed", () => {
    const twin = { id: "m", name: "Marfa West candidate parcel (simulated site prep)", lat: 30.319, lon: -104.096, address: "south of US-90" };
    expect(locationFact(site(), [site(), twin])).toMatchObject({ label: "Location", value: "Modeled location · uses the Marfa West candidate parcel's coordinates (30.319, -104.096)" });
    expect(locationFact(site({ address: "1 Main St" }), [])).toMatchObject({ label: "Coordinates", value: "30.319, -104.096" });
    expect(locationFact(site({ lat: null as never }), [])).toBeNull();
  });
});

describe("ledes", () => {
  it("fault: who found it, where, when, and what's left", () => {
    const f = { status: "open", occurred_at: "2026-10-15T18:09:00Z", acknowledged_at: null, closed_at: null } as unknown as Fault;
    expect(faultLede(f, { by: "the site prep simulation", site: "Marfa West candidate parcel" })).toMatch(/^Found by the site prep simulation at Marfa West candidate parcel on Oct 15(, 2026)?; not acknowledged yet\.$/);
    expect(faultLede({ ...f, status: "closed", closed_at: "2026-10-16T10:00:00Z" }, { by: "", site: "" })).toMatch(/^Found on Oct 15(, 2026)?; closed Oct 16(, 2026)?\.$/);
  });
  it("NCR: who raised it and the decision", () => {
    const n = { created_at: "2026-10-14T23:44:00Z", disposition: "rework", status: "dispositioned", closed_at: null } as never;
    expect(ncrLede(n, "Felipe Arce")).toMatch(/^Raised by Felipe Arce on Oct 1[45](, 2026)?\. Decision: rework\.$/);
    expect(ncrLede({ ...(n as object), disposition: null, status: "open" } as never, "")).toMatch(/Waiting for a decision\.$/);
  });
  it("document: when it was added and by whom", () => {
    expect(docLede({ created_at: "2026-10-16T15:05:00Z" }, "the deployment simulation, for Puranjay Prashanth")).toMatch(/^Added Oct 16, \d\d:\d\d by the deployment simulation, for Puranjay Prashanth\.$/);
    expect(docLede({}, "x")).toBeNull();
  });
  it("person: department, what runs for them, test accounts", () => {
    expect(personLede({ name: "Felipe Arce", email: "farce@exowatt.com", department: "Product Development", active: true }, [{ kind: "sim" }, { kind: "llm" }] as never)).toBe("Works in Product Development. 1 simulator and 1 AI agent run for them.");
    expect(personLede({ name: "Zztest", email: "zztest@exowatt.com", department: null, active: false } as never, [])).toBe("A test account, not a person. No longer in the company directory.");
    expect(isTestAccount({ name: "Ada Lovelace", email: "ada@exowatt.com" })).toBe(false);
    expect(personLede({ name: "Ada", email: "", department: null, active: true } as never, [])).toBeNull();
  });
  it("cable run: length, kind, ends, stage", () => {
    expect(connLede({ length_m: 8.138, cable_class: "dc_power", status: "pulled" }, { from: "PCU", to: "Hive 4" })).toBe("8.1 m DC power run from PCU to Hive 4; pulled.");
    expect(connLede({ length_m: 0, cable_class: "lv_power", status: "planned" }, { from: "", to: "" })).toBe("LV power run; planned, not pulled yet.");
  });
});

describe("helpers", () => {
  it("draws a route only when it has two points", () => {
    expect(routePath({})).toBeNull();
    expect(routePath({ waypoints: [[0, 0]] })).toBeNull();
    const r = routePath({ trench: "T-1", waypoints: [[0, 0], [10, 0], [10, 5]] })!;
    expect(r.label).toBe("In trench T-1");
    expect(r.points[0]).toEqual([10, 110]);
    expect(r.points[1][0]).toBeCloseTo(210);
  });
  it("keeps position words whole and drops this year", () => {
    expect(nbspPosition("Block 00 · Row 0 · Unit 1")).toBe("Block\u00a000 · Row\u00a00 · Unit\u00a01");
    const now = Date.parse("2026-10-16T12:00:00Z");
    expect(shortDay("2026-10-15T12:00:00Z", now)).toBe("Oct 15");
    expect(shortDay("2025-10-15T12:00:00Z", now)).toBe("Oct 15, 2025");
    expect(shortDay(null, now)).toBe("");
  });
  it("says how long a burst of changes ran, and caps bursts", () => {
    const it = (at: string): WorkItem => ({ key: at, at, link: null, event: { action: "x" } });
    expect(spanWords({ items: [it("2026-10-16T10:00:00Z"), it("2026-10-16T10:05:00Z")] })).toBe("in the same few minutes");
    expect(spanWords({ items: [it("2026-10-16T10:00:00Z"), it("2026-10-16T10:43:00Z")] })).toBe("over 43 min");
    const b = (k: string) => ({ key: k, who: "w", items: [] });
    expect(firstBursts([{ day: "Today", bursts: [b("1"), b("2")] }, { day: "Yesterday", bursts: [b("3"), b("4")] }, { day: "Mon", bursts: [b("5")] }], 3).map((d) => [d.day, d.bursts.map((x) => x.key)])).toEqual([
      ["Today", ["1", "2"]],
      ["Yesterday", ["3"]],
    ]);
  });
});
