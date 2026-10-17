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
  it("shows active shipments (on the road + planned) in six columns: arrival, lateness, progress, load and last seen", async () => {
    boot();
    const road = trackingRow({ shipment: { reference: "BOL-ROAD" } });
    const plan = trackingRow({ shipment: { reference: "BOL-PLAN", status: "planned", departed_at: null }, last_fix: null, eta: { eta: "2026-11-23T08:00:00Z", method: "planned", remaining_km: null, total_km: null, progress: null, pace_kmh: null, at_destination: false, late_by_s: null } });
    answers["/tracking/shipments?status=in_transit"] = page([road]);
    answers["/tracking/shipments?status=planned"] = page([plan]);
    const p = props();
    render(<TransitPage {...p} />);
    const rows = await screen.findAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Shipment", "Status", "Arrives / arrived", "Progress", "Load", "Last seen"]);
    const first = within(rows[1]);
    first.getByRole("button", { name: "Shipment ROAD" });
    first.getByText("to Crane Tank");
    first.getByText("30 min late");
    first.getByText(/from GPS/);
    expect(first.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("46");
    first.getByText("37 km to go");
    first.getByText("37 km out");
    const second = within(rows[2]);
    second.getByText("Planned");
    second.getByText("No GPS yet");
    expect(screen.getByLabelText("Summary").textContent).toContain("1 on the road");
    expect(document.body.textContent).not.toMatch(/GET \/|gps_pace|in_transit/);
    fireEvent.click(first.getByRole("button", { name: /P3/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.unit", params: { serial: "P3-0007" } });
    fireEvent.click(first.getByRole("button", { name: "Shipment ROAD" }));
    expect(p.setParams).toHaveBeenCalledWith({ shipment: road.shipment.id });
    fireEvent.click(rows[2].querySelector("td:nth-child(3)")!);
    expect(p.setParams).toHaveBeenCalledWith({ shipment: plan.shipment.id });
    const statuses = fake.calls.filter((c) => c.method === "GET").map((c) => (c as { query?: Record<string, unknown> }).query?.status);
    expect(statuses).toEqual(expect.arrayContaining(["in_transit", "planned"]));
  });

  it("falls back to the latest arrivals, newest first, when nothing is on the road", async () => {
    boot();
    const old = trackingRow({ shipment: { reference: "BOL-OLD", status: "arrived", arrived_at: "2026-11-20T10:00:00Z" }, eta: { ...trackingRow().eta, at_destination: true, late_by_s: 0 } });
    const fresh = trackingRow({ shipment: { reference: "BOL-NEW", status: "arrived", arrived_at: "2026-11-21T10:00:00Z" }, eta: { ...trackingRow().eta, at_destination: true, late_by_s: 0 } });
    answers["/tracking/shipments?status=arrived"] = page([old, fresh]);
    const p = props();
    render(<TransitPage {...p} />);
    await screen.findByText(/latest arrivals, newest first/);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getAllByRole("button")[0].textContent)).toEqual(["Shipment NEW", "Shipment OLD"]);
    within(rows[0]).getByText("on time");
    within(rows[0]).getByText("At the site");
    fireEvent.click(screen.getByRole("button", { name: "Show only arrivals" }));
    expect(p.setParams).toHaveBeenCalledWith({ status: "arrived" });
  });

  it("shows real shipments by default, says when only simulated ones exist, and filters by data source", async () => {
    boot();
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow({ shipment: { attrs: { simulated: true }, scenario: "mideast-deployment-sim/X04R1" } })]);
    const p = props();
    render(<TransitPage {...p} />);
    await screen.findByText(/No real shipments are recorded yet\. This shipment is from the Middle East deployment simulation \(run X04R1\)/);
    expect(screen.queryByText("simulated")).toBeNull();
    const data = screen.getByRole("combobox", { name: "Data source" });
    expect(within(data).getAllByRole("option").map((o) => o.textContent)).toEqual(["Real shipments", "Middle East deployment simulation (run X04R1)", "All, real and simulated"]);
    fireEvent.change(data, { target: { value: "mideast-deployment-sim/X04R1" } });
    expect(p.setParams).toHaveBeenCalledWith({ scenario: "mideast-deployment-sim/X04R1" });
    fireEvent.click(within(screen.getByRole("group", { name: "Status" })).getByRole("button", { name: "Arrived" }));
    expect(p.setParams).toHaveBeenCalledWith({ status: "arrived" });
  });

  it("says when there are no shipments, and when the server has no fleet board, in words", async () => {
    boot();
    render(<TransitPage {...props()} />);
    await screen.findByText("No shipments on the road, planned or arrived.");
    screen.getByRole("button", { name: "Show all shipments" });
    cleanup();
    clearQueries();
    answers["/tracking/shipments"] = new OsError("not found", 404, "not_found");
    render(<TransitPage {...props({ status: "all" })} />);
    await screen.findByText("This server doesn't track shipments yet.");
    expect(document.body.textContent).not.toMatch(/GET|\/tracking/);
  });

  it("refetches when a sync delta touches shipments or vehicle positions (no polling)", async () => {
    boot();
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow({ shipment: { reference: "BOL-1" } })]);
    render(<TransitPage {...props({ status: "in_transit" })} />);
    await screen.findByRole("button", { name: "Shipment 1" });
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow({ shipment: { reference: "BOL-2" } })]);
    act(() => fake.emitDelta({ seq: 2, touched: { vehicle_positions: ["f1"] } }));
    await screen.findByRole("button", { name: "Shipment 2" });
  });

  it("notes a truncated board", async () => {
    boot();
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow()], "next");
    render(<TransitPage {...props({ status: "in_transit" })} />);
    await screen.findByText(/Showing the newest 200\./);
  });
});

