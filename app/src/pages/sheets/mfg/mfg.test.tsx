import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("../../../omega/store", () => {
  const debounce = <A extends unknown[]>(fn: (...a: A) => void) => {
    const d = (...a: A) => fn(...a);
    d.flush = () => {};
    return d;
  };
  return { store: { get: vi.fn(async () => undefined), set: vi.fn(async () => {}) }, debounce };
});

import { clearQueries, mirror, setDataBackend, type BomLine, type OsMirror, type WorkOrder } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import { store } from "../../../omega/store";
import ManufacturingSheet from "../ManufacturingSheet";
import { bigWoMirror, bom, mfgMirror, travelerSteps } from "../live/fixtures";
import { buildEngine, type WorkbookDoc } from "../workbook/model";
import { assemblies, explodeBom, liveKindOf, snapshotSheet, travelerSummary, travelerTable, woRows, type MfgData, type StepExecution } from "./model";

/** MfgData from a fixture mirror, the way mfgDataNow builds it. */
function dataOf(m: OsMirror): MfgData {
  const e = m.entities as Record<string, { id: string }[]>;
  const look = (t: string) => new Map((e[t] ?? []).map((r) => [r.id, r]));
  const idx = (t: string, k: string) => {
    const out = new Map<string, unknown[]>();
    for (const r of e[t] ?? []) {
      const key = (r as unknown as Record<string, string>)[k];
      out.set(key, [...(out.get(key) ?? []), r]);
    }
    return out;
  };
  return {
    parts: look("parts"),
    revs: look("part_revisions"),
    revsByPart: idx("part_revisions", "part_id"),
    linesByRev: idx("bom_lines", "parent_revision_id"),
    levelsByPart: idx("stock_levels", "part_id"),
    stations: look("stations"),
    tools: look("tools"),
    people: look("people"),
  } as unknown as MfgData;
}

const steps = travelerSteps() as unknown as StepExecution[];

describe("mfg live model", () => {
  const d = dataOf(mfgMirror());

  it("explodes a BOM through sub-assemblies with roll-up, on hand and shortages", () => {
    const rows = explodeBom("r-p3", d, 1);
    expect(rows.map((r) => [r.level, r.find, r.part?.part_number, r.rollup, r.short])).toEqual([
      [1, "10", "P3-LENS-01", 12, 0],
      [1, "20", "P3-FRAME-02", 1, 1],
      [1, "30", "HW-BOLT-M8", 48, 0],
      [1, "40", "P3-OPTIC", 2, 0],
      [2, "10", "P3-LENS-01", 4, 0],
      [2, "20", "EL-CABLE-9", 2, 2],
    ]);
    expect(rows[3]).toMatchObject({ children: 2, rev: { rev: "B" } });
    const three = explodeBom("r-p3", d, 3);
    expect(three.find((r) => r.level === 2 && r.find === "10")).toMatchObject({ rollup: 12, onHand: 12, short: 0 });
    expect(three[0]).toMatchObject({ rollup: 36, short: 24 });
  });

  it("stops at a BOM that contains itself", () => {
    const loop = dataOf(mfgMirror());
    loop.linesByRev.get("r-optic")!.push(bom("bx", "r-optic", "p-p3", 1, "99") as BomLine);
    const rows = explodeBom("r-p3", loop, 1);
    expect(rows.length).toBeLessThan(30);
    expect(rows.filter((r) => r.part?.part_number === "P3-ASSY").every((r) => r.children === 0 || r.level < 13)).toBe(true);
  });

  it("lists top-level assemblies first, and orders work orders by what needs attention", () => {
    expect(assemblies(d).map((a) => [a.part?.part_number, a.top])).toEqual([
      ["P3-ASSY", true],
      ["P3-OPTIC", false],
    ]);
    const wos = mfgMirror().entities.work_orders as WorkOrder[];
    expect(woRows(wos, d).map((r) => r.wo.wo_number)).toEqual(["WO-0001", "WO-0002", "WO-0003"]);
  });

  it("travelers name people and flag expired calibrations", () => {
    expect(travelerSummary(steps)).toEqual({ steps: 2, pass: 1, fail: 1, flags: 1 });
    const t = travelerTable(steps, d);
    expect(t[1].slice(0, 9)).toEqual([1, "TORQUE-LENS", "torque-L2", "pass", "Ada Lovelace", "Grace Hopper", "ST-01", "TQ-7", "valid"]);
    expect(t[2][8]).toBe("NOT valid");
  });

  it("snapshots keep text as text, bold the header, and cap at 5000 rows", () => {
    const doc: WorkbookDoc = { version: 1, name: "B", sheets: [], active: "" };
    const { sheet, truncated } = snapshotSheet(doc, "BOM P3", [["Find", "Qty"], ["0012", 3], ["=1+1", "TRUE"]]);
    expect(sheet.name).toBe("BOM P3");
    expect(sheet.cells).toEqual({ A1: "Find", B1: "Qty", A2: "'0012", B2: "3", A3: "'=1+1", B3: "'TRUE" });
    expect(sheet.styles.A1).toEqual({ b: true });
    expect(truncated).toBe(false);
    const engine = buildEngine({ ...doc, sheets: [sheet], active: sheet.id });
    expect(engine.get("BOM P3", "A2")).toBe("0012");
    const big = snapshotSheet(doc, "Big", [["h"], ...Array.from({ length: 6000 }, (_, i) => [i])]);
    expect(big.truncated).toBe(true);
    expect(big.sheet.cells.A5001).toBe("4999");
    expect(big.sheet.cells.A5002).toBeUndefined();
  });

  it("knows the live sheet names", () => {
    expect(liveKindOf("Live: BOM")).toBe("bom");
    expect(liveKindOf("live: work orders")).toBe("wo");
    expect(liveKindOf("Traveler")).toBeNull();
  });
});

