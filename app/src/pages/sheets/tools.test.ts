import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const mem = vi.hoisted(() => ({ data: new Map<string, unknown>(), sets: [] as { key: string; origin?: string }[], syncs: 0 }));

vi.mock("../../omega/store", async (orig) => {
  const real = await orig<typeof import("../../omega/store")>();
  const { announce } = await import("../../omega/storeEvents");
  const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    ...real,
    store: {
      get: async (key: string) => clone(mem.data.get(key)),
      set: async (key: string, value: unknown, opts: { origin?: string } = {}) => {
        mem.data.set(key, clone(value));
        mem.sets.push({ key, origin: opts.origin });
        announce(key, opts.origin ?? null);
      },
      sync: async () => {
        mem.syncs++;
      },
    },
  };
});

const desk = vi.hoisted(() => ({ isDesktop: false, files: new Map<string, Uint8Array>() }));
vi.mock("../../omega", () => ({
  omega: {
    get isDesktop() {
      return desk.isDesktop;
    },
    writeFile: async (path: string, bytes: Uint8Array) => {
      if (!desk.isDesktop) throw new Error("This needs the Omega Star desktop app.");
      desk.files.set(path, bytes);
    },
  },
}));

// pages/tools.ts pulls in every page's tools; the sheets tools only need TAB_ARG from it.
vi.mock("../tools", () => ({ TAB_ARG: { type: "string", description: "tab id" } }));

