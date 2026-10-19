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
  it("opens on the road: the strip counts each stage, a late truck is open with its units and the way to its trip", async () => {
    boot();
    const road = trackingRow({ shipment: { reference: "BOL-ROAD" } });
    const plan = trackingRow({ shipment: { reference: "BOL-PLAN", status: "planned", departed_at: null }, last_fix: null, eta: { eta: "2026-11-23T08:00:00Z", method: "planned", remaining_km: null, total_km: null, progress: null, pace_kmh: null, at_destination: false, late_by_s: null } });
    answers["/tracking/shipments?status=in_transit"] = page([road]);
    answers["/tracking/shipments?status=planned"] = page([plan]);
    answers[`/shipments/${road.shipment.id}/tracking`] = { ...road, trail: TRAIL };
    const p = props();
    render(<TransitPage {...p} />);
    const strip = await screen.findByRole("group", { name: "Shipment stages" });
    const stage = (name: RegExp) => within(strip).getByRole("button", { name });
    expect(stage(/On the road/).getAttribute("aria-pressed")).toBe("true");
    expect(stage(/On the road/).textContent).toMatch(/On the road\s*1\s*1\s*late/);
    expect(stage(/Planned/).textContent).toContain("1");
    expect(within(strip).queryByRole("button", { name: /Cancelled/ })).toBeNull();
    const group = screen.getByRole("button", { name: /Shipment to Crane Tank · Flatbed 01/ });
    expect(group.getAttribute("aria-expanded")).toBe("true");
    expect(group.textContent).toContain("Late 30 min");
    expect(screen.queryByRole("button", { name: /BOL-PLAN|PLAN/ })).toBeNull();
    screen.getByText("P3s on the road");
    expect(document.body.textContent).not.toMatch(/GET \/|gps_pace|in_transit/);
    fireEvent.click(await screen.findByRole("button", { name: /^P3 #0007/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.unit", params: { serial: "P3-0007" } });
    fireEvent.click(screen.getByRole("button", { name: /Trip details/ }));
    expect(p.setParams).toHaveBeenCalledWith({ shipment: road.shipment.id });
    fireEvent.click(stage(/Planned/));
    expect(p.setParams).toHaveBeenCalledWith({ stage: "planned", status: "" });
    const statuses = fake.calls.filter((c) => c.method === "GET").map((c) => (c as { query?: Record<string, unknown> }).query?.status);
    expect(statuses).toEqual(expect.arrayContaining(["in_transit", "planned", "arrived", "cancelled"]));
  });

  it("follows the dashboard's stage=in_transit link and the older status= links", async () => {
    boot();
    answers["/tracking/shipments?status=planned"] = page([trackingRow({ shipment: { status: "planned", departed_at: null } })]);
    render(<TransitPage {...props({ stage: "in_transit" })} />);
    const strip = await screen.findByRole("group", { name: "Shipment stages" });
    expect(within(strip).getByRole("button", { name: /On the road/ }).getAttribute("aria-pressed")).toBe("true");
    await screen.findByText("No shipments on the road.");
    cleanup();
    render(<TransitPage {...props({ status: "planned" })} />);
    const strip2 = await screen.findByRole("group", { name: "Shipment stages" });
    expect(within(strip2).getByRole("button", { name: /Planned/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("with nothing on the road, shows the latest arrivals by day, newest first, each row opening its trip", async () => {
    boot();
    const old = trackingRow({ shipment: { reference: "BOL-OLD", status: "arrived", arrived_at: "2026-11-20T10:00:00Z" }, eta: { ...trackingRow().eta, at_destination: true, late_by_s: 0 } });
    const fresh = trackingRow({ shipment: { reference: "BOL-NEW", status: "arrived", arrived_at: "2026-11-21T10:00:00Z" }, eta: { ...trackingRow().eta, at_destination: true, late_by_s: 0 } });
    answers["/tracking/shipments?status=arrived"] = page([old, fresh]);
    const p = props();
    render(<TransitPage {...p} />);
    const days = await screen.findAllByRole("button", { name: /Nov 2\d(, 2026)? · to Crane Tank/ });
    expect(days.map((d) => d.textContent?.match(/Nov \d+/)?.[0])).toEqual(["Nov 21", "Nov 20"]);
    expect(days[0].getAttribute("aria-expanded")).toBe("true");
    expect(days[1].getAttribute("aria-expanded")).toBe("false");
    const row = screen.getByRole("button", { name: /^Shipment · Flatbed 01/ });
    // On time is the norm for an arrival: no badge repeated on every row.
    expect(row.textContent).not.toContain("On time");
    fireEvent.click(row);
    expect(p.setParams).toHaveBeenCalledWith({ shipment: fresh.shipment.id });
  });

  it("shows real shipments by default, simulated ones (with Sim) when there are no real ones, and picks a data source", async () => {
    boot();
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow({ shipment: { attrs: { simulated: true }, scenario: "mideast-deployment-sim/X04R1" } })]);
    const p = props();
    render(<TransitPage {...p} />);
    await screen.findByRole("group", { name: "Shipment stages" });
    const sim = document.querySelector(".page-head .f-sim, .f-head .f-sim, [data-tone='sim']");
    expect(sim?.getAttribute("aria-label") ?? sim?.getAttribute("title")).toMatch(/No real shipments yet: these are from the Middle East deployment simulation \(run X04R1\)/);
    fireEvent.click(screen.getByRole("button", { name: "Data source" }));
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((o) => o.textContent)).toEqual(["Real shipments", "Middle East deployment simulation (run X04R1)", "All, real and simulated"]);
    fireEvent.click(items[1]);
    expect(p.setParams).toHaveBeenCalledWith({ scenario: "mideast-deployment-sim/X04R1" });
  });

  it("says when there are no shipments, and when the server has no fleet board, in words", async () => {
    boot();
    render(<TransitPage {...props()} />);
    await screen.findByText("No shipments yet.");
    cleanup();
    clearQueries();
    for (const st of ["in_transit", "planned", "arrived", "cancelled"]) answers[`/tracking/shipments?status=${st}`] = new OsError("not found", 404, "not_found");
    render(<TransitPage {...props()} />);
    await screen.findByText("This server doesn't track shipments yet.");
    expect(document.body.textContent).not.toMatch(/GET|\/tracking/);
  });

  it("refetches when a sync delta touches shipments or vehicle positions (no polling)", async () => {
    boot();
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow({ vehicle_name: "Flatbed 01" })]);
    render(<TransitPage {...props()} />);
    await screen.findByRole("button", { name: /· Flatbed 01/ });
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow({ vehicle_name: "Flatbed 02" })]);
    act(() => fake.emitDelta({ seq: 2, touched: { vehicle_positions: ["f1"] } }));
    await screen.findByRole("button", { name: /· Flatbed 02/ });
  });

  it("notes a truncated board", async () => {
    boot();
    answers["/tracking/shipments?status=in_transit"] = page([trackingRow()], "next");
    render(<TransitPage {...props()} />);
    await screen.findByText(/Showing the newest 200\./);
  });
});

