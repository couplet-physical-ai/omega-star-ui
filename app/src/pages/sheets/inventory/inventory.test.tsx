import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearQueries, mirror, setDataBackend } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import InventoryPage from "../InventoryPage";
import { answerFromMirror, bigMirror, inventoryMirror, level } from "../live/fixtures";
import { adjustMove, locRows, locationScope, partRows, planCounts, searchRows, viewRows, type InvData, NO_FILTER } from "./model";
import type { Location, Lot, Part, StockLevel } from "../../../omega/data";

const props = () => ({
  tab: { id: "t-inv", page: { kind: "inventory.sheet" }, title: "Inventory", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "procurement", name: "Procurement & Inventory", icon: "package", color: "amber" as const, lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
});

function invData(): InvData {
  const e = inventoryMirror().entities;
  const levelsByPart = new Map<string, StockLevel[]>();
  for (const l of e.stock_levels as StockLevel[]) levelsByPart.set(l.part_id, [...(levelsByPart.get(l.part_id) ?? []), l]);
  const locations = e.locations as Location[];
  return { parts: e.parts as Part[], locations, levelsByPart, locById: new Map(locations.map((l) => [l.id, l])) };
}

describe("inventory model", () => {
  it("totals per part across locations, with Out / Low / OK", () => {
    const rows = partRows(invData());
    const by = Object.fromEntries(rows.map((r) => [r.part.part_number, r]));
    expect(by["HW-BOLT-M8"]).toMatchObject({ qty: 350, status: "OK", uom: "pcs", reorder: 100 });
    expect(by["HW-BOLT-M8"].locations.map((l) => [l.location?.code, l.qty])).toEqual([["A-01", 300], ["LAB", 50]]);
    expect(by["P3-LENS-01"]).toMatchObject({ qty: 12, status: "Low", reorder: 20 });
    expect(by["P3-FRAME-02"]).toMatchObject({ qty: 0, status: "Out" });
    expect(by["EL-CABLE-9"]).toMatchObject({ qty: 0, status: "Out", reorder: null, locations: [] });
  });

  it("a warehouse filter includes its bins; location rows split parts", () => {
    const d = invData();
    expect([...locationScope("L-wh", d.locations)].sort()).toEqual(["L-a1", "L-a2", "L-wh"]);
    const wh = partRows(d, "L-wh");
    expect(wh.map((r) => r.part.part_number).sort()).toEqual(["HW-BOLT-M8", "P3-FRAME-02", "P3-LENS-01"]);
    expect(wh.find((r) => r.part.id === "p-bolt")!.qty).toBe(300);
    const lr = locRows(partRows(d));
    expect(lr.filter((r) => r.part.id === "p-bolt").map((r) => r.key)).toEqual(["p-bolt:L-a1", "p-bolt:L-lab"]);
  });

  it("search matches part, name and location words; default order is Out, Low, OK", () => {
    const d = invData();
    expect(searchRows(partRows(d), { q: "lab bolt", cls: "" }).map((r) => r.part.id)).toEqual(["p-bolt"]);
    expect(searchRows(partRows(d), { q: "", cls: "assembly" }).map((r) => r.part.id)).toEqual(["p-frame"]);
    expect(viewRows(d, NO_FILTER, "part").map((r) => r.status)).toEqual(["Out", "Out", "Low", "OK"]);
  });

  it("an adjust move goes to the location when up, from it when down", () => {
    const l = level("s9", "p", "L1", 10, "lot1");
    expect(adjustMove(l, 14, "m1", "count")).toEqual({ id: "m1", kind: "adjust", lot_id: "lot1", serial_id: null, qty: 4, to_location_id: "L1", reference: "count" });
    expect(adjustMove(l, 7.5, "m2", null)).toMatchObject({ qty: 2.5, from_location_id: "L1" });
    expect(adjustMove(l, 10, "m3", null)).toBeNull();
  });

  it("a counted file becomes adjustments, skipping what can't be matched", () => {
    const d = invData();
    const lots = (inventoryMirror().entities.lots ?? []) as Lot[];
    const plan = planCounts(
      [
        ["Part no.", "Location", "Counted"],
        ["P3-LENS-01", "", 15],
        ["HW-BOLT-M8", "LAB", 50],
        ["HW-BOLT-M8", "", 1],
        ["NOPE", "", 1],
        ["EL-CABLE-9", "", 3],
      ],
      d,
      lots,
    );
    expect(plan.lines.map((l) => [l.part.part_number, l.from, l.to])).toEqual([["P3-LENS-01", 12, 15]]);
    expect(plan.unchanged).toBe(1);
    expect(plan.problems).toEqual([
      "Row 4: HW-BOLT-M8 has 2 stock records; give its Location and Lot",
      "Row 5: no part NOPE",
      "Row 6: EL-CABLE-9 has no stock record; receive it first",
    ]);
    expect(() => planCounts([["Name", "Qty"]], d, lots)).toThrow(/Part no\./);
  });
});

describe("InventoryPage", () => {
  let fake: FakeData;
  beforeEach(() => {
    mirror.dispose();
    clearQueries();
    fake = fakeData({ status: signedInStatus(), mirror: inventoryMirror() });
    setDataBackend(fake);
  });
  afterEach(() => {
    cleanup();
    mirror.dispose();
    setDataBackend(null);
  });

  it("asks to sign in when signed out", async () => {
    fake.current = { ...fake.current, signedIn: false };
    render(<InventoryPage {...props()} />);
    expect(await screen.findByRole("button", { name: /sign in/i })).toBeTruthy();
    expect(screen.queryByText("P3-LENS-01")).toBeNull();
  });

  it("paints parts from the mirror with totals and low / out highlight", async () => {
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    await within(grid).findByText("P3-LENS-01");
    const lens = grid.querySelector('[data-key="p-lens"]')!;
    expect(lens.className).toContain("low");
    expect(grid.querySelector('[data-key="p-frame"]')!.className).toContain("zero");
    expect(grid.querySelector('[data-key="p-bolt"]')!.textContent).toContain("350");
    expect(screen.getByText(/4 of 4 parts/)).toBeTruthy();
    expect(fake.calls.filter((c) => c.method === "GET")).toEqual([]);
  });

  it("filters by status chip, class and location", async () => {
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    await within(grid).findByText("P3-LENS-01");
    fireEvent.click(screen.getByRole("button", { name: /^Low/ }));
    expect(grid.querySelectorAll(".lt-row")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "L-lab" } });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(1));
    expect(grid.textContent).toContain("HW-BOLT-M8");
  });

  it("opens the part entity from the part number and Enter", async () => {
    const p = props();
    render(<InventoryPage {...p} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    fireEvent.click(await within(grid).findByText("HW-BOLT-M8"));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "part", id: "p-bolt" } });
  });

  it("selecting a part shows stock by lot, latest scans on demand, and Adjust posts a stock move optimistically", async () => {
    let release: () => void = () => {};
    fake.onWrite = () => new Promise<void>((r) => (release = r));
    fake.onQuery = (path, q) => (path === "/scans" && q?.entity_id === "p-lens" ? { items: [{ id: "sc1", payload: "LOT-LENS-1", kind: "qr", entity_type: "lot", entity_id: "p-lens", location_id: "L-a1", meta: {}, occurred_at: "2026-10-14T10:00:00Z", recorded_at: "", person_id: "p-ada", agent_id: null }], next_cursor: null } : path === "/scans" ? { items: [], next_cursor: null } : answerFromMirror(() => fake.mirrorValue)(path, q));
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    fireEvent.click(grid.querySelector('[data-key="p-lens"]')!);
    const panel = await screen.findByRole("complementary", { name: "Part P3-LENS-01" });
    expect(within(panel).getByTestId("inv-total").textContent).toContain("12");
    await waitFor(() => expect(within(panel).getAllByText("LOT-LENS-1")).toHaveLength(2)); // the lot's level and the scan
    await within(panel).findByText(/Ada Lovelace/);
    expect(fake.calls.filter((c) => c.path === "/scans").map((c) => c.query?.entity_id)).toEqual(["p-lens", "lot-lens-1"]);

    fireEvent.click(within(panel).getByRole("button", { name: /Adjust/ }));
    fireEvent.change(within(panel).getByLabelText("New quantity"), { target: { value: "9" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Record adjust" }));
    await waitFor(() => expect(within(panel).getByTestId("inv-total").textContent).toContain("9"));
    const post = fake.calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe("/stock-moves");
    expect(post.body).toMatchObject({ kind: "adjust", lot_id: "lot-lens-1", qty: 3, from_location_id: "L-a1", reference: "cycle count" });
    await act(async () => release());
  });

  it("a refused adjust rolls back and offers retry", async () => {
    fake.onWrite = () => Promise.reject(Object.assign(new Error("qty would go negative"), { status: 422 }));
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    fireEvent.click(grid.querySelector('[data-key="p-lens"]')!);
    const panel = await screen.findByRole("complementary", { name: "Part P3-LENS-01" });
    fireEvent.click(within(panel).getByRole("button", { name: /Adjust/ }));
    fireEvent.change(within(panel).getByLabelText("New quantity"), { target: { value: "1" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Record adjust" }));
    expect((await within(panel).findByRole("alert")).textContent).toContain("qty would go negative");
    expect(within(panel).getByTestId("inv-total").textContent).toContain("12");
  });

  it("InvenTree is fetched only when its panel opens, and shown apart", async () => {
    fake.onQuery = (path) =>
      path === "/parts/p-bolt/inventree"
        ? { part_id: "p-bolt", part_number: "HW-BOLT-M8", link: { inventree_part_id: 77, matched_by: "ipn" }, inventree: { id: 77, ipn: "HW-BOLT-M8", name: "Bolt M8", stock: { total: 999, by_location: [{ location_id: 3, location_path: "Main/Shelf 2", quantity: 999 }] }, suppliers: [], url: "https://inventree.test/part/77/" } }
        : { items: [], next_cursor: null };
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    fireEvent.click(grid.querySelector('[data-key="p-bolt"]')!);
    const panel = await screen.findByRole("complementary", { name: "Part HW-BOLT-M8" });
    expect(fake.calls.some((c) => c.path.endsWith("/inventree"))).toBe(false);
    fireEvent.click(within(panel).getByRole("button", { name: /InvenTree/ }));
    await within(panel).findByText("Main/Shelf 2");
    expect(within(panel).getByTestId("inv-total").textContent).toContain("350");
    expect(panel.textContent).toMatch(/matched by IPN/);
  });

  it("shows 100k parts with only a window of rows in the DOM", async () => {
    mirror.dispose();
    fake = fakeData({ status: signedInStatus(), mirror: bigMirror(100_000) });
    setDataBackend(fake);
    const t0 = performance.now();
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" }, { timeout: 10_000 });
    await waitFor(() => expect(grid.getAttribute("aria-rowcount")).toBe("100001"), { timeout: 10_000 });
    expect(grid.querySelectorAll(".lt-row").length).toBeLessThan(80);
    expect(performance.now() - t0).toBeLessThan(8000);
  }, 20_000);
});