import { sheetsTools } from "./tools";
import ManufacturingSheet from "./ManufacturingSheet";
import InventoryPage from "./InventoryPage";
import OrdersPage from "./OrdersPage";
import type { ToolContext } from "../tools";
import type { Session, Tab } from "../../omega/types";
import type { WorkbookDoc } from "./workbook/model";
import { mirror, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { inventoryMirror, mfgMirror, ordersMirror, travelerSteps } from "./live/fixtures";

const tab = (id: string, kind: string, params?: Record<string, string>): Tab => ({ id, page: { kind, ...(params ? { params } : {}) }, title: kind, parent: null, createdAt: "", lastSeen: "" });

function fakeCtx(tabs: Tab[]) {
  const opened: string[] = [];
  const byId: Record<string, Tab> = Object.fromEntries(tabs.map((t) => [t.id, t]));
  const kindsOf = (k: string | string[]) => (Array.isArray(k) ? k : [k]);
  const ctx: ToolContext = {
    async session() {
      return { tabsById: byId } as unknown as Session;
    },
    async findTab(kinds, id) {
      const want = kindsOf(kinds);
      if (id) {
        const t = byId[id];
        if (!t) throw new Error(`no tab ${id}`);
        if (!want.includes(t.page.kind)) throw new Error(`tab ${id} is a ${t.page.kind} page`);
        return t;
      }
      return Object.values(byId).find((t) => want.includes(t.page.kind)) ?? null;
    },
    async ensureTab(kinds, id) {
      const found = await ctx.findTab(kinds, id);
      if (found) return found;
      const t = tab(`t-new${opened.length}`, kindsOf(kinds)[0]);
      byId[t.id] = t;
      opened.push(t.id);
      return t;
    },
    open: async () => {
      throw new Error("not used");
    },
    show: async () => {
      throw new Error("not used");
    },
    page: async () => undefined,
    call: async () => undefined,
  };
  return { ctx, opened };
}

const tool = (name: string) => {
  const t = sheetsTools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (name: string, args: Record<string, unknown>, ctx: ToolContext) => tool(name).run(args, ctx) as Promise<any>;

afterEach(cleanup);

beforeEach(() => {
  mem.data.clear();
  mem.sets.length = 0;
  mem.syncs = 0;
  desk.isDesktop = false;
  desk.files.clear();
});

describe("tool definitions", () => {
  it("every tool has tab, no extra args, kinds, and a description", () => {
    const names = new Set<string>();
    for (const t of sheetsTools) {
      expect(names.has(t.name)).toBe(false);
      names.add(t.name);
      expect(t.inputSchema.properties.tab).toEqual({ type: "string", description: "tab id" });
      expect(t.inputSchema.properties.reason).toBeUndefined();
      expect(t.inputSchema.additionalProperties).toBe(false);
      expect(t.kinds.length).toBe(1);
      expect(t.description.length).toBeGreaterThan(40);
      // The schema survives JSON (what page_tools_set sends).
      expect(JSON.parse(JSON.stringify(t.inputSchema)).properties.tab.type).toBe("string");
    }
    expect([...names]).toEqual([
      "sheet_list",
      "sheet_read",
      "sheet_write",
      "sheet_add_sheet",
      "inventory_query",
      "inventory_update",
      "inventory_export",
      "orders_list",
      "orders_get",
      "orders_create",
      "orders_set_status",
    ]);
  });
});

describe("mfg.sheet tools", () => {
  const mfg = tab("t-mfg", "mfg.sheet");

  it("reads fail clearly when no tab is open", async () => {
    const { ctx } = fakeCtx([]);
    await expect(run("sheet_read", {}, ctx)).rejects.toThrow(/No Manufacturing sheet tab is open; open one with omega_open_page \{"kind": "mfg.sheet"\}/);
    expect(await run("sheet_list", {}, ctx)).toMatchObject({ tabs: [] });
  });

  it("sheet_list shows the sample workbook when nothing is stored", async () => {
    const { ctx } = fakeCtx([mfg]);
    const r = await run("sheet_list", {}, ctx);
    expect(r.tabs).toHaveLength(1);
    expect(r.tabs[0]).toMatchObject({ tab: "t-mfg", workbook: "P3 build plan", activeSheet: "P3 build plan", default: true });
    expect(r.tabs[0].sheets.map((s: { name: string }) => s.name)).toEqual(["P3 build plan", "Traveler"]);
    expect(r.tabs[0].sheets[0].range).toBe("A1:I32");
    expect(r.tabs[0].sheets[0].cells).toBeGreaterThan(100);
  });

  it("sheet_read computes formulas and formats with the cell style", async () => {
    const { ctx } = fakeCtx([mfg]);
    const r = await run("sheet_read", { range: "E5:I5" }, ctx);
    expect(mem.syncs).toBe(1);
    expect(r.sheet).toBe("P3 build plan");
    expect(r.rows).toHaveLength(1);
    const cells = Object.fromEntries(r.rows[0].cells.map((c: { a1: string }) => [c.a1, c]));
    expect(cells.E5).toEqual({ a1: "E5", value: 1, display: "1" });
    expect(cells.G5).toMatchObject({ value: 12, formula: "=E5*F5", display: "12" });
    expect(cells.I5).toMatchObject({ value: 220800, formula: "=G5*H5", display: "$220,800.00" });
    // Cross-sheet reference, sheet-qualified range.
    const tr = await run("sheet_read", { range: "'Traveler'!E3" }, ctx);
    expect(tr.sheet).toBe("Traveler");
    expect(tr.rows[0].cells[0].formula).toBe("='P3 build plan'!I30");
    expect(typeof tr.rows[0].cells[0].value).toBe("number");
  });

  it("sheet_read rejects bad ranges and sheets", async () => {
    const { ctx } = fakeCtx([mfg]);
    await expect(run("sheet_read", { range: "A1:B2:C3" }, ctx)).rejects.toThrow(/Bad range/);
    await expect(run("sheet_read", { sheet: "Nope" }, ctx)).rejects.toThrow(/No sheet "Nope".*"Traveler"/);
  });

  it("sheet_read caps at 2000 cells and says where to continue", async () => {
    const cells: Record<string, string> = {};
    for (let r = 1; r <= 300; r++) for (let c = 0; c < 10; c++) cells[`${"ABCDEFGHIJ"[c]}${r}`] = String(r * 10 + c);
    const wb: WorkbookDoc = { version: 1, name: "Big", sheets: [{ id: "s1", name: "S", cells, styles: {}, colWidths: {} }], active: "s1" };
    mem.data.set("mfg.sheet/t-mfg", wb);
    const { ctx } = fakeCtx([mfg]);
    const r = await run("sheet_read", {}, ctx);
    expect(r.range).toBe("A1:J300");
    expect(r.cells).toBe(2000);
    expect(r.truncated).toBe(true);
    expect(r.more).toBe("A201:J300");
    const r2 = await run("sheet_read", { range: r.more }, ctx);
    expect(r2.cells).toBe(1000);
    expect(r2.truncated).toBeUndefined();
  });

  it("sheet_write recalculates, reports dependents, and saves as a tool", async () => {
    const { ctx } = fakeCtx([mfg]);
    const r = await run("sheet_write", { cells: { I2: 10, J1: "note", D5: "" } }, ctx);
    expect(r.tab).toBe("t-mfg");
    expect(r.written).toEqual([
      { a1: "I2", value: 10, display: "10" },
      { a1: "J1", value: "note", display: "note" },
      { a1: "D5", cleared: true },
    ]);
    const changed = Object.fromEntries(r.changed.map((c: { a1: string; sheet?: string }) => [(c.sheet ? c.sheet + "!" : "") + c.a1, c]));
    expect(changed.F5).toMatchObject({ value: 10 });
    expect(changed.I5).toMatchObject({ value: 184000 });
    expect(changed["Traveler!E3"]).toBeDefined();
    expect(mem.sets).toEqual([{ key: "mfg.sheet/t-mfg", origin: "tool" }]);
    const saved = mem.data.get("mfg.sheet/t-mfg") as WorkbookDoc;
    expect(saved.sheets[0].cells.I2).toBe("10");
    expect(saved.sheets[0].cells.J1).toBe("note");
    expect(saved.sheets[0].cells.D5).toBeUndefined();
    expect(saved.sheets[1].name).toBe("Traveler");
  });

  it("sheet_write takes an array, formulas, and validates addresses", async () => {
    const { ctx } = fakeCtx([mfg]);
    const r = await run(
      "sheet_write",
      {
        sheet: "traveler",
        cells: [
          { a1: "$h$1", value: 2 },
          { a1: "H2", value: "=H1*3" },
          { a1: "H3", value: "=1/0" },
        ],
      },
      ctx,
    );
    expect(r.sheet).toBe("Traveler");
    expect(r.written).toEqual([
      { a1: "H1", value: 2, display: "2" },
      { a1: "H2", value: 6, formula: "=H1*3", display: "6" },
      { a1: "H3", value: "#DIV/0!", formula: "=1/0", display: "#DIV/0!" },
    ]);
    await expect(run("sheet_write", { cells: { "1A": 3 } }, ctx)).rejects.toThrow(/Bad cell address "1A"/);
    await expect(run("sheet_write", { cells: {} }, ctx)).rejects.toThrow(/empty/);
    await expect(run("sheet_write", { cells: { A1: { x: 1 } } }, ctx)).rejects.toThrow(/A1: a value must be/);
  });

  it("writes open a tab in the background when none is open", async () => {
    const { ctx, opened } = fakeCtx([]);
    const r = await run("sheet_write", { cells: { A1: "hi" } }, ctx);
    expect(opened).toEqual(["t-new0"]);
    expect(r.tab).toBe("t-new0");
    expect((mem.data.get("mfg.sheet/t-new0") as WorkbookDoc).sheets[0].cells.A1).toBe("hi");
  });

  it("parallel writes don't lose each other", async () => {
    const { ctx } = fakeCtx([mfg]);
    await Promise.all([run("sheet_write", { cells: { K1: 1 } }, ctx), run("sheet_write", { cells: { K2: 2 } }, ctx)]);
    const saved = mem.data.get("mfg.sheet/t-mfg") as WorkbookDoc;
    expect(saved.sheets[0].cells.K1).toBe("1");
    expect(saved.sheets[0].cells.K2).toBe("2");
  });

  it("sheet_add_sheet adds a uniquely named sheet and makes it active", async () => {
    const { ctx } = fakeCtx([mfg]);
    const a = await run("sheet_add_sheet", {}, ctx);
    expect(a.sheet.name).toBe("Sheet 3");
    expect(a.sheets).toEqual(["P3 build plan", "Traveler", "Sheet 3"]);
    const b = await run("sheet_add_sheet", { name: "Costs" }, ctx);
    expect(b.sheet.name).toBe("Costs");
    const saved = mem.data.get("mfg.sheet/t-mfg") as WorkbookDoc;
    expect(saved.active).toBe(b.sheet.id);
    await expect(run("sheet_add_sheet", { name: "costs" }, ctx)).rejects.toThrow(/already a sheet/);
    await expect(run("sheet_add_sheet", { name: "a/b" }, ctx)).rejects.toThrow(/1–31 characters/);
    // The default sheet for reads and writes is now the new one.
    const w = await run("sheet_write", { cells: { A1: 5 } }, ctx);
    expect(w.sheet).toBe("Costs");
  });
});

describe("mfg.sheet live sheets", () => {
  const mfg = tab("t-mfg", "mfg.sheet", { asm: "r-p3" });
  let fake: FakeData;
  beforeEach(() => {
    mirror.dispose();
    fake = fakeData({ status: signedInStatus(), mirror: mfgMirror() });
    fake.onQuery = (_path, q) => ({ items: travelerSteps().filter((s) => s.work_order_id === q?.work_order_id), next_cursor: null });
    setDataBackend(fake);
  });
  afterEach(() => {
    mirror.dispose();
    setDataBackend(null);
  });

  it("sheet_list lists the live sheets beside the workbook", async () => {
    const { ctx } = fakeCtx([mfg]);
    const r = await run("sheet_list", {}, ctx);
    expect(r.tabs[0].live).toEqual([
      { name: "Live: Work orders", readOnly: true, rows: 3 },
      { name: "Live: BOM", readOnly: true, rows: 6, of: "P3-ASSY rev C ×1" },
      { name: "Live: Traveler", readOnly: true, of: "a work order's steps, fetched when read" },
    ]);
    fake.current = { ...fake.current, signedIn: false };
    expect((await run("sheet_list", {}, ctx)).tabs[0].live).toMatch(/Sign in to Omegastar/);
  });

  it("sheet_read reads live sheets like sheets, with their own arguments", async () => {
    const { ctx } = fakeCtx([mfg]);
    const wo = await run("sheet_read", { range: "'Live: Work orders'!A1:F2" }, ctx);
    expect(wo).toMatchObject({ sheet: "Live: Work orders", readOnly: true, range: "A1:F2" });
    expect(wo.rows[1].cells.map((c: { value: unknown }) => c.value)).toEqual(["WO-0001", "P3-ASSY", "C", "P3 thermal module", "ST-01", "In progress"]);
    const b = await run("sheet_read", { sheet: "Live: BOM", assembly: "p3-assy", build: 2, range: "C2:G3" }, ctx);
    expect(b).toMatchObject({ of: "P3-ASSY rev C ×2" });
    expect(b.rows.map((r: { cells: { value: unknown }[] }) => r.cells.map((c) => c.value))).toEqual([
      ["P3-LENS-01", "Fresnel lens", 12, 24],
      ["P3-FRAME-02", "Lens frame", 1, 2],
    ]);
    const t = await run("sheet_read", { sheet: "Live: Traveler", workOrder: "wo-0001" }, ctx);
    expect(t).toMatchObject({ of: "WO-0001", range: "A1:O3" });
    expect(t.rows[2].cells.find((c: { a1: string }) => c.a1 === "I3").value).toBe("NOT valid");
    expect(fake.calls.find((c) => c.path === "/step-executions")!.query).toMatchObject({ work_order_id: "w1" });
    await expect(run("sheet_read", { sheet: "Live: BOM", assembly: "NOPE" }, ctx)).rejects.toThrow(/No BOM for "NOPE"; assemblies: P3-ASSY C, P3-OPTIC B/);
  });

  it("live sheets are read-only and need sign-in", async () => {
    const { ctx } = fakeCtx([mfg]);
    await expect(run("sheet_write", { sheet: "Live: BOM", cells: { A1: 1 } }, ctx)).rejects.toThrow(/"Live: BOM" is read live from Omegastar and is read-only/);
    fake.current = { ...fake.current, signedIn: false };
    await expect(run("sheet_read", { sheet: "Live: Work orders" }, ctx)).rejects.toThrow(/sign in to Omegastar first/);
  });
});

describe("inventory tools", () => {
  const inv = tab("t-inv", "inventory.sheet");
  let fake: FakeData;
  beforeEach(() => {
    mirror.dispose();
    fake = fakeData({ status: signedInStatus(), mirror: inventoryMirror() });
    setDataBackend(fake);
  });
  afterEach(() => {
    mirror.dispose();
    setDataBackend(null);
  });

  it("needs Omegastar sign-in", async () => {
    fake.current = { ...fake.current, signedIn: false };
    const { ctx } = fakeCtx([inv]);
    await expect(run("inventory_query", {}, ctx)).rejects.toThrow(/sign in to Omegastar/);
  });

  it("inventory_query filters and sorts like the page, over the mirror", async () => {
    const { ctx } = fakeCtx([inv]);
    const all = await run("inventory_query", {}, ctx);
    expect(all).toMatchObject({ tab: "t-inv", total: 4, matched: 4, counts: { Out: 2, Low: 1, OK: 1 }, locations: ["WH-A", "A-01", "A-02", "LAB"] });
    expect(all.rows.map((r: { status: string }) => r.status)).toEqual(["Out", "Out", "Low", "OK"]);
    expect(all.rows[3]).toMatchObject({ part: "HW-BOLT-M8", onHand: 350, uom: "pcs", reorder: 100, locations: [{ location: "A-01", qty: 300 }, { location: "LAB", qty: 50 }] });
    const low = await run("inventory_query", { status: "Low" }, ctx);
    expect(low.rows.map((r: { part: string }) => r.part)).toEqual(["P3-LENS-01"]);
    const wh = await run("inventory_query", { warehouse: "wh-a", view: "location", sort: "onHand", desc: true }, ctx);
    expect(wh.rows.map((r: { part: string; location: string; onHand: number }) => [r.part, r.location, r.onHand])).toEqual([
      ["HW-BOLT-M8", "A-01", 300],
      ["P3-LENS-01", "A-01", 12],
      ["P3-FRAME-02", "A-02", 0],
    ]);
    await expect(run("inventory_query", { location: "Mars" }, ctx)).rejects.toThrow(/No location "Mars"/);
    await expect(run("inventory_query", { status: "Gone" }, ctx)).rejects.toThrow(/status must be/);
    await expect(run("inventory_query", { sort: "price" }, ctx)).rejects.toThrow(/sort must be/);
  });

  it("inventory_update records adjust moves and reorder points, all or nothing", async () => {
    const { ctx } = fakeCtx([inv]);
    const r = await run("inventory_update", { part: "p3-lens-01", onHand: 20, reorder: 5 }, ctx);
    expect(r.writes).toBe(2);
    const writes = fake.calls.filter((c) => c.method !== "GET");
    expect(writes.map((c) => [c.method, c.path])).toEqual([
      ["POST", "/stock-moves"],
      ["PATCH", "/parts/p-lens"],
    ]);
    expect(writes[0].body).toMatchObject({ kind: "adjust", lot_id: "lot-lens-1", qty: 8, to_location_id: "L-a1", reference: "agent adjust" });
    expect(writes[1].body).toEqual({ attrs: { uom: "ea", reorder_point: "5" } });
    await expect(run("inventory_update", { part: "HW-BOLT-M8", onHand: 1 }, ctx)).rejects.toThrow(/2 stock records/);
    const lab = await run("inventory_update", { part: "HW-BOLT-M8", location: "LAB", onHand: 45 }, ctx);
    expect(fake.calls.at(-1)!.body).toMatchObject({ qty: 5, from_location_id: "L-lab" });
    expect(lab.rows[0]).toMatchObject({ part: "HW-BOLT-M8" });
    const n = fake.calls.length;
    await expect(run("inventory_update", { updates: [{ part: "P3-LENS-01", onHand: 1 }, { part: "NOPE-1", onHand: 1 }] }, ctx)).rejects.toThrow(/Unknown part: NOPE-1/);
    expect(fake.calls.slice(n).filter((c) => c.method !== "GET")).toEqual([]);
    await expect(run("inventory_update", { part: "P3-LENS-01", onHand: -1 }, ctx)).rejects.toThrow(/≥ 0/);
    await expect(run("inventory_update", { part: "P3-LENS-01" }, ctx)).rejects.toThrow(/onHand and\/or reorder/);
    await expect(run("inventory_update", { onHand: 3 }, ctx)).rejects.toThrow(/part/);
  });

  it("inventory_export returns CSV, or writes a file on desktop", async () => {
    const { ctx } = fakeCtx([inv]);
    const r = await run("inventory_export", { status: "Out" }, ctx);
    const lines = r.csv.trim().split("\r\n");
    expect(lines[0]).toBe("Part no.,Name,Class,Trace,Locations,On hand,UoM,Reorder point,Status,Last change");
    expect(lines.length - 1).toBe(r.rows);
    expect(r.rows).toBe(2);
    await expect(run("inventory_export", { path: "/tmp/inv.xlsx" }, ctx)).rejects.toThrow(/needs the desktop app/);
    await expect(run("inventory_export", { path: "/tmp/inv.pdf" }, ctx)).rejects.toThrow(/\.xlsx or \.csv/);
    desk.isDesktop = true;
    const x = await run("inventory_export", { path: "/tmp/inv.xlsx" }, ctx);
    expect(x).toEqual({ tab: "t-inv", path: "/tmp/inv.xlsx", rows: 4 });
    const bytes = desk.files.get("/tmp/inv.xlsx")!;
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]); // a zip
    await run("inventory_export", { path: "/tmp/inv.csv", view: "location" }, ctx);
    expect(new TextDecoder().decode(desk.files.get("/tmp/inv.csv")!)).toMatch(/^Part no\.,Name,Class,Location,/);
  });
});

