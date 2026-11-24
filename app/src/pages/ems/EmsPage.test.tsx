import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import type { PageProps } from "../types";
import EmsPage from "./EmsPage";
import { fleet, olderGateway, siteDetail } from "./model.fixture";

let answers: Record<string, unknown>;

function boot() {
  const site = { id: "os-site-1", code: "SITE-CRANE", name: "Crane Tank (Omegastar)", ems_site_id: "site-3ad8f5d8", status: "operating" };
  const fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: { sites: [site] } as never } });
  fake.onQuery = (path: string) => {
    const a = answers[path];
    if (a instanceof Error) throw a;
    if (a === undefined) throw new OsError("no route", 404, "not_found");
    return a;
  };
  setDataBackend(fake);
  return fake;
}

function props(params: Record<string, string> = {}): PageProps {
  return {
    tab: { id: "t-ems", page: { kind: "ops.ems", params }, title: "EMS", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "operations", name: "Operations", icon: "activity", color: "green", lifecycle: "04", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}

const bodyRows = (table: HTMLElement) => within(table).getAllByRole("row").slice(1);
const cellsOf = (r: HTMLElement) => [...r.querySelectorAll("td")];
/** "since 10:42" today, "since Nov 21, 10:42" before: the clock is the viewer's, so either may show. */
const SINCE = /since (\w{3} \d{1,2}, )?\d\d:\d\d/;

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  answers = {};
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("ops.ems fleet", () => {
  it("lists sites worst first with both SOCs apart, last-hour power, faults, SLA, heartbeat and freshness", async () => {
    const now = Date.now();
    answers["/ems/sites"] = fleet(now);
    boot();
    const p = props();
    render(<EmsPage {...p} />);
    const table = await screen.findByRole("table");
    const rows = bodyRows(table);
    expect(rows.map((r) => r.querySelector(".ems-site-name")?.textContent)).toEqual(["Crane Tank", "Alpine", "Middle East 01"]);
    const cells = (r: HTMLElement) => [...r.querySelectorAll("td")].map((c) => c.textContent);
    const [red, amber, quiet] = rows.map(cells);
    expect(red.slice(1, 5)).toEqual(["Red", "Offline", "42 %", "—"]);
    expect(red[6]).toMatch(new RegExp(`^2 codesTES_OVERTEMP${SINCE.source}$`));
    expect(within(rows[0]).getByText(SINCE).getAttribute("title")).toMatch(/^Raised .*, the site's own time$/);
    // The amber site's code has no known raise time: no "since", no placeholder.
    expect(rows[1].querySelectorAll("td")[6].textContent).toBe("1 codeBESS_TEMP_HIGH");
    expect(red[7]).toBe("BreachedAvailability 97.1 / 99.5 %");
    expect(red[8]).toBe("6 min");
    expect(amber.slice(3, 5)).toEqual(["62 %", "89 %"]);
    expect(amber[5]).toMatch(/^312 kWat /);
    // 62.3 and 88.9 are different stores: no averaged 76 % anywhere.
    expect(table.textContent).not.toContain("76 %");
    expect(quiet.slice(3, 6)).toEqual(["—", "—", "—"]);
    expect(quiet[7]).toBe("No data");
    expect(within(rows[0]).getByText("TES_OVERTEMP").className).toContain("t-bad");
    expect(within(rows[0]).getByText("Red").closest(".ems-state")?.className).toContain("t-bad");
    const counts = screen.getByRole("group", { name: "Sites by health" });
    expect(counts.textContent).toContain("SLA period: November 2026");
    expect(screen.getByLabelText("Freshness").textContent).toMatch(/^Fetched 20 s ago from cloud-EMS.*SLA: stale \(showing the last good answer\): cloud-ems-api timed out/);
    fireEvent.click(rows[1]);
    expect(p.setParams).toHaveBeenCalledWith({ site: "site-0057aa01" });
    fireEvent.click(within(counts).getByRole("button", { name: /1 red/ }));
    expect(p.setParams).toHaveBeenCalledWith({ health: "red" });
    fireEvent.click(screen.getByRole("button", { name: /Fleet in 3D/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "emu.global" });
  });

  it("filters by the health in its params", async () => {
    answers["/ems/sites"] = fleet(Date.now());
    boot();
    render(<EmsPage {...props({ health: "amber" })} />);
    const rows = bodyRows(await screen.findByRole("table"));
    expect(rows.map((r) => r.querySelector(".ems-site-name")?.textContent)).toEqual(["Alpine"]);
    expect(screen.getByRole("button", { name: /1 amber/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("is calm when the gateway isn't configured: no error wall", async () => {
    answers["/ems/sites"] = new OsError("EMS gateway is not configured", 503, "integration_not_configured", "Set OMEGASTAR_EMS_CLIENT_SECRET");
    boot();
    render(<EmsPage {...props()} />);
    await screen.findByText("EMS gateway not configured");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("ops.ems site", () => {
  it("shows why the site is red, the last hour, fault codes, systems, SLA and the last 24 hours", async () => {
    const now = Date.now();
    const d = siteDetail(now);
    answers["/ems/sites"] = fleet(now);
    answers[`/ems/sites/${d.site.site_id}`] = d;
    boot();
    const p = props({ site: d.site.site_id });
    render(<EmsPage {...p} />);
    await screen.findByRole("heading", { name: /^Fault codes/ });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Crane Tank");
    expect(screen.getByLabelText("Standing").textContent).toContain("CRITICAL fault TES_OVERTEMP on 1 of 4 P3s");
    const hour = screen.getByLabelText("Last hour figures");
    expect(within(hour).getByText("Thermal SOC (TES)").nextElementSibling?.textContent).toBe("42 %");
    expect(within(hour).getByText("Electrical SOC (BESS)").nextElementSibling?.textContent).toBe("—");
    const [faults, alarms, systems] = screen.getAllByRole("table");
    expect(bodyRows(faults).map((r) => r.querySelector("td")?.textContent)).toEqual(["TES_OVERTEMP", "PCU_COMMS_LOST"]);
    expect(within(faults).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Code", "Severity", "Active", "Kind", "Systems", "System ids"]);
    const [tes, pcu] = bodyRows(faults).map((r) => cellsOf(r)[2]);
    expect(tes.textContent).toMatch(new RegExp(`^${SINCE.source}$`));
    expect(tes.firstElementChild?.getAttribute("title")).toMatch(/^Raised .*, the site's own time$/);
    expect(pcu.textContent).toMatch(/^since \w{3} \d{1,2}, \d\d:\d\d$/);
    expect(pcu.firstElementChild?.getAttribute("title")).toMatch(/^First seen .* in a heartbeat; not the site's own time$/);
    expect(screen.getByRole("heading", { name: /^Recent alarms/ }).textContent).toContain("5");
    expect(alarms.getAttribute("aria-label")).toBe("Recent alarms");
    const alarmCells = bodyRows(alarms).map((r) => cellsOf(r).map((c) => c.textContent));
    expect(alarmCells.map((c) => c[0])).toEqual(["TES_OVERTEMP", "FAULT_1001", "TES_OVERTEMP", "PCU_COMMS_LOST", "PCU_COMMS_LOST"]);
    expect(alarmCells.map((c) => c[1])).toEqual(["ct-neb-001P3", "ct-neb-004P3", "ct-neb-001P3", "ct-neb-002P3", "ct-neb-003"]);
    expect(alarmCells.map((c) => c[3])).toEqual(["Active", "Cleared after 2 s", "Raised again after 14 min", "Cleared after 3 h 5 min", "Active"]);
    const [first, , , beat] = bodyRows(alarms).map(cellsOf);
    expect(first[0].querySelector(".ems-dot")?.className).toContain("t-bad");
    expect(first[3].className).toContain("t-bad");
    expect(beat[3].className).toContain("t-muted");
    expect(beat[2].getAttribute("title")).toMatch(/^First seen .* in a heartbeat \(raised after .*\); not the site's own time$/);
    const sysFault = (name: string) => cellsOf(bodyRows(systems).find((r) => r.textContent?.includes(name))!)[3];
    expect(sysFault("P3 #1").textContent).toMatch(new RegExp(`^TES_OVERTEMP${SINCE.source}TES bed 3 above 780 °C$`));
    expect(sysFault("P3 #4").textContent).toBe("None");
    expect(bodyRows(systems)).toHaveLength(5);
    expect(systems.textContent).toContain("Offline");
    expect(systems.textContent).not.toContain("bench-p3-static-001");
    expect(screen.getByLabelText("Standing").textContent).toContain("4 systems · 1 offline · 1 faulted · 2 placeholders");
    expect(screen.getByRole("heading", { name: /^Systems/ }).textContent).toContain("4");
    fireEvent.click(screen.getByRole("button", { name: "Show 2 offline placeholder systems" }));
    expect(bodyRows(systems)).toHaveLength(7);
    expect(bodyRows(systems)[5].textContent).toContain("bench-p3-static-001");
    expect(screen.getByLabelText("SLA standing").textContent).toContain("Breached");
    const plots = screen.getAllByRole("img");
    expect(plots.map((x) => x.getAttribute("aria-label")?.split(",")[0])).toEqual(["Delivered power (kW)", "State of charge (%)"]);
    expect(plots[1].getAttribute("aria-label")).toContain("Electrical (BESS): not reported");
    fireEvent.click(screen.getByRole("button", { name: "Crane Tank (Omegastar)" }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "site", id: "os-site-1" } });
    fireEvent.click(screen.getByRole("button", { name: /All sites/ }));
    expect(p.setParams).toHaveBeenCalledWith({ site: "" });
  });

  it("renders an older gateway (no alarm events) without since times and says the history isn't available", async () => {
    const now = Date.now();
    const d = olderGateway(siteDetail(now));
    answers["/ems/sites"] = olderGateway(fleet(now));
    answers[`/ems/sites/${d.site.site_id}`] = d;
    boot();
    render(<EmsPage {...props({ site: d.site.site_id })} />);
    await screen.findByRole("heading", { name: /^Fault codes/ });
    const [faults, systems] = screen.getAllByRole("table");
    expect(within(faults).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Code", "Severity", "Kind", "Systems", "System ids"]);
    expect(within(systems).getAllByRole("columnheader")[0].textContent).toBe("System");
    expect(document.body.textContent).not.toMatch(/since/);
    const none = screen.getByText("Alarm history isn't available right now.").closest(".ems-quiet")!;
    expect(none.getAttribute("title")).toBe("This Omegastar's EMS gateway doesn't read alarm events yet.");
    expect(screen.getByLabelText("Freshness").textContent).not.toContain("Alarm");
  });

  it("says when the alarm read failed, and when there were none", async () => {
    const now = Date.now();
    const d = siteDetail(now);
    const failed = { ...d, alarms: null, alarms_freshness: { fetched_at: d.sources.fleet.fetched_at, stale: false, error: "alarms_list timed out" } };
    failed.sources = { ...d.sources, alarms: failed.alarms_freshness };
    answers["/ems/sites"] = fleet(now);
    answers[`/ems/sites/${d.site.site_id}`] = failed;
    boot();
    render(<EmsPage {...props({ site: d.site.site_id })} />);
    const line = await screen.findByText("Alarm history isn't available right now.");
    expect(line.closest(".ems-quiet")?.getAttribute("title")).toBe("alarms_list timed out");
    expect(screen.getByLabelText("Freshness").textContent).toContain("Alarm times: incomplete: alarms_list timed out");
    cleanup();
    clearQueries();
    answers[`/ems/sites/${d.site.site_id}`] = { ...d, alarms: [] };
    render(<EmsPage {...props({ site: d.site.site_id })} />);
    await screen.findByText("No alarms in the last 7 days.");
    expect(screen.queryByRole("table", { name: "Recent alarms" })).toBeNull();
  });

  it("says plainly when cloud-EMS doesn't know the site", async () => {
    answers["/ems/sites"] = fleet(Date.now());
    answers["/ems/sites/site-nope"] = new OsError("ems_site site-nope not found", 404, "not_found");
    boot();
    render(<EmsPage {...props({ site: "site-nope" })} />);
    await screen.findByText("Not a cloud-EMS site");
  });
});
