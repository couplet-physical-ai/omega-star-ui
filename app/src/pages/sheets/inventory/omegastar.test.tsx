// Inventory against Omegastar's own JSON (captured from a local Omegastar, seed_demo) as the
// mirror: the page rows, a count as an adjust move from the server's quantity now, the reorder
// point, the error card, and the page tools on the same data.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import fixture from "./fixtures/omegastar-local.json";

vi.mock("../../../omega/store", () => {
  const debounce = <A extends unknown[]>(fn: (...a: A) => void) => Object.assign((...a: A) => fn(...a), { flush: () => {}, cancel: () => {} });
  return { store: { get: vi.fn(async () => undefined), set: vi.fn(async () => {}), sync: async () => {} }, debounce };
});
vi.mock("../../tools", () => ({ TAB_ARG: { type: "string" } }));

import { mirror, setDataBackend, type Location, type OsMirror, type Part, type StockLevel } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import { answerFromMirror } from "../live/fixtures";
import InventoryPage from "../InventoryPage";
import { sheetsTools } from "../tools";
import type { ToolContext } from "../../toolTypes";
import { partRows, locRows, type InvData } from "./model";
import { errorLine, explain, recordCount, setReorderPoint, withReorder } from "./omegastar";

const parts = fixture.parts as unknown as Part[];
const locations = fixture.locations as unknown as Location[];
const levels = fixture["stock-levels"] as unknown as StockLevel[];
const pn = (n: string) => parts.find((p) => p.part_number === n)!;
const code = (c: string) => locations.find((l) => l.code === c)!;

const osMirror = (): OsMirror => ({
  seq: 9,
  entities: structuredClone({ parts, locations, stock_levels: levels, lots: fixture.lots, scans: fixture.scans, agents: fixture.agents }) as OsMirror["entities"],
});

function invData(): InvData {
  const levelsByPart = new Map<string, StockLevel[]>();
  for (const l of levels) levelsByPart.set(l.part_id, [...(levelsByPart.get(l.part_id) ?? []), l]);
  return { parts, locations, levelsByPart, locById: new Map(locations.map((l) => [l.id, l])) };
}