describe("orders tools", () => {
  const po = tab("t-po", "procurement.orders");
  let fake: FakeData;
  beforeEach(() => {
    mirror.dispose();
    fake = fakeData({ status: signedInStatus(), mirror: ordersMirror() });
    fake.onWrite = (method, path, body) => (method === "POST" && path === "/lots" ? { ...(body as object), lot_code: "LOT-000042-C" } : null);
    setDataBackend(fake);
  });
  afterEach(() => {
    mirror.dispose();
    setDataBackend(null);
  });
  const writes = () => fake.calls.filter((c) => c.method !== "GET");

  it("orders_list groups lots by NetSuite PO, open work first", async () => {
    const { ctx } = fakeCtx([po]);
    const r = await run("orders_list", {}, ctx);
    expect(r.total).toBe(4);
    expect(r.rows.map((x: { po: string | null }) => x.po)).toEqual(["PO-1001", "PO-1002", "PO-1003", null]);
    expect(r.rows[0]).toMatchObject({ suppliers: ["Lumen Optics"], lots: 2, qty: 48 });
    const q = await run("orders_list", { status: "quarantined" }, ctx);
    expect(q.rows).toEqual([expect.objectContaining({ po: "PO-1002", lots: 1, suppliers: ["Fastenal"] })]);
    const s = await run("orders_list", { supplier: "lumen optics" }, ctx);
    expect(s.rows.map((x: { po: string | null }) => x.po).sort()).toEqual(["PO-1001", null].sort());
    await expect(run("orders_list", { status: "lost" }, ctx)).rejects.toThrow(/status must be one of/);
  });

  it("orders_get reads a PO or a lot", async () => {
    const { ctx } = fakeCtx([po]);
    const g = await run("orders_get", { id: "po-1001" }, ctx);
    expect(g.order).toMatchObject({ po: "PO-1001", lots: 2, stages: expect.objectContaining({ expected: 1, received: 1 }) });
    expect(g.order.lotList.map((l: { lot: string; next: string[] }) => [l.lot, l.next])).toEqual([
      ["LOT-A1", ["receive"]],
      ["LOT-A2", ["release", "quarantine"]],
    ]);
    const l = await run("orders_get", { id: "lot-b2" }, ctx);
    expect(l).toMatchObject({ po: "PO-1002", lot: { lot: "LOT-B2", part: "HW-BOLT-M8", status: "quarantined" } });
    await expect(run("orders_get", { id: "PO-9" }, ctx)).rejects.toThrow(/No PO or lot PO-9/);
  });

  it("orders_create registers an expected lot against a PO", async () => {
    const { ctx } = fakeCtx([po]);
    await expect(run("orders_create", { po: "PO-7", part: "NOPE", qty: 1 }, ctx)).rejects.toThrow(/Unknown part: NOPE/);
    await expect(run("orders_create", { po: "PO-7", part: "P3-LENS-01", qty: 0 }, ctx)).rejects.toThrow(/above 0/);
    const r = await run("orders_create", { po: "PO-7", part: "p3-lens-01", qty: 30, supplier: "Lumen Optics" }, ctx);
    expect(writes()).toEqual([expect.objectContaining({ method: "POST", path: "/lots" })]);
    expect(writes()[0].body).toMatchObject({ part_id: "p-lens", netsuite_po_ref: "PO-7", qty_received: 30, status: "expected", supplier: "Lumen Optics", lot_code: null });
    expect(r.lot).toMatchObject({ lot: "LOT-000042-C", po: "PO-7", status: "expected", next: ["receive"] });
  });

  it("orders_set_status receives (move, status, patch), releases and quarantines", async () => {
    const { ctx } = fakeCtx([po]);
    const r = await run("orders_set_status", { id: "LOT-A1", status: "receive", qty: 38, location: "A-02", note: "2 short" }, ctx);
    expect(r).toMatchObject({ writes: 3, lot: { status: "received", qty: 38 } });
    const [move, status, patch] = writes();
    expect(move).toMatchObject({ method: "POST", path: "/stock-moves", body: { kind: "receive", lot_id: "l1", qty: 38, to_location_id: "L-a2", reference: "PO-1001" } });
    expect(status).toMatchObject({ method: "POST", path: "/lots/l1/status", body: { status: "received", note: "2 short" } });
    expect(patch).toMatchObject({ method: "PATCH", path: "/lots/l1", body: { qty_received: 38 } });
    await run("orders_set_status", { id: "LOT-A2", status: "quarantine", note: "cracked" }, ctx);
    expect(writes().at(-1)).toMatchObject({ path: "/lots/l2/status", body: { status: "quarantined", note: "cracked" } });
    await expect(run("orders_set_status", { id: "LOT-C1", status: "release" }, ctx)).rejects.toThrow(/LOT-C1 is expected; it can receive/);
    await expect(run("orders_set_status", { id: "LOT-B1", status: "lost" }, ctx)).rejects.toThrow(/receive, release or quarantine/);
  });

  it("a failed step says which one and rolls back", async () => {
    fake.onWrite = (_m, path) => {
      if (path.endsWith("/status")) throw new Error("conflict");
      return null;
    };
    const { ctx } = fakeCtx([po]);
    await expect(run("orders_set_status", { id: "LOT-A1", status: "receive" }, ctx)).rejects.toThrow(/Step 2 of 3 \(POST \/lots\/l1\/status\) failed: conflict/);
    expect(mirror.row("lots", "l1")).toMatchObject({ status: "expected" });
  });
});

