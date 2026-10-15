// Inventory against Omegastar: server JSON captured from a local Omegastar (seed_demo) → page
// rows; the adjust stock move a count records; the page's live mode and its error banner; and
// the page tools on the same live source. A small in-memory Omegastar answers the calls.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import fixture from "./fixtures/omegastar-local.json";

const flags = vi.hoisted(() => ({ desktop: true, settings: null as unknown }));

vi.mock("../../../omega", async (orig) => ({
  ...(await orig<typeof import("../../../omega")>()),
  get isDesktop() {
    return flags.desktop;
  },
}));
vi.mock("../../../omega/store", () => {
  const debounce = <A extends unknown[]>(fn: (...a: A) => void) => {
    const d = (...a: A) => fn(...a);
    d.flush = () => {};
    d.cancel = () => {};
    return d;
  };
  return { store: { get: vi.fn(async () => undefined), set: vi.fn(async () => {}), sync: async () => {} }, debounce };
});
vi.mock("../../../shell/agent/api", () => ({
  agentApi: { isDesktop: true, settings: async () => flags.settings, setSettings: async () => flags.settings, onSettings: () => () => {} },
}));
// The one way out to Omegastar: the Rust command, faked here.
const server = vi.hoisted(() => ({ handle: null as null | ((m: never, p: string, b?: unknown) => Promise<unknown>) }));
vi.mock("../../../omega/connect", async (orig) => ({
  ...(await orig<typeof import("../../../omega/connect")>()),
  request: (_svc: string, m: never, p: string, b?: unknown) => server.handle!(m, p, b),
}));
vi.mock("../../tools", () => ({ TAB_ARG: { type: "string" } }));

import { DEFAULT_SETTINGS, type Settings } from "../../../omega/settings";
import { ConnectError, type Reply } from "../../../omega/connect";
import { adjustmentBody, fetchSnapshot, inventorySource, recordCount, resetLive, toItems, uuidv7, type Call, type RawLevel, type Snapshot } from "./omegastar";
import { statusOf, toRows } from "./data";
import InventoryPage from "../InventoryPage";
import { sheetsTools } from "../tools";
import type { ToolContext } from "../../toolTypes";

const URL_ = "http://127.0.0.1:8080";

function liveSettings(over: Partial<Settings["commission"]> = {}): Settings {
  const s = structuredClone(DEFAULT_SETTINGS);
  s.omegastar.url = URL_;
  s.secrets.omegastarKey = true;
  s.commission = { ...s.commission, ...over };
  return s;
}

const snap = (): Snapshot => ({
  parts: structuredClone(fixture.parts),
  locations: structuredClone(fixture.locations),
  lots: structuredClone(fixture.lots),
  levels: structuredClone(fixture["stock-levels"]) as RawLevel[],
  scans: structuredClone(fixture.scans),
  agents: structuredClone(fixture.agents),
  truncated: [],
});

