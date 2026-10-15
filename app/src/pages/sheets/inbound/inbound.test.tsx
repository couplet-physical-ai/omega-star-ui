import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearQueries, mirror, OsError, setDataBackend, type Lot, type Location, type Part, type StockLevel } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import InboundPage from "../InboundPage";
import { ordersMirror } from "../live/fixtures";
import { resetWarehouses } from "../live/inventree";
import { countStages, defaultReceiveLocation, filterLots, flatten, groupByPo, NO_FILTER, receiveWrites, toTable } from "./model";

const props = () => ({
  tab: { id: "t-po", page: { kind: "procurement.inbound" }, title: "Inbound & receiving", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "procurement", name: "Procurement & Inventory", icon: "package", color: "amber" as const, lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
});

const e = ordersMirror().entities;
const lots = e.lots as Lot[];
const parts = new Map((e.parts as Part[]).map((p) => [p.id, p]));

describe("inbound model", () => {
  it("groups lots by PO with stage counts; lots ordered by stage", () => {
    const g = groupByPo(lots);
    expect(g.map((x) => x.po)).toEqual(["PO-1001", "PO-1002", "PO-1003", null]);
    expect(g[1]).toMatchObject({ suppliers: ["Fastenal"], qty: 700, counts: expect.objectContaining({ quarantined: 1, released: 1 }) });
    expect(g[1].lots.map((l) => l.lot_code)).toEqual(["LOT-B2", "LOT-B1"]);
  });

  it("POs with only closed lots sort after open ones", () => {
    const closed = lots.map((l) => (l.netsuite_po_ref === "PO-1001" ? { ...l, status: "released" as const } : l));
    expect(groupByPo(closed).map((x) => x.po)).toEqual(["PO-1002", "PO-1003", null, "PO-1001"]);
  });

  it("filters by search, stage and supplier; flatten honours collapsed POs", () => {
    expect(filterLots(lots, { ...NO_FILTER, q: "bolt" }, parts).map((l) => l.lot_code)).toEqual(["LOT-B1", "LOT-B2"]);
    expect(filterLots(lots, { ...NO_FILTER, q: "po-1003" }, parts).map((l) => l.lot_code)).toEqual(["LOT-C1"]);
    expect(filterLots(lots, { ...NO_FILTER, stage: "expected" }, parts)).toHaveLength(2);
    expect(filterLots(lots, { ...NO_FILTER, supplier: "Lumen Optics" }, parts)).toHaveLength(3);
    expect(countStages(lots)).toMatchObject({ expected: 2, received: 2, quarantined: 1, released: 1 });
    const rows = flatten(groupByPo(lots), new Set(["PO-1001"]));
    expect(rows.slice(0, 2).map((r) => r.key)).toEqual(["po:PO-1001", "po:PO-1002"]);
    expect(rows).toHaveLength(4 + 4);
  });

  it("a receipt is a receive move, the status, then received_at / qty on the lot", () => {
    const w = receiveWrites(lots[0], { qty: 38, locationId: "L-a1", note: "2 short" }, "m1", "2026-10-15T00:00:00Z");
    expect(w.map((x) => [x.method, x.path])).toEqual([
      ["POST", "/stock-moves"],
      ["POST", "/lots/l1/status"],
      ["PATCH", "/lots/l1"],
    ]);
    expect(w[0].body).toEqual({ id: "m1", kind: "receive", lot_id: "l1", qty: 38, to_location_id: "L-a1", reference: "PO-1001", occurred_at: "2026-10-15T00:00:00Z" });
    expect(w[2].lot).toMatchObject({ status: "received", qty_received: 38, received_at: "2026-10-15T00:00:00Z" });
  });

  it("receives where the part is already stocked, else into the first bin", () => {
    const locs = e.locations as Location[];
    const levels = e.stock_levels as StockLevel[];
    expect(defaultReceiveLocation(lots[0], levels, locs)).toBe("L-a1");
    expect(defaultReceiveLocation(lots[4], levels, locs)).toBe("L-a1"); // cable: no stock → first bin
    expect(toTable(lots.slice(0, 1), parts)[1]).toEqual(["PO-1001", "LOT-A1", "P3-LENS-01", "Fresnel lens", "Lumen Optics", "", 40, "", "Expected"]);
  });
});

describe("InboundPage (Inbound & receiving)", () => {
  let fake: FakeData;
  beforeEach(() => {
    mirror.dispose();
    clearQueries();
    resetWarehouses();
    fake = fakeData({ status: signedInStatus(), mirror: ordersMirror() });
    fake.onQuery = () => ({ items: [], next_cursor: null });
    setDataBackend(fake);
  });
  afterEach(() => {
    cleanup();
    mirror.dispose();
    setDataBackend(null);
  });

  async function grid() {
    const g = await screen.findByRole("grid", { name: "Inbound lots" });
    await waitFor(() => expect(g.querySelector('[data-key="l1"]')).toBeTruthy());
    return g;
  }

  it("asks to sign in when signed out", async () => {
    fake.current = { ...fake.current, signedIn: false };
    render(<InboundPage {...props()} />);
    expect(await screen.findByRole("button", { name: /sign in/i })).toBeTruthy();
    expect(screen.getByText("Inbound & receiving")).toBeTruthy();
  });

  it("each lot's part has a read-only InvenTree (warehouse) group, quiet when unavailable", async () => {
    fake.onQuery = (path) => {
      if (path === "/parts/p-lens/inventree") return { link: { inventree_part_id: 7, matched_by: "ipn" }, inventree: { id: 7, ipn: "P3-LENS-01", units: "pcs", in_stock: 41, url: "https://inventree.test/part/7/", stock: { total: 41 }, suppliers: [{ supplier: "Lumen", sku: "LO-1", mpn: null }] } };
      if (path.endsWith("/inventree")) return Promise.reject(new OsError("upstream down", 502, "integration_upstream"));
      return { items: [], next_cursor: null };
    };
    render(<InboundPage {...props()} />);
    const g = await grid();
    expect(g.querySelector(".lt-band.on")!.textContent).toBe("InvenTree (warehouse)");
    await waitFor(() => expect(g.querySelector('[data-key="l1"]')!.textContent).toContain("41pcs"));
    expect(g.querySelector('[data-key="l1"]')!.textContent).toContain("Lumen · LO-1");
    expect(g.querySelector('[data-key="l1"] a[href="https://inventree.test/part/7/"]')).toBeTruthy();
    await waitFor(() => expect(g.querySelector('[data-key="l2"] [aria-label="InvenTree unavailable"]')).toBeTruthy());
    resetWarehouses();
  });

  it("shows lots under their PO headers, foldable", async () => {
    render(<InboundPage {...props()} />);
    const g = await grid();
    const head = g.querySelector('[data-key="po:PO-1001"]')!;
    expect(head.textContent).toContain("Lumen Optics");
    expect(head.textContent).toContain("2 lots");
    expect(g.querySelector('[data-key="l1"]')!.textContent).toContain("Expected");
    fireEvent.click(within(head as HTMLElement).getByRole("button", { name: "Collapse PO-1001" }));
    expect(g.querySelector('[data-key="l1"]')).toBeNull();
    expect(screen.getByText(/6 lots · 4 POs/)).toBeTruthy();
  });

  it("filters by stage and supplier", async () => {
    render(<InboundPage {...props()} />);
    const g = await grid();
    fireEvent.click(screen.getByRole("button", { name: /^Quarantined/ }));
    await waitFor(() => expect(g.querySelectorAll(".ord-lotrow")).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    fireEvent.change(screen.getByLabelText("Supplier"), { target: { value: "Wirecraft" } });
    await waitFor(() => expect(g.querySelectorAll(".ord-lotrow")).toHaveLength(1));
    expect(g.textContent).toContain("LOT-C1");
  });

  it("the lot code opens the lot entity", async () => {
    const p = props();
    render(<InboundPage {...p} />);
    const g = await grid();
    fireEvent.click(within(g).getByText("LOT-B2"));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "lot", id: "l4" } });
  });

  it("Receive records the move, status and lot patch, optimistically", async () => {
    let release: () => void = () => {};
    fake.onWrite = (_m, path) => (path === "/stock-moves" ? null : new Promise<void>((r) => (release = r)));
    render(<InboundPage {...props()} />);
    const g = await grid();
    fireEvent.click(within(g.querySelector('[data-key="l1"]') as HTMLElement).getByRole("button", { name: "Receive" }));
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-A1" });
    expect((within(panel).getByLabelText("Qty received") as HTMLInputElement).value).toBe("40");
    expect((within(panel).getByLabelText("Receive into") as HTMLSelectElement).value).toBe("L-a1");
    fireEvent.change(within(panel).getByLabelText("Qty received"), { target: { value: "39" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Receive" }));
    await waitFor(() => expect(g.querySelector('[data-key="l1"]')!.textContent).toContain("Received"));
    expect(fake.calls.filter((c) => c.method !== "GET").map((c) => c.path)).toEqual(["/stock-moves", "/lots/l1/status"]);
    await act(async () => release());
    await waitFor(() => expect(fake.calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    await act(async () => release());
    expect(fake.calls.find((c) => c.path === "/stock-moves")!.body).toMatchObject({ kind: "receive", qty: 39, to_location_id: "L-a1", lot_id: "l1" });
  });

  it("Quarantine needs a reason; a refusal rolls back and offers retry", async () => {
    fake.onWrite = () => Promise.reject(Object.assign(new Error("lot is locked"), { status: 409 }));
    render(<InboundPage {...props()} />);
    const g = await grid();
    fireEvent.click(within(g.querySelector('[data-key="l2"]') as HTMLElement).getByRole("button", { name: "Quarantine" }));
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-A2" });
    const go = within(panel).getByRole("button", { name: "Quarantine" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText("Reason"), { target: { value: "cracked frames" } });
    fireEvent.click(go);
    expect((await within(panel).findByRole("alert")).textContent).toContain("lot is locked");
    expect(g.querySelector('[data-key="l2"]')!.textContent).toContain("Received");
    expect(fake.calls.find((c) => c.method === "POST")!.body).toEqual({ status: "quarantined", note: "cracked frames" });
  });

  it("the lot's history is fetched when it is selected", async () => {
    fake.onQuery = (path) =>
      path === "/audit"
        ? { items: [{ id: "a1", seq: 3, action: "lot.status_changed", payload: { status: "received", note: "Held for incoming inspection" }, person_id: "p-ada", agent_id: null, occurred_at: "2026-10-12T00:00:00Z" }], next_cursor: null }
        : { items: [], next_cursor: null };
    render(<InboundPage {...props()} />);
    const g = await grid();
    expect(fake.calls.some((c) => c.path === "/audit")).toBe(false);
    fireEvent.click(g.querySelector('[data-key="l2"]')!);
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-A2" });
    await within(panel).findByText(/Held for incoming inspection/);
    expect(fake.calls.find((c) => c.path === "/audit")!.query).toMatchObject({ entity_type: "lot", entity_id: "l2" });
  });

  it("selecting a PO header shows the PO summary", async () => {
    render(<InboundPage {...props()} />);
    const g = await grid();
    fireEvent.click(g.querySelector('[data-key="po:PO-1002"]')!);
    const panel = await screen.findByRole("complementary", { name: "PO PO-1002" });
    expect(panel.textContent).toContain("Fastenal");
    fireEvent.click(within(panel).getByText("LOT-B1"));
    await screen.findByRole("complementary", { name: "Lot LOT-B1" });
  });
});
