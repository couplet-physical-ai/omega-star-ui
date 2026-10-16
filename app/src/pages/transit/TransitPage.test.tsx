import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import type { PageProps } from "../types";
import TransitPage from "./TransitPage";
import { TRAIL, trackingRow } from "./testRows";

let answers: Record<string, unknown>;
let fake: ReturnType<typeof fakeData>;

function boot() {
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} as never } });
  fake.onQuery = (path: string, q?: Record<string, unknown>) => {
    const key = [path, q?.status && `status=${String(q.status)}`, q?.scenario && `scenario=${String(q.scenario)}`].filter(Boolean).join("?");
    const a = answers[key];
    if (a instanceof Error) throw a;
    return a ?? { items: [], next_cursor: null };
  };
  setDataBackend(fake);
}

function props(params?: Record<string, string>): PageProps {
  return {
    tab: { id: "t-tr", page: { kind: "deploy.transit", params }, title: "Transit", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "deployment", name: "Deployment", icon: "truck", color: "blue", lifecycle: "03", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}

const page = (items: unknown[], next_cursor: string | null = null) => ({ items, next_cursor });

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

describe("deploy.transit fleet board", () => {
  it("shows live shipments (in transit + planned) with ETA, method, lateness, progress and units", async () => {
    boot();
    const road = trackingRow({ shipment: { reference: "BOL-ROAD" } });
    const plan = trackingRow({ shipment: { reference: "BOL-PLAN", status: "planned", departed_at: null }, last_fix: null, eta: { eta: "2026-11-23T08:00:00Z", method: "planned", remaining_km: null, total_km: null, progress: null, pace_kmh: null, at_destination: false, late_by_s: null } });
    answers["/tracking/shipments?status=in_transit"] = page([road]);
    answers["/tracking/shipments?status=planned"] = page([plan]);
    const p = props();
    render(<TransitPage {...p} />);
    const rows = await screen.findAllByRole("row");
    expect(rows).toHaveLength(3);
    const first = within(rows[1]);
    first.getByRole("button", { name: "Open shipment BOL-ROAD" });
    first.getByText("GPS pace");
    first.getByText("30 min late");
    first.getByText("Crane Tank");
    expect(first.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("46");
    first.getByText("37 km");
    const second = within(rows[2]);
    second.getByText("Plan · no GPS");
    second.getByText("no fix yet");
    expect(screen.getByLabelText("Summary").textContent).toContain("1 on the road");
    fireEvent.click(first.getByRole("button", { name: /P3-0007/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "mfg.journey", params: { serial: "P3-0007" } });
    fireEvent.click(first.getByRole("button", { name: "Open shipment BOL-ROAD" }));
    expect(p.setParams).toHaveBeenCalledWith({ shipment: road.shipment.id });
    const statuses = fake.calls.filter((c) => c.method === "GET").map((c) => (c as { query?: Record<string, unknown> }).query?.status);
    expect(statuses).toEqual(expect.arrayContaining(["in_transit", "planned"]));
  });

  it("labels simulated shipments and their scenario, and filters by scenario", async () => {
    boot();
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow({ shipment: { attrs: { simulated: true }, scenario: "X04R1-T1" } })]);
    const p = props();
    render(<TransitPage {...p} />);
    await screen.findByText("simulated");
    expect(screen.getAllByText("X04R1-T1").length).toBeGreaterThan(0);
    screen.getByText("sim time");
    fireEvent.change(screen.getByRole("combobox", { name: "Scenario" }), { target: { value: "X04R1-T1" } });
    expect(p.setParams).toHaveBeenCalledWith({ scenario: "X04R1-T1" });
  });

  it("says when there are no shipments, and when the server has no fleet board", async () => {
    boot();
    render(<TransitPage {...props()} />);
    await screen.findByText("No shipments planned or on the road");
    cleanup();
    clearQueries();
    answers["/tracking/shipments"] = new OsError("not found", 404, "not_found");
    render(<TransitPage {...props({ status: "all" })} />);
    await screen.findByText(/no transit tracking yet/);
  });

  it("refetches when a sync delta touches shipments or vehicle positions (no polling)", async () => {
    boot();
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow({ shipment: { reference: "BOL-1" } })]);
    render(<TransitPage {...props({ status: "in_transit" })} />);
    await screen.findByRole("button", { name: "Open shipment BOL-1" });
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow({ shipment: { reference: "BOL-2" } })]);
    act(() => fake.emitDelta({ seq: 2, touched: { vehicle_positions: ["f1"] } }));
    await screen.findByRole("button", { name: "Open shipment BOL-2" });
  });

  it("notes a truncated board", async () => {
    boot();
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow()], "next");
    render(<TransitPage {...props({ status: "in_transit" })} />);
    await screen.findByText(/Showing the newest 200 per status/);
  });
});

describe("deploy.transit shipment", () => {
  it("draws the trail, the ETA panel, the units and the fixes", async () => {
    boot();
    const t = trackingRow({ shipment: { reference: "BOL-77" }, trail: TRAIL });
    answers[`/shipments/${t.shipment.id}/tracking`] = t;
    const p = props({ shipment: t.shipment.id });
    render(<TransitPage {...p} />);
    await screen.findByRole("heading", { level: 1 });
    expect(p.setTitle).toHaveBeenCalledWith("Transit · BOL-77");
    const map = screen.getByRole("img", { name: /3 fixes, destination SITE-CT/ });
    expect(map.querySelector("polyline")?.getAttribute("points")?.split(" ")).toHaveLength(3);
    expect(map.querySelector(".tr-fence")).toBeTruthy();
    const eta = screen.getByRole("region", { name: "ETA" });
    within(eta).getByText("GPS pace");
    within(eta).getByText("37 km of 67 km");
    within(eta).getByText("18.5 km/h");
    within(eta).getByText("79 km/h / 90°");
    fireEvent.click(screen.getByRole("button", { name: "Unit P3-0007" }));
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.unit", params: { serial: "P3-0007" } });
    expect(screen.getByText(/3 shown of 3 fixes/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Fleet board/ }));
    expect(p.setParams).toHaveBeenCalledWith({ shipment: "" });
  });

  it("explains a missing shipment", async () => {
    boot();
    answers["/shipments/nope/tracking"] = new OsError("not found", 404, "not_found");
    render(<TransitPage {...props({ shipment: "nope" })} />);
    await waitFor(() => screen.getByText(/No shipment nope/));
  });
});