/** An in-memory Omegastar over the fixture: lists paged by cursor, level filters, moves, part PATCH. */
function fakeOmegastar(pageSize = 3) {
  const db = snap();
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const moves: Record<string, unknown>[] = [];
  const lists: Record<string, () => unknown[]> = {
    "/api/v1/parts": () => db.parts,
    "/api/v1/locations": () => db.locations,
    "/api/v1/lots": () => db.lots,
    "/api/v1/stock-levels": () => db.levels,
    "/api/v1/scans": () => db.scans,
    "/api/v1/agents": () => db.agents,
  };
  const ok = (body: unknown, status = 200): Reply => ({ status, body, contentType: "application/json", ms: 1 });
  const call: Call = async (method, path, body) => {
    calls.push({ method, path, body });
    const [p, qs] = path.split("?");
    const q = new URLSearchParams(qs);
    if (method === "GET" && p === "/api/v1/stock-levels" && q.get("lot_id")) {
      const items = db.levels.filter((l) => l.lot_id === q.get("lot_id") && l.location_id === q.get("location_id"));
      return ok({ items, next_cursor: null });
    }
    if (method === "GET" && lists[p]) {
      const all = lists[p]().filter((x) => p !== "/api/v1/stock-levels" || (x as RawLevel).qty !== 0);
      const at = Number(q.get("cursor") ?? 0);
      const size = Math.min(pageSize, Number(q.get("limit") ?? 50));
      return ok({ items: all.slice(at, at + size), next_cursor: at + size < all.length ? String(at + size) : null });
    }
    if (method === "POST" && p === "/api/v1/stock-moves") {
      const m = body as { id: string; lot_id: string; qty: number; to_location_id?: string; from_location_id?: string };
      const loc = m.to_location_id ?? m.from_location_id!;
      const lv = db.levels.find((l) => l.lot_id === m.lot_id && l.location_id === loc);
      const d = m.to_location_id ? m.qty : -m.qty;
      if (lv) lv.qty += d;
      const row = { from_location_id: null, to_location_id: null, serial_id: null, occurred_at: "2026-10-15T16:20:00Z", recorded_at: "2026-10-15T16:20:00Z", ...m };
      moves.push(row);
      return ok(row, 201);
    }
    const part = /^\/api\/v1\/parts\/([^/]+)$/.exec(p);
    if (part) {
      const it = db.parts.find((x) => x.id === part[1]);
      if (!it) throw new ConnectError({ status: 404, code: "not_found", message: "part not found" });
      if (method === "PATCH") Object.assign(it, body as object);
      return ok(it);
    }
    throw new ConnectError({ status: 404, code: "not_found", message: `no route ${method} ${p}` });
  };
  return { db, call, calls, moves };
}

const byKey = (items: ReturnType<typeof toItems>, part: string, bin: string) => items.find((it) => it.part === part && it.bin === bin)!;

beforeEach(() => {
  flags.desktop = true;
  flags.settings = liveSettings();
  resetLive();
});
afterEach(cleanup);

describe("Omegastar → inventory rows", () => {
  it("joins stock levels with parts, locations, lots and scans", () => {
    const items = toItems(snap());
    // 4 DEXI5-BATT lot rows, 4 CBL-CAT6A, 8 P3-UNIT serials at 8 yards, and TES-VSL (stocked, none on hand).
    expect(items).toHaveLength(17);
    const cat = byKey(items, "CBL-CAT6A", "WH-AUS-02");
    expect(cat).toMatchObject({
      desc: "Shielded Cat6A cable",
      category: "component",
      warehouse: "Austin warehouse",
      lot: "LOT-2026-FL0151",
      onHand: 158.25,
      reserved: 0,
      reorder: 500,
      uom: "m",
      source: "Omegastar",
      partOnHand: 481,
      rfidAt: "2026-10-14T07:56:00Z",
      rfidBy: "go2-aus-1",
      live: { lotStatus: "released", readOnly: null },
    });
    // The reorder point is per part: 481 m across four bins is under 500 → Low everywhere.
    expect(items.filter((it) => it.part === "CBL-CAT6A").map(statusOf)).toEqual(["Low", "Low", "Low", "Low"]);
    expect(statusOf(byKey(items, "DEXI5-BATT", "WH-MIA-05"))).toBe("OK");
    expect(byKey(items, "DEXI5-BATT", "WH-MIA-05").rfidAt).toBe("2026-10-13T04:13:00Z");
  });

  it("serialized units share a read-only row; a stocked part with no stock is Out", () => {
    const items = toItems(snap());
    const unit = byKey(items, "P3-UNIT", "SITE-PECOS-YARD");
    expect(unit).toMatchObject({ warehouse: "Pecos site laydown yard", lot: "1 serial", onHand: 1, reorder: 0, uom: "ea" });
    expect(unit.live?.readOnly).toMatch(/Serialized/);
    const vsl = items.find((it) => it.part === "TES-VSL")!;
    expect(vsl).toMatchObject({ warehouse: "—", bin: "—", onHand: 0, reorder: 2 });
    expect(statusOf(vsl)).toBe("Out");
    expect(vsl.live?.readOnly).toMatch(/receive/);
  });

  it("follows next_cursor through every list (limit 200)", async () => {
    const fake = fakeOmegastar(2);
    const got = await fetchSnapshot(fake.call);
    expect(toItems(got)).toEqual(toItems(snap()));
    const levelPages = fake.calls.filter((c) => c.path.startsWith("/api/v1/stock-levels"));
    expect(levelPages).toHaveLength(8); // 16 levels, 2 a page
    expect(levelPages[1].path).toBe("/api/v1/stock-levels?limit=200&cursor=2");
    expect(got.truncated).toEqual([]);
  });

  it("exports a Lot column for live rows", () => {
    const t = toRows(toItems(snap()));
    expect(t[0].at(-1)).toBe("Lot");
    expect(t.find((r) => r[0] === "CBL-CAT6A" && r[4] === "WH-AUS-02")!.at(-1)).toBe("LOT-2026-FL0151");
  });
});