let fake: FakeData;
beforeEach(() => {
  mirror.dispose();
  fake = fakeData({ status: signedInStatus({ serverUrl: "http://127.0.0.1:8080" }), mirror: osMirror() });
  fake.onQuery = answerFromMirror(() => fake.mirrorValue);
  setDataBackend(fake);
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("Omegastar's JSON → inventory rows", () => {
  it("totals per part, reorder status from attrs, Out for a stocked part with no stock", () => {
    const rows = new Map(partRows(invData()).map((r) => [r.part.part_number, r]));
    expect(rows.get("CBL-CAT6A")).toMatchObject({ qty: 481, reorder: 500, uom: "m", status: "Low" });
    expect(rows.get("DEXI5-BATT")).toMatchObject({ qty: 1101, reorder: 8, status: "OK" });
    expect(rows.get("TES-VSL")).toMatchObject({ qty: 0, reorder: 2, status: "Out" });
    expect(rows.get("P3-UNIT")!.levels).toHaveLength(8);
  });

  it("a warehouse covers its bins; location rows are per bin", () => {
    const marfa = partRows(invData(), code("WH-MARFA").id);
    expect(marfa.map((r) => [r.part.part_number, r.qty])).toEqual([
      ["CBL-CAT6A", 267],
      ["DEXI5-BATT", 381],
    ]);
    const bins = locRows(marfa).map((r) => [r.part.part_number, r.location?.code, r.qty]);
    expect(bins).toEqual(expect.arrayContaining([["CBL-CAT6A", "WH-MARFA-06", 200.25], ["CBL-CAT6A", "WH-MARFA-07", 66.75], ["DEXI5-BATT", "WH-MARFA-06", 381]]));
  });
});

describe("a count is an adjust stock move from Omegastar's quantity now", () => {
  const cat6At = (c: string) => levels.find((l) => l.part_id === pn("CBL-CAT6A").id && l.location_id === code(c).id)!;

  it("reads the level fresh, then posts the difference (UUIDv7 id)", async () => {
    await mirror.ready();
    const r = await recordCount(cat6At("WH-AUS-02"), 160, "cycle count");
    expect(r).toMatchObject({ before: 158.25, after: 160, move: { kind: "adjust", qty: 1.75, to_location_id: code("WH-AUS-02").id, reference: "cycle count" } });
    expect(r.move!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(fake.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /stock-levels", "POST /stock-moves"]);
    expect(fake.calls[0].opts).toEqual({ maxAgeMs: 0 });
  });

  it("someone moved stock meanwhile: the move is from the server's number; equal is nothing", async () => {
    await mirror.ready();
    fake.onQuery = () => ({ items: [{ ...cat6At("WH-AUS-07"), qty: 50 }] });
    const fewer = await recordCount(cat6At("WH-AUS-07"), 45, "c");
    expect(fewer.move).toMatchObject({ qty: 5, from_location_id: code("WH-AUS-07").id });
    expect(fewer.move).not.toHaveProperty("to_location_id");
    const same = await recordCount(cat6At("WH-AUS-07"), 50, "c");
    expect(same).toEqual({ move: null, before: 50, after: 50 });
  });
});

describe("the reorder point", () => {
  it("keeps the other attrs and the attr's type", () => {
    expect(withReorder({ uom: "m", reorder_point: "500" }, 450)).toEqual({ uom: "m", reorder_point: "450" });
    expect(withReorder({ reorder_point: 3 }, 4)).toEqual({ reorder_point: 4 });
    expect(withReorder(null, 1)).toEqual({ reorder_point: "1" });
  });

  it("PATCHes the attrs read fresh from Omegastar", async () => {
    await mirror.ready();
    const p = pn("DEXI5-BATT");
    fake.onQuery = () => ({ ...p, attrs: { ...p.attrs, owner: "ops" } });
    await setReorderPoint(p, 12);
    expect(fake.calls.at(-1)).toMatchObject({ method: "PATCH", path: `/parts/${p.id}`, body: { attrs: { demo: "true", uom: "ea", owner: "ops", reorder_point: "12" } } });
  });
});

describe("errors", () => {
  it("keep the server's hint, or get one by status", () => {
    expect(explain({ status: 409, code: "conflict", message: "stale", hint: "read again" }).hint).toBe("read again");
    expect(explain({ status: 401, code: "unauthorized", message: "bad key" }).hint).toMatch(/sign in again/);
    expect(errorLine({ status: 403, code: "forbidden", message: "no" })).toBe("no (403 forbidden). This account can't make that change in Omega Star.");
    expect(explain("unauthorized: key revoked (sign in again)")).toMatchObject({ code: "unauthorized", message: "key revoked", hint: "sign in again" });
  });
});

const props = () => ({
  tab: { id: "t-inv", page: { kind: "inventory.sheet" }, title: "Inventory", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "s", name: "S", icon: "x", color: "amber" as const, lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
});

describe("the page", () => {
  it("shows Omegastar's rows (no server address, no Live chip) and refreshes from ⋯", async () => {
    render(<InventoryPage {...props()} />);
    await screen.findByText("Shielded Cat6A cable");
    expect(document.querySelector(".lt-live")).toBeNull(); // DESIGN §5: the Live chip is cut
    expect(document.body.textContent).not.toContain("127.0.0.1");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Refresh from Omega Star" }));
    expect(fake.calls.some((c) => c.method === "SYNC")).toBe(true);
  });

  it("a failed sync: the error card in words (details folded), the last good rows kept", async () => {
    fake.current = { ...fake.current, error: "unauthorized: Omegastar refused the pasted key (sign in again)" };
    render(<InventoryPage {...props()} />);
    const card = await screen.findByRole("alert");
    expect(within(card).getByText("Omega Star needs you to sign in again")).toBeTruthy();
    expect(within(card).getByText(/Sign in again\./)).toBeTruthy();
    expect(card.querySelector("details")!.textContent).toMatch(/Omegastar refused the pasted key \(unauthorized\)/);
    expect(within(card).getByRole("button", { name: /Account settings/ })).toBeTruthy();
    expect(screen.getByText("Shielded Cat6A cable")).toBeTruthy();
    expect(card.textContent).toMatch(/Showing (the last loaded data|data from)/);
    fireEvent.click(within(card).getByRole("button", { name: /Retry/ }));
    expect(fake.calls.some((c) => c.method === "SYNC")).toBe(true);
  });

  it("a write still on its way shows its row as pending", async () => {
    fake.onWrite = () => new Promise(() => {});
    const { container } = render(<InventoryPage {...props()} />);
    await screen.findByText("Shielded Cat6A cable");
    const lvl = levels.find((l) => l.part_id === pn("CBL-CAT6A").id)!;
    void recordCount(lvl, 1, "t");
    await waitFor(() => expect(container.querySelector(`[data-key="${pn("CBL-CAT6A").id}"]`)!.className).toContain("lt-pending"));
  });
});

const ctx = { findTab: async () => null } as unknown as ToolContext;
const tool = (name: string) => sheetsTools.find((t) => t.name === name)!;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (name: string, args: Record<string, unknown>) => tool(name).run(args, ctx) as Promise<any>;

describe("page tools on Omegastar", () => {
  it("inventory_query says where the rows come from, with warehouses and bins", async () => {
    const r = await run("inventory_query", { location: "WH-MARFA", view: "location" });
    expect(r).toMatchObject({ source: "omegastar", server: "127.0.0.1:8080", matched: 3 });
    expect(r.warehouses).toContain("Marfa warehouse");
    expect(r.rows[0]).toMatchObject({ warehouse: "Marfa warehouse", countable: true });
  });

  it("inventory_update: bins by code, a warehouse with two bins is ambiguous, moves carry before/after", async () => {
    await expect(run("inventory_update", { part: "CBL-CAT6A", location: "WH-MARFA", onHand: 1 })).rejects.toThrow(/2 stock records/);
    const r = await run("inventory_update", { part: "cbl-cat6a", location: "WH-MARFA-06", onHand: 200 });
    expect(r.moves).toEqual([expect.objectContaining({ part: "CBL-CAT6A", at: "WH-MARFA-06 · LOT-2026-FL0128", before: 200.25, after: 200, qty: 0.25 })]);
  });

  it("a server error reaches the agent with its code, hint and what was already recorded", async () => {
    let n = 0;
    fake.onWrite = () => (n++ ? Promise.reject({ status: 401, code: "unauthorized", message: "key revoked" }) : null);
    const updates = [
      { part: "DEXI5-BATT", location: "WH-ELP-04", onHand: 350 },
      { part: "DEXI5-BATT", location: "WH-MIA-08", onHand: 80 },
    ];
    await expect(run("inventory_update", { updates })).rejects.toThrow(/^DEXI5-BATT at WH-MIA-08 · LOT-2026-FL0136: key revoked \(401 unauthorized\)\. Omega Star refused the key: .*\(1 earlier move was recorded\)$/);
  });
});