const baseTab = { id: "t-mfg", page: { kind: "mfg.sheet" }, title: "Manufacturing sheet", parent: null, createdAt: "", lastSeen: "" };
const space = { id: "manufacturing", name: "Manufacturing & R&D", icon: "sun", color: "orange" as const, lifecycle: "02", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] };

/** The page with its tab params kept in state, as the shell does. */
function Host({ open, initial = {} }: { open: (p: unknown) => void; initial?: Record<string, string> }) {
  const [params, setParams] = useState<Record<string, string>>(initial);
  return (
    <ManufacturingSheet
      tab={{ ...baseTab, page: { kind: "mfg.sheet", params } }}
      space={space}
      setParams={(p) => setParams((x) => ({ ...x, ...p }))}
      setTitle={() => {}}
      open={open}
      visible
    />
  );
}

describe("ManufacturingSheet live tabs", () => {
  let fake: FakeData;
  beforeEach(() => {
    mirror.dispose();
    clearQueries();
    vi.mocked(store.set).mockClear();
    fake = fakeData({ status: signedInStatus(), mirror: mfgMirror() });
    fake.onQuery = (path, q) => (path === "/step-executions" ? { items: steps.filter((s) => s.work_order_id === q?.work_order_id), next_cursor: null } : path.startsWith("/serials/") ? { id: "s1", serial_no: "P3-000001" } : { items: [], next_cursor: null });
    setDataBackend(fake);
  });
  afterEach(() => {
    cleanup();
    mirror.dispose();
    setDataBackend(null);
  });

  async function openLive(name: string, open = vi.fn(), initial?: Record<string, string>) {
    render(<Host open={open} initial={initial} />);
    await screen.findByRole("tab", { name: /^Sheet 1/ });
    fireEvent.click(within(screen.getByRole("tab", { name: `Live: ${name}` })).getByRole("button"));
    return open;
  }

  it("Work orders: status, progress, and the work order opens as an entity", async () => {
    const open = await openLive("Work orders");
    const grid = await screen.findByRole("grid", { name: "Work orders" });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(3));
    expect(grid.querySelector('[data-key="w1"]')!.textContent).toMatch(/WO-0001.*P3-ASSY.*ST-01.*In progress/);
    expect(screen.getByText("Live from Omegastar · read-only")).toBeTruthy();
    expect(screen.queryByLabelText("Undo")).toBeNull();
    fireEvent.click(within(grid).getByText("WO-0002"));
    expect(open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "work_order", id: "w2" } });
    fireEvent.click(screen.getByRole("button", { name: /^Complete/ }));
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(1));
  });

  it("selecting a work order shows its recorded steps, fetched on demand", async () => {
    await openLive("Work orders");
    const grid = await screen.findByRole("grid", { name: "Work orders" });
    expect(fake.calls.some((c) => c.path === "/step-executions")).toBe(false);
    fireEvent.click(grid.querySelector('[data-key="w1"]')!);
    const panel = await screen.findByRole("complementary", { name: "Work order WO-0001" });
    await within(panel).findByText(/1 pass/);
    expect(panel.textContent).toContain("expired calibration or qualification");
    fireEvent.click(within(panel).getByRole("button", { name: /Traveler/ }));
    await screen.findByRole("grid", { name: "Traveler" });
  });

  it("BOM: roll-up for a build quantity, shortages in the foot", async () => {
    await openLive("BOM");
    const grid = await screen.findByRole("grid", { name: "Bill of materials" });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(6));
    expect(screen.getByText("2 short for a build of 1")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Build quantity"), { target: { value: "10" } });
    await waitFor(() => expect(grid.querySelector(".lt-row")!.textContent).toContain("120"));
    fireEvent.change(screen.getByLabelText("Assembly"), { target: { value: "r-optic" } });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(2));
  });

  it("Traveler: performer, verifier, calibration and qualification snapshots", async () => {
    await openLive("Traveler", vi.fn(), { wo: "w1" });
    const grid = await screen.findByRole("grid", { name: "Traveler" });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(2));
    const [first, second] = [...grid.querySelectorAll(".lt-row")];
    expect(first.textContent).toMatch(/TORQUE-LENS.*pass.*Ada Lovelace.*Grace Hopper.*torque-L2.*TQ-7/);
    expect(second.textContent).toContain("cal. expired");
    expect(second.classList.contains("mfg-fail")).toBe(true);
    expect(fake.calls.find((c) => c.path === "/step-executions")!.query).toMatchObject({ work_order_id: "w1" });
  });

  it("Copy to sheet snapshots the live rows into the workbook", async () => {
    await openLive("BOM");
    await screen.findByRole("grid", { name: "Bill of materials" });
    fireEvent.click(screen.getByRole("button", { name: /Copy to sheet/ }));
    await screen.findByText(/Copied 6 rows to “BOM P3-ASSY C”/);
    expect(screen.getByRole("tab", { name: /^BOM P3-ASSY C/ }).getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(store.set).toHaveBeenCalled());
    const saved = vi.mocked(store.set).mock.calls.at(-1)![1] as WorkbookDoc;
    const sheet = saved.sheets.find((s) => s.name === "BOM P3-ASSY C")!;
    expect(sheet.cells).toMatchObject({ A1: "Level", C2: "P3-LENS-01", G2: "12" });
  });

  it("signed out, the live tabs ask to sign in and the workbook still works", async () => {
    fake.current = { ...fake.current, signedIn: false };
    await openLive("BOM");
    expect(await screen.findByRole("button", { name: /sign in/i })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("tab", { name: /^Sheet 1/ })).getAllByRole("button")[0]);
    await waitFor(() => expect(screen.getByRole("tab", { name: /^Sheet 1/ }).getAttribute("aria-selected")).toBe("true"));
    expect(screen.getByLabelText("Cell address")).toBeTruthy();
  });

  it("100k work orders render only the visible window", async () => {
    mirror.dispose();
    setDataBackend(fakeData({ status: signedInStatus(), mirror: bigWoMirror(100_000) }));
    await openLive("Work orders");
    const grid = await screen.findByRole("grid", { name: "Work orders" });
    await waitFor(() => expect(grid.getAttribute("aria-rowcount")).toBe("100001"));
    expect(grid.querySelectorAll(".lt-row").length).toBeLessThan(80);
    expect(screen.getByText(/100,000 of 100,000 work orders/)).toBeTruthy();
  });
});