describe("a count is an adjust stock move", () => {
  const target = { lotId: "019f-lot", locationId: "019d-bin" };
  it("more than recorded: into the location", () => {
    const b = adjustmentBody(target, 12, 15.5, "01a1-id");
    expect(b).toEqual({ id: "01a1-id", kind: "adjust", lot_id: "019f-lot", qty: 3.5, to_location_id: "019d-bin", reference: "cycle-count · Omega Star Inventory: counted 15.5, was 12" });
  });
  it("fewer: out of the location; equal: nothing", () => {
    expect(adjustmentBody(target, 12, 9, "x")).toMatchObject({ kind: "adjust", qty: 3, from_location_id: "019d-bin" });
    expect(adjustmentBody(target, 12, 9, "x")).not.toHaveProperty("to_location_id");
    expect(adjustmentBody(target, 12, 12)).toBeNull();
  });
  it("ids are UUIDv7", () => {
    const ms = Date.UTC(2026, 9, 15);
    const id = uuidv7(ms, new Uint8Array(10).fill(0xff));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(id.replace(/-/g, "").slice(0, 12)).toBe(ms.toString(16).padStart(12, "0")); // the time comes first
    expect(uuidv7()).not.toBe(uuidv7());
  });
  it("reads Omegastar's quantity now, then posts the difference", async () => {
    const fake = fakeOmegastar();
    const row = byKey(toItems(snap()), "CBL-CAT6A", "WH-AUS-02");
    fake.db.levels.find((l) => l.id === fake.db.levels.find((x) => x.lot_id === row.live!.lotId && x.location_id === row.live!.locationId)!.id)!.qty = 160; // moved since the page loaded
    const r = await recordCount(fake.call, row, 150);
    expect(r).toMatchObject({ before: 160, after: 150 });
    expect(fake.calls.map((c) => `${c.method} ${c.path.split("?")[0]}`)).toEqual(["GET /api/v1/stock-levels", "POST /api/v1/stock-moves"]);
    expect(fake.calls[1].body).toMatchObject({ kind: "adjust", lot_id: row.live!.lotId, qty: 10, from_location_id: row.live!.locationId });
  });
  it("refuses serialized rows", async () => {
    const fake = fakeOmegastar();
    await expect(recordCount(fake.call, byKey(toItems(snap()), "P3-UNIT", "SITE-PECOS-YARD"), 0)).rejects.toThrow(/Serialized/);
    expect(fake.calls).toEqual([]);
  });
});

describe("which source", () => {
  it("sample without a key, a URL or the desktop app; live once set up; Mode overrides", () => {
    expect(inventorySource(null)).toBe("sample");
    expect(inventorySource(structuredClone(DEFAULT_SETTINGS))).toBe("sample");
    expect(inventorySource(liveSettings())).toBe("live");
    expect(inventorySource(liveSettings({ mode: "demo" }))).toBe("sample");
    flags.desktop = false;
    expect(inventorySource(liveSettings())).toBe("sample");
    expect(inventorySource(liveSettings({ mode: "live" }))).toBe("live");
  });
});