describe("deploy.transit shipment", () => {
  it("tells the trip in words beside the map: where, when, how the ETA was found, what is on board", async () => {
    boot();
    const t = trackingRow({ shipment: { reference: "BOL-77" }, trail: TRAIL });
    answers[`/shipments/${t.shipment.id}/tracking`] = t;
    const p = props({ shipment: t.shipment.id });
    render(<TransitPage {...p} />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Shipment to Crane Tank");
    expect(p.setTitle).toHaveBeenCalledWith("Shipment 77");
    expect(document.querySelector(".h-lede")?.textContent).toMatch(/30 min late · based on its average GPS pace/);
    const map = screen.getByRole("img", { name: /route from Start to Crane Tank: 3 GPS points/ });
    expect(map.querySelector("polyline")?.getAttribute("points")?.split(" ")).toHaveLength(3);
    expect(map.querySelector(".tr-fence")).toBeTruthy();
    expect(map.textContent).toContain("Crane Tank");
    const trip = screen.getByRole("region", { name: "Trip" });
    within(trip).getByText("37 km to go of 67 km");
    within(trip).getByText("19 km/h");
    within(trip).getByText("79 km/h, heading east");
    within(trip).getByText("Flatbed 01");
    const board = screen.getByRole("region", { name: /On board/ });
    fireEvent.click(within(board).getAllByRole("button")[0]);
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.unit", params: { serial: "P3-0007" } });
    expect(document.querySelector(".h-details summary")?.textContent).toBe("GPS track (3 points)");
    fireEvent.click(screen.getByRole("button", { name: /All shipments/ }));
    expect(p.setParams).toHaveBeenCalledWith({ shipment: "" });
  });

  it("hides a simulator's impossible speeds and says why", async () => {
    boot();
    const fast = TRAIL.map((x) => ({ ...x, speed_mps: 3388 }));
    const t = trackingRow({ shipment: { reference: "BOL-SIM", attrs: { simulated: true } }, trail: fast, last_fix: fast[2] });
    answers[`/shipments/${t.shipment.id}/tracking`] = t;
    render(<TransitPage {...props({ shipment: t.shipment.id })} />);
    await screen.findByRole("heading", { level: 1 });
    expect(document.body.textContent).not.toMatch(/12,?19\d km\/h/);
    within(screen.getByRole("region", { name: "Trip" })).getByText("Not shown (simulated clock)");
    screen.getByText(/GPS track \(3 points, simulated clock\)/);
  });

  it("explains a missing shipment and offers the way back", async () => {
    boot();
    answers["/shipments/nope/tracking"] = new OsError("not found", 404, "not_found");
    const p = props({ shipment: "nope" });
    render(<TransitPage {...p} />);
    await waitFor(() => screen.getByText("We couldn't find that shipment."));
    fireEvent.click(screen.getByRole("button", { name: "Back to all shipments" }));
    expect(p.setParams).toHaveBeenCalledWith({ shipment: "" });
  });
});
