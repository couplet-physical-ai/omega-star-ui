import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("../../../omega/store", () => {
  const debounce = <A extends unknown[]>(fn: (...a: A) => void) => {
    const d = (...a: A) => fn(...a);
    d.flush = () => {};
    return d;
  };
  return { store: { get: vi.fn(async () => undefined), set: vi.fn(async () => {}) }, debounce };
});

import { available, mergeRows, sampleItems, statusOf, toRows, view, type Item } from "./data";
import InventoryPage from "../InventoryPage";
import { store } from "../../../omega/store";

afterEach(cleanup);

const props = {
  tab: { id: "t-inv", page: { kind: "inventory.sheet" }, title: "Inventory", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "procurement", name: "Procurement & Inventory", icon: "package", color: "amber" as const, lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
};

describe("inventory data", () => {
  it("generates ~300 unique rows deterministically", () => {
    const a = sampleItems();
    const b = sampleItems();
    expect(a).toHaveLength(300);
    expect(a).toEqual(b);
    expect(new Set(a.map((i) => i.part)).size).toBe(300);
  });
  it("has every status in the sample", () => {
    const s = new Set(sampleItems().map(statusOf));
    expect([...s].sort()).toEqual(["Low", "OK", "Out"]);
  });
  it("status: Out at zero available, Low at or under the reorder point", () => {
    const base = sampleItems(1)[0];
    const it = (onHand: number, reserved: number, reorder: number): Item => ({ ...base, onHand, reserved, reorder });
    expect(statusOf(it(0, 0, 5))).toBe("Out");
    expect(statusOf(it(5, 5, 1))).toBe("Out");
    expect(statusOf(it(10, 5, 5))).toBe("Low");
    expect(statusOf(it(20, 5, 5))).toBe("OK");
    expect(available(it(20, 5, 5))).toBe(15);
  });
  it("filters by search, location and status and sorts", () => {
    const items = sampleItems();
    const lens = view(items, { q: "fresnel", warehouse: "", status: "" }, null);
    expect(lens.length).toBeGreaterThan(0);
    expect(lens.every((i) => i.desc.toLowerCase().includes("fresnel"))).toBe(true);
    const out = view(items, { q: "", warehouse: "Hondo WH-A", status: "Out" }, null);
    expect(out.every((i) => i.warehouse === "Hondo WH-A" && statusOf(i) === "Out")).toBe(true);
    const sorted = view(items, { q: "", warehouse: "", status: "" }, { key: "onHand", dir: -1 });
    expect(sorted[0].onHand).toBeGreaterThanOrEqual(sorted[sorted.length - 1].onHand);
  });
  it("exports a header row plus one row per item", () => {
    const rows = toRows(sampleItems(5));
    expect(rows).toHaveLength(6);
    expect(rows[0][0]).toBe("Part no.");
  });
  it("merges an imported table by part number", () => {
    const items = sampleItems(3);
    const res = mergeRows(items, [
      ["Part no.", "On hand", "Description"],
      [items[0].part, 999, null],
      ["NEW-PART-1", 4, "New thing"],
    ]);
    expect(res.updated).toBe(1);
    expect(res.added).toBe(1);
    expect(res.items[0].onHand).toBe(999);
    expect(res.items[0].desc).toBe(items[0].desc);
    expect(res.items.at(-1)!.part).toBe("NEW-PART-1");
  });
});

describe("InventoryPage", () => {
  it("renders the sample, labelled, and filters by status", async () => {
    render(<InventoryPage {...props} />);
    await screen.findByText("Sample data — connect NetSuite");
    expect(screen.getByText(/of 300 parts/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Out/ }));
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.textContent!.includes("Out"))).toBe(true);
  });

  it("edits On hand inline and persists", async () => {
    render(<InventoryPage {...props} />);
    await screen.findByText(/of 300 parts/);
    const first = screen.getAllByTitle("Edit on hand")[0];
    fireEvent.click(first);
    const input = screen.getByLabelText(/^On hand for/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "1234" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByText(/1 edited locally/)).toBeTruthy());
    const saved = vi.mocked(store.set).mock.calls.at(-1)!;
    expect(saved[0]).toBe("inventory.sheet/t-inv");
    expect((saved[1] as { items: Item[] }).items.some((i) => i.onHand === 1234 && i.edited)).toBe(true);
  });

  it("search narrows the rows", async () => {
    render(<InventoryPage {...props} />);
    await screen.findByText(/of 300 parts/);
    fireEvent.change(screen.getByLabelText("Search inventory"), { target: { value: "GO2-FOOT" } });
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.textContent!.includes("GO2-FOOT"))).toBe(true);
  });
});