const props = {
  tab: { id: "t-inv", page: { kind: "inventory.sheet" }, title: "Inventory", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "procurement", name: "Procurement & Inventory", icon: "package", color: "amber" as const, lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
};

describe("the page, live", () => {
  it("shows Omegastar's rows with a Live pill; a count posts an adjust move", async () => {
    const fake = fakeOmegastar(200);
    server.handle = fake.call;
    render(<InventoryPage {...props} />);
    expect(await screen.findByText("Live · Omegastar 127.0.0.1:8080")).toBeTruthy();
    expect(screen.queryByText(/Sample data/)).toBeNull();
    await screen.findAllByText("CBL-CAT6A");
    expect(screen.getByText(/of 17 rows/)).toBeTruthy();
    // Serialized rows have no edit button.
    const buttons = screen.getAllByTitle("Record a count (an adjust stock move in Omegastar)");
    expect(buttons).toHaveLength(8);
    fireEvent.change(screen.getByLabelText("Search inventory"), { target: { value: "LOT-2026-FL0151" } });
    await waitFor(() => expect(screen.getAllByTitle("Record a count (an adjust stock move in Omegastar)")).toHaveLength(2));
    const cell = screen.getAllByTitle("Record a count (an adjust stock move in Omegastar)").find((b) => b.textContent?.startsWith("158.25"))!;
    fireEvent.click(cell);
    const input = screen.getByLabelText("On hand for CBL-CAT6A") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "150" } });
    fireEvent.keyDown(input, { key: "Escape" }); // Esc cancels: nothing posted
    expect(fake.moves).toHaveLength(0);
    fireEvent.click(screen.getAllByTitle("Record a count (an adjust stock move in Omegastar)").find((b) => b.textContent?.startsWith("158.25"))!);
    const again = screen.getByLabelText("On hand for CBL-CAT6A");
    fireEvent.change(again, { target: { value: "150" } });
    fireEvent.keyDown(again, { key: "Enter" });
    await screen.findByText(/Recorded a count of CBL-CAT6A: adjust −8.25 m/);
    expect(fake.moves).toEqual([expect.objectContaining({ kind: "adjust", qty: 8.25, from_location_id: expect.any(String), reference: expect.stringContaining("counted 150, was 158.25") })]);
    await waitFor(() => expect(screen.getAllByTitle("Record a count (an adjust stock move in Omegastar)").some((b) => b.textContent?.startsWith("150"))).toBe(true));
    expect((screen.getByRole("button", { name: /Import/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("401: a banner with the server's hint, Retry and Settings › Connections", async () => {
    let fail = true;
    const fake = fakeOmegastar(200);
    server.handle = async (m, p, b) => {
      if (fail) throw new ConnectError({ status: 401, code: "unauthorized", message: "unauthorized: unknown or revoked api key", hint: "Send Authorization: Bearer <api key>; create one with POST /api/v1/api-keys." });
      return fake.call(m, p, b);
    };
    const opened = vi.fn();
    addEventListener("omega:open-settings", opened);
    render(<InventoryPage {...props} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Unauthorized: unknown or revoked api key");
    expect(alert.textContent).toContain("401 · unauthorized");
    expect(alert.textContent).toContain("create one with POST /api/v1/api-keys");
    fireEvent.click(screen.getByRole("button", { name: /Settings › Connections/ }));
    expect(opened).toHaveBeenCalledTimes(1);
    expect((opened.mock.calls[0][0] as CustomEvent).detail).toEqual({ section: "connections" });
    removeEventListener("omega:open-settings", opened);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: /Retry/ }));
    await screen.findAllByText("CBL-CAT6A");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("server down: says so with the transport hint", async () => {
    server.handle = async () => {
      throw new ConnectError({ status: 0, code: "unreachable", message: "Couldn't reach Omegastar", hint: "Check the URL in Settings › Connections and that the server is up." });
    };
    render(<InventoryPage {...props} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't reach Omegastar");
    expect(alert.textContent).toContain("unreachable");
    expect(alert.textContent).not.toContain("0 ·");
  });

  it("without Connections: the sample, labelled as before", async () => {
    flags.settings = structuredClone(DEFAULT_SETTINGS);
    server.handle = async () => {
      throw new Error("must not call Omegastar");
    };
    render(<InventoryPage {...props} />);
    expect(await screen.findByText("Sample data — connect NetSuite")).toBeTruthy();
    expect(screen.getByText(/of 300 parts/)).toBeTruthy();
  });
});

const tool = (name: string) => sheetsTools.find((t) => t.name === name)!;
const ctx = { findTab: async () => null, ensureTab: async () => ({ id: "t-inv" }) } as unknown as ToolContext;

describe("page tools, live", () => {
  it("inventory_query reads Omegastar (no tab needed)", async () => {
    server.handle = fakeOmegastar(200).call;
    const r = (await tool("inventory_query").run({ search: "cat6a", limit: 10 }, ctx)) as Record<string, unknown>;
    expect(r).toMatchObject({ tab: null, source: "omegastar", server: "127.0.0.1:8080", total: 17, matched: 4, counts: { OK: 0, Low: 4, Out: 0 } });
    const rows = r.rows as Record<string, unknown>[];
    expect(rows.find((x) => x.bin === "WH-AUS-02")).toMatchObject({ part: "CBL-CAT6A", location: "Austin warehouse · WH-AUS-02", lot: "LOT-2026-FL0151", onHand: 158.25, countable: true, partOnHand: 481 });
    const byBin = (await tool("inventory_query").run({ location: "wh-aus-07" }, ctx)) as { rows: { bin: string }[] };
    expect(byBin.rows.map((x) => x.bin)).toEqual(["WH-AUS-07"]);
  });

  it("inventory_update records adjust moves; an ambiguous part needs location or lot", async () => {
    const fake = fakeOmegastar(200);
    server.handle = fake.call;
    await expect(tool("inventory_update").run({ part: "CBL-CAT6A", onHand: 100 }, ctx)).rejects.toThrow(/in 4 places .*WH-AUS-02 \(LOT-2026-FL0151\).*give location/);
    await expect(tool("inventory_update").run({ part: "P3-UNIT", location: "SITE-PECOS-YARD", onHand: 0 }, ctx)).rejects.toThrow(/Serialized/);
    await expect(tool("inventory_update").run({ part: "CBL-CAT6A", location: "WH-NOPE", onHand: 1 }, ctx)).rejects.toThrow(/no row at WH-NOPE/);
    expect(fake.moves).toHaveLength(0);
    const r = (await tool("inventory_update").run({ part: "CBL-CAT6A", location: "WH-AUS-02", onHand: 160 }, ctx)) as { moves: Record<string, unknown>[]; rows: Record<string, unknown>[]; source: string };
    expect(r.source).toBe("omegastar");
    expect(r.moves).toEqual([expect.objectContaining({ part: "CBL-CAT6A", before: 158.25, after: 160, kind: "adjust", qty: 1.75, to_location_id: expect.any(String) })]);
    expect(r.rows).toEqual([expect.objectContaining({ bin: "WH-AUS-02", onHand: 160, partOnHand: 482.75 })]);
  });

  it("inventory_update reorder PATCHes the part's attrs (kept whole)", async () => {
    const fake = fakeOmegastar(200);
    server.handle = fake.call;
    const r = (await tool("inventory_update").run({ part: "TES-VSL", reorder: 4 }, ctx)) as { moves: unknown[]; rows: Record<string, unknown>[] };
    expect(r.moves).toEqual([]);
    const patch = fake.calls.find((c) => c.method === "PATCH")!;
    expect(patch.body).toEqual({ attrs: { demo: "true", reorder_point: "4", uom: "ea" } });
    expect(r.rows).toEqual([expect.objectContaining({ part: "TES-VSL", reorder: 4, status: "Out" })]);
  });

  it("inventory_export: Omegastar's rows with their lots", async () => {
    server.handle = fakeOmegastar(200).call;
    const r = (await tool("inventory_export").run({ search: "LOT-2026-FL0151" }, ctx)) as { rows: number; csv: string; source: string };
    expect(r).toMatchObject({ rows: 2, source: "omegastar" });
    expect(r.csv.split("\r\n")[0]).toMatch(/,Source,Lot$/);
    expect(r.csv).toContain("LOT-2026-FL0151");
  });

  it("a server error reaches the agent with its code and hint", async () => {
    server.handle = async () => {
      throw new ConnectError({ status: 401, code: "unauthorized", message: "unauthorized: unknown or revoked api key", hint: "Paste a fresh os_… key in Settings › Connections." });
    };
    await expect(tool("inventory_query").run({}, ctx)).rejects.toThrow(/Omegastar \(127.0.0.1:8080\): unauthorized: unknown or revoked api key \(401 unauthorized\)\. Paste a fresh/);
  });
});
