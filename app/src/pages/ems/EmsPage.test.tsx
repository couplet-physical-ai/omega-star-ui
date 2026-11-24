import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import type { PageProps } from "../types";
import EmsPage from "./EmsPage";
import { fleet, siteDetail } from "./model.fixture";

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
    expect(red[6]).toBe("2 codesTES_OVERTEMP");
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
    const [faults, systems] = screen.getAllByRole("table");
    expect(bodyRows(faults).map((r) => r.querySelector("td")?.textContent)).toEqual(["TES_OVERTEMP", "PCU_COMMS_LOST"]);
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

  it("says plainly when cloud-EMS doesn't know the site", async () => {
    answers["/ems/sites"] = fleet(Date.now());
    answers["/ems/sites/site-nope"] = new OsError("ems_site site-nope not found", 404, "not_found");
    boot();
    render(<EmsPage {...props({ site: "site-nope" })} />);
    await screen.findByText("Not a cloud-EMS site");
  });
});
