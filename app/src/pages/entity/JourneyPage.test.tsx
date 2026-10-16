import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import type { PageProps } from "../types";
import JourneyPage from "./JourneyPage";
import fixture from "./journey.fixture.json";
import rich from "./journey.p3-0007.fixture.json";
import { trackingRow } from "../transit/testRows";

let answers: Record<string, unknown>;
function boot() {
  const fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} as never } });
  fake.onQuery = (path: string, q?: Record<string, unknown>) => {
    const a = answers[q?.status ? `${path}?status=${String(q.status)}` : path];
    if (a instanceof Error) throw a;
    return a ?? { items: [], next_cursor: null };
  };
  setDataBackend(fake);
}

function props(params?: Record<string, string>): PageProps {
  return {
    tab: { id: "t-j", page: { kind: "mfg.journey", params }, title: "P3 journey", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "manufacturing", name: "Manufacturing", icon: "factory", color: "red", lifecycle: "02", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}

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

describe("mfg.journey", () => {
  it("shows one P3 from raw lots to In transit, with who built what and section 2 pending", async () => {
    boot();
    answers["/serials/P3-SIM-0001/journey"] = fixture;
    const p = props({ serial: "P3-SIM-0001" });
    render(<JourneyPage {...p} />);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toContain("P3-SIM-0001");
    const rail = screen.getByRole("list", { name: "Journey stages" });
    const stages = within(rail).getAllByRole("listitem");
    expect(stages.map((s) => s.className.split(" ")[1])).toEqual(["done", "done", "done", "done", "done", "current", "pending", "pending", "pending"]);
    expect(within(stages[5]).getByText("In transit")).toBeTruthy();
    within(screen.getByRole("status")).getByText(/Outbound flatbed/);
    within(screen.getByRole("status")).getByText(/BOL-SIM-0001/);
    screen.getByRole("button", { name: /E280-6894-0001-00A2/ });
    expect(screen.getAllByText(/tech_/).length).toBeGreaterThan(0);
    screen.getByText("Black box");
    expect(p.setTitle).toHaveBeenCalledWith("Journey · P3-SIM-0001");
  });

  it("shows the in-transit unit's GPS tracking (ETA, method, progress, last fix) and opens it in Transit", async () => {
    boot();
    const tracking = trackingRow({ shipment: { reference: "BOL-SIM-0001" } });
    answers["/serials/P3-SIM-0001/journey"] = { ...fixture, in_transit: { ...fixture.in_transit, tracking } };
    const p = props({ serial: "P3-SIM-0001" });
    render(<JourneyPage {...p} />);
    const card = within(await screen.findByLabelText("Tracking"));
    card.getByText("GPS pace");
    card.getByText("30 min late");
    card.getByText(/Nov 22, 12:30:00 UTC/);
    expect(card.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("46");
    card.getByText(/Last fix 30.2900, -100.8800/);
    fireEvent.click(card.getByRole("button", { name: "Open in Transit" }));
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.transit", params: { shipment: tracking.shipment.id } });
  });

  it("says when an in-transit unit has no tracked shipment, and stays quiet on servers without tracking", async () => {
    boot();
    answers["/serials/P3-SIM-0001/journey"] = { ...fixture, in_transit: { ...fixture.in_transit, tracking: null } };
    render(<JourneyPage {...props({ serial: "P3-SIM-0001" })} />);
    await screen.findByText(/no tracked shipment for this truck/);
    cleanup();
    clearQueries();
    answers["/serials/P3-SIM-0001/journey"] = fixture;
    render(<JourneyPage {...props({ serial: "P3-SIM-0001" })} />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByText(/no tracked shipment/)).toBeNull();
    expect(screen.queryByLabelText("Tracking")).toBeNull();
  });

  it("lists P3s in transit to pick from, skipping sub-units", async () => {
    boot();
    answers["/serials?status=in_transit"] = { items: [{ id: "a", serial_no: "P3-SIM-0001" }, { id: "b", serial_no: "P3-SIM-0001-BB" }], next_cursor: null };
    const p = props();
    render(<JourneyPage {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: "P3-SIM-0001" }));
    expect(p.setParams).toHaveBeenCalledWith({ serial: "P3-SIM-0001" });
    expect(screen.queryByRole("button", { name: "P3-SIM-0001-BB" })).toBeNull();
  });

  it("says so when the serial or the endpoint is missing", async () => {
    boot();
    answers["/serials/NOPE/journey"] = new OsError("not found", 404, "not_found");
    render(<JourneyPage {...props({ serial: "NOPE" })} />);
    await waitFor(() => screen.getByText(/No serial NOPE/));
  });

  it("P3-SIM-0007 (rich factory + full deployment): BOM, step durations, people, lens lifecycle, site, UTC timeline", async () => {
    boot();
    answers["/serials/P3-SIM-0007/journey"] = rich;
    render(<JourneyPage {...props({ serial: "P3-SIM-0007" })} />);
    await screen.findByRole("heading", { level: 1 });
    const rail = screen.getByRole("list", { name: "Journey stages" });
    expect(within(rail).getAllByRole("listitem").map((s) => s.className.split(" ")[1])).toEqual([...Array(8).fill("done"), "current"]);
    expect(within(rail).getAllByText("Sep 1, 08:13:22 UTC").length).toBe(2);
    within(rail).getByText("Outbound flatbed · P3-SIM-0007:0107");
    screen.getByText("Every expected line is filled.");
    expect(screen.getAllByText("filled").length).toBe(11);
    expect(screen.getAllByText(/install\/lens-\d/).length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText(/No build steps/)).toBeNull();
    expect(screen.getAllByText("Technician A").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Bridge gantry/).length).toBeGreaterThan(3);
    screen.getByText("SITE-SIM-MIDEAST-01 → B00 → B00-R0 → B00-R0-C7");
    expect(screen.getAllByText("exowatt://p3-v0-5-1-20260901-P3-SIM-0007").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/EMS/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^run:unit:/).length).toBe(rich.deployment.cables.length);
    screen.getByText(/Timeline: raw-part receipt/);
    expect(screen.getAllByText(/UTC$/).length).toBeGreaterThan(50);
  });

  it("flags unfilled BOM lines and shows a planned lens panel as installed (old factory data)", async () => {
    boot();
    const lens = { depth: 1, serial_id: "l1", serial_no: "P3-SIM-0001-LENS-1", part_number: "L", part_name: "Lens", status: "planned", role: "lens_panel", parent_serial_no: "P3-SIM-0001", installed_at: "2026-09-01T08:07:00Z" };
    const bom = [{ level: 1, parent_serial_no: "P3-SIM-0001", find_number: "20", part_number: "L", part_name: "Lens", uom: "ea", qty_expected: 3, qty_filled: 1, state: "partial",
      fills: [{ kind: "serial", code: "P3-SIM-0001-LENS-1", at: "2026-09-01T08:07:00Z", by: "Bridge gantry" }] },
    { level: 2, parent_serial_no: "P3-SIM-0001-BB", find_number: "10", part_number: "PCU", part_name: "PCU", uom: "ea", qty_expected: 1, qty_filled: 0, state: "missing", fills: [] }];
    answers["/serials/P3-SIM-0001/journey"] = { ...fixture, units: [...fixture.units.filter((u) => u.role !== "lens_panel"), lens], bom, timeline: [] };
    render(<JourneyPage {...props({ serial: "P3-SIM-0001" })} />);
    await screen.findByText("2 lines not fully filled.");
    screen.getByText("unfilled");
    screen.getByText(/installed in P3-SIM-0001 by Bridge gantry/);
  });
});