describe("deploy.transit shipment", () => {
  it("is the trip's record: its stages, where it is now, the route, what is on board, the trip in words", async () => {
    boot();
    const t = trackingRow({ shipment: { reference: "BOL-77" }, trail: TRAIL });
    answers[`/shipments/${t.shipment.id}/tracking`] = t;
    const p = props({ shipment: t.shipment.id });
    render(<TransitPage {...p} />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Shipment to Crane Tank");
    expect(p.setTitle).toHaveBeenCalledWith("Shipment 77");
    expect(document.querySelector(".tr-now")?.textContent).toMatch(/30 min late · based on its average GPS pace/);
    screen.getByRole("list", { name: "Shipment stages" });
    const map = screen.getByRole("img", { name: /route from Start to Crane Tank: 3 GPS points/ });
    expect(map.querySelector("polyline")?.getAttribute("points")?.split(" ")).toHaveLength(3);
    expect(map.querySelector(".tr-fence")).toBeTruthy();
    expect(map.textContent).toContain("Crane Tank");
    fireEvent.click(screen.getByRole("button", { name: "Trip" }));
    const trip = screen.getByRole("region", { name: "Trip" });
    within(trip).getByText("37 km to go of 67 km");
    within(trip).getByText("19 km/h");
    within(trip).getByText("79 km/h, heading east");
    within(trip).getByText("Flatbed 01");
    const board = screen.getByRole("region", { name: /On board/ });
    fireEvent.click(within(board).getByRole("button", { name: /^P3 #0007/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.unit", params: { serial: "P3-0007" } });
    screen.getByRole("button", { name: "GPS track (3 points)" });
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
    fireEvent.click(screen.getByRole("button", { name: "Trip" }));
    within(screen.getByRole("region", { name: "Trip" })).getByText("Not shown (simulated clock)");
    screen.getByRole("button", { name: "GPS track (3 points, simulated clock)" });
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
