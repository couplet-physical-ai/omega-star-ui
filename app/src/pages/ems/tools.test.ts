import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import type { ToolContext } from "../toolTypes";
import { fleet, olderGateway, siteDetail } from "./model.fixture";
import { emsTools } from "./tools";

const tool = (name: string) => emsTools.find((t) => t.name === name)!;
let answers: Record<string, unknown>;

beforeEach(() => {
  clearQueries();
  answers = {};
  const fake = fakeData({ status: signedInStatus() });
  fake.onQuery = (path: string) => {
    const a = answers[path];
    if (a instanceof Error) throw a;
    return a;
  };
  setDataBackend(fake);
});
afterEach(() => setDataBackend(null));

describe("EMS page tools", () => {
  it("ems_fleet reads worst first, keeps the two SOCs apart and filters by health", async () => {
    answers["/ems/sites"] = fleet(Date.now());
    const out = (await tool("ems_fleet").run({}, {} as ToolContext)) as { sites: Record<string, unknown>[]; note: string };
    expect(out.sites.map((s) => s.name)).toEqual(["Crane Tank", "Alpine", "Middle East 01"]);
    expect(out.sites[1]).toMatchObject({ soc_thermal_pct: 62.3, soc_electrical_pct: 88.9, delivered_kw: 312.4, worst_fault: "BESS_TEMP_HIGH", sla_headline: "Availability 99.2 / 99.5 %" });
    expect(out.sites[2]).toMatchObject({ soc_thermal_pct: null, soc_electrical_pct: null, delivered_kw: null, console_url: "https://cloud-ems.dev.example.internal/site-console/site-me01c0de/" });
    expect(Object.keys(out.sites[0]).filter((k) => /soc/.test(k))).toEqual(["soc_thermal_pct", "soc_electrical_pct"]);
    expect(out.note).toMatch(/never averaged/);
    expect(out.note).toMatch(/raised_at/);
    expect(out.sites[0].worst_fault_raised_at).toEqual(expect.stringMatching(/^\d{4}-\d\d-\d\dT/));
    expect(out.sites[1].worst_fault_raised_at).toBeNull();
    const red = (await tool("ems_fleet").run({ health: "red" }, {} as ToolContext)) as { sites: { name: string }[] };
    expect(red.sites.map((s) => s.name)).toEqual(["Crane Tank"]);
  });

  it("ems_site needs a site and returns its detail with a summary", async () => {
    const d = siteDetail(Date.now());
    answers[`/ems/sites/${d.site.site_id}`] = d;
    await expect(tool("ems_site").run({}, {} as ToolContext)).rejects.toThrow(/site is required/);
    const out = (await tool("ems_site").run({ site: d.site.site_id }, {} as ToolContext)) as { systems: unknown[]; summary: { health: string } };
    expect(out.systems).toHaveLength(6);
    expect(out.summary.health).toBe("red");
  });

  it("ems_site gives fault raise times and the recent alarms newest first, or says the history is unavailable", async () => {
    const d = siteDetail(Date.now());
    answers[`/ems/sites/${d.site.site_id}`] = { ...d, alarms: [...d.alarms!].reverse() };
    type Out = { site: { faults: { code: string; raised_at: string | null; raised_source: string | null }[] }; alarms: { alarm_id: string }[] | null; alarms_note: string };
    const out = (await tool("ems_site").run({ site: d.site.site_id }, {} as ToolContext)) as Out;
    expect(out.site.faults.map((f) => [f.code, f.raised_source])).toEqual([["TES_OVERTEMP", "site"], ["PCU_COMMS_LOST", "heartbeat"]]);
    expect(out.alarms!.map((a) => a.alarm_id)).toEqual(["alm-a1", "alm-a2", "alm-a3", "alm-a4", "alm-a5"]);
    expect(out.alarms_note).toMatch(/newest first/);
    clearQueries();
    answers[`/ems/sites/${d.site.site_id}`] = olderGateway(d);
    const old = (await tool("ems_site").run({ site: d.site.site_id }, {} as ToolContext)) as Out;
    expect(old.alarms).toBeNull();
    expect(old.alarms_note).toBe("Alarm history unavailable: this Omegastar's EMS gateway doesn't read alarm events yet.");
    expect(old.site.faults.every((f) => f.raised_at === null && f.raised_source === null)).toBe(true);
  });

  it("says so when the gateway isn't configured", async () => {
    answers["/ems/sites"] = new OsError("not configured", 503, "integration_not_configured");
    await expect(tool("ems_fleet").run({}, {} as ToolContext)).rejects.toThrow(/EMS gateway isn't configured/);
  });

  it("ems_open opens the page on a site when no EMS tab is open", async () => {
    const ctx = {
      findTab: vi.fn(async () => null),
      session: vi.fn(async () => ({ activeSpace: "operations" })),
      open: vi.fn(async () => ({ id: "t-9" })),
    } as unknown as ToolContext;
    expect(await tool("ems_open").run({ site: "site-3ad8f5d8" }, ctx)).toEqual({ tab: "t-9", created: true });
    expect(ctx.open).toHaveBeenCalledWith({ kind: "ops.ems", params: { site: "site-3ad8f5d8" } }, { space: "operations", activate: true });
  });
});
