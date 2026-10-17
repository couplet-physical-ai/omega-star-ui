// InvenTree's warehouse view on Procurement's part lines: by Omegastar part or by part number,
// cached per session, at most 4 reads at once, and quiet when InvenTree is unavailable.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { mirror, OsError, setDataBackend, type QueryParams } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import { resetWarehouses, warehouseOf } from "./inventree";
import { WarehouseLine } from "./Warehouse";

const IT = { id: 7, ipn: "P3-LENS-01", units: "pcs", in_stock: 41, url: "https://inventree.test/part/7/", stock: { total: 40, by_location: [] }, suppliers: [{ supplier: "Lumen", sku: "LO-1", mpn: "FL-200" }] };

let fake: FakeData;
beforeEach(() => {
  mirror.dispose();
  resetWarehouses();
  fake = fakeData({ status: signedInStatus() });
  setDataBackend(fake);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mirror.dispose();
  setDataBackend(null);
});

const paths = () => fake.calls.filter((c) => c.method === "GET").map((c) => c.path);

describe("warehouseOf", () => {
  it("an Omegastar part: its linked InvenTree part, stock total and suppliers", async () => {
    fake.onQuery = (p) => (p === "/parts/p-lens/inventree" ? { link: { inventree_part_id: 7, matched_by: "ipn" }, inventree: IT } : null);
    const w = await warehouseOf({ partId: "p-lens", partNumber: "P3-LENS-01" });
    expect(w).toEqual({ kind: "ok", id: 7, total: 40, units: "pcs", suppliers: IT.suppliers, url: IT.url, truncated: false });
    await warehouseOf({ partId: "p-lens", partNumber: "P3-LENS-01" });
    expect(paths()).toEqual(["/parts/p-lens/inventree"]);
  });

  it("a part number alone: InvenTree's part with that IPN, stock summed over pages", async () => {
    fake.onQuery = (p: string, q?: QueryParams) => {
      if (p === "/integrations/inventree/parts") return { items: [{ ...IT, ipn: "p3-lens-01x" }, { ...IT, id: 9, ipn: "p3-lens-01", in_stock: null, suppliers: undefined }] };
      if (p === "/integrations/inventree/stock") return q?.offset === 0 ? { items: [{ quantity: 5 }, { quantity: 2.5 }], next_offset: 2 } : { items: [{ quantity: 1 }], next_offset: null };
      return null;
    };
    const w = await warehouseOf({ partNumber: "P3-LENS-01" });
    expect(w).toMatchObject({ kind: "ok", id: 9, total: 8.5, suppliers: [] });
    expect(fake.calls.filter((c) => c.path === "/integrations/inventree/stock").map((c) => c.query)).toEqual([
      { part_id: 9, limit: 200, offset: 0 },
      { part_id: 9, limit: 200, offset: 2 },
    ]);
    expect(await warehouseOf({ partNumber: "NOPE" })).toEqual({ kind: "none" });
  });

  it("503: unavailable for the session, without asking again", async () => {
    fake.onQuery = () => Promise.reject(new OsError("InvenTree is not configured", 503, "integration_not_configured"));
    expect(await warehouseOf({ partId: "a", partNumber: "A" })).toMatchObject({ kind: "unavailable" });
    expect(await warehouseOf({ partId: "b", partNumber: "B" })).toMatchObject({ kind: "unavailable" });
    expect(paths()).toHaveLength(1);
  });

  it("502/504: unavailable, asked again after a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fake.onQuery = () => Promise.reject(new OsError("upstream timed out", 504, "integration_upstream"));
    expect(await warehouseOf({ partId: "a", partNumber: "A" })).toMatchObject({ kind: "unavailable", why: "InvenTree didn't answer (504 integration_upstream)." });
    await warehouseOf({ partId: "a", partNumber: "A" });
    expect(paths()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 61_000);
    await warehouseOf({ partId: "a", partNumber: "A" });
    expect(paths()).toHaveLength(2);
  });

  it("at most 4 reads at once", async () => {
    let active = 0;
    let most = 0;
    const waiting: (() => void)[] = [];
    fake.onQuery = () => {
      most = Math.max(most, ++active);
      return new Promise((r) => waiting.push(() => (active--, r({ link: null, inventree: null }))));
    };
    const all = Promise.all(Array.from({ length: 10 }, (_, i) => warehouseOf({ partId: `p${i}`, partNumber: `P${i}` })));
    await waitFor(() => expect(waiting.length).toBe(4));
    while (waiting.length) {
      waiting.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(await all).toHaveLength(10);
    expect(most).toBe(4);
  });
});

describe("WarehouseLine", () => {
  it("says the stock in words (PO-13): on hand, the supplier and a link to the warehouse", async () => {
    fake.onQuery = (p) => (p === "/integrations/inventree/parts" ? { items: [IT] } : null);
    render(<WarehouseLine part={{ partNumber: "P3-LENS-01" }} />);
    const line = await screen.findByLabelText("Warehouse stock for P3-LENS-01");
    await waitFor(() => expect(line.textContent).toMatch(/^Warehouse stock: 41\b.* on hand/));
    expect(line.textContent).not.toMatch(/InvenTree/);
    expect(screen.getByText("Lumen LO-1").getAttribute("title")).toBe("Lumen · LO-1 · FL-200");
    expect(screen.getByRole("link", { name: /Open in InvenTree/ }).getAttribute("href")).toBe(IT.url);
  });

  it("says when stock can't be read, and nothing when signed out", async () => {
    fake.onQuery = () => Promise.reject(new OsError("bad gateway", 502, "integration_upstream"));
    render(<WarehouseLine part={{ partNumber: "X-1" }} />);
    expect(await screen.findByText("Warehouse stock unavailable right now")).toBeTruthy();
    cleanup();
    mirror.dispose();
    fake.current = { ...fake.current, signedIn: false };
    const { container } = render(<WarehouseLine part={{ partNumber: "X-2" }} />);
    await waitFor(() => expect(container.textContent).toBe(""));
    expect(fake.calls.filter((c) => c.query?.q === "X-2")).toEqual([]);
  });
});