describe("open pages reload when a tool writes", () => {
  const props = (t: Tab) => ({
    tab: t,
    space: { id: "s", name: "S", icon: "x", color: "amber" as const, lifecycle: null, pinned: [], tabs: [], activeTab: null, split: null },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  });

  it("the Manufacturing sheet shows recomputed values and new sheets", async () => {
    const mfg = tab("t-mfg", "mfg.sheet");
    const { ctx } = fakeCtx([mfg]);
    render(createElement(ManufacturingSheet, props(mfg)));
    await screen.findByText("P3 build plan — Hondo phase 2");
    expect(screen.getAllByText("$220,800.00").length).toBeGreaterThan(0);
    await run("sheet_write", { cells: { A1: "Edited by the agent", I2: 10 } }, ctx);
    await screen.findByText("Edited by the agent");
    await waitFor(() => expect(screen.getAllByText("$184,000.00").length).toBeGreaterThan(0));
    await run("sheet_add_sheet", { name: "Costs" }, ctx);
    await waitFor(() => expect(screen.getByRole("tab", { name: /Costs/ })).toBeTruthy());
  });

  it("Inventory shows a tool's adjust at once (optimistic)", async () => {
    mirror.dispose();
    const fake = fakeData({ status: signedInStatus(), mirror: inventoryMirror() });
    fake.onWrite = () => new Promise(() => {}); // the server never answers: only the local row shows it
    setDataBackend(fake);
    const inv = tab("t-inv", "inventory.sheet");
    const { ctx } = fakeCtx([inv]);
    render(createElement(InventoryPage, props(inv)));
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    await waitFor(() => expect(grid.querySelector('[data-key="p-lens"]')!.className).toContain("low"));
    void run("inventory_update", { part: "P3-LENS-01", onHand: 30 }, ctx);
    await waitFor(() => expect(grid.querySelector('[data-key="p-lens"]')!.className).not.toContain("low"));
    expect(grid.querySelector('[data-key="p-lens"]')!.textContent).toContain("30");
    mirror.dispose();
    setDataBackend(null);
  });

  it("Inbound & receiving shows a tool's status change at once", async () => {
    mirror.dispose();
    const fake = fakeData({ status: signedInStatus(), mirror: ordersMirror() });
    fake.onWrite = () => new Promise(() => {});
    setDataBackend(fake);
    const po = tab("t-po", "procurement.orders");
    const { ctx } = fakeCtx([po]);
    render(createElement(OrdersPage, props(po)));
    const grid = await screen.findByRole("grid", { name: "Inbound lots" });
    await waitFor(() => expect(grid.querySelector('[data-key="l2"]')!.textContent).toContain("Received"));
    void run("orders_set_status", { id: "LOT-A2", status: "release" }, ctx);
    await waitFor(() => expect(grid.querySelector('[data-key="l2"]')!.textContent).toContain("Released"));
    mirror.dispose();
    setDataBackend(null);
  });
});
