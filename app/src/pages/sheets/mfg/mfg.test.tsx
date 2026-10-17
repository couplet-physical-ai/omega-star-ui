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

import { clearQueries, mirror, setDataBackend, type Agent, type BomLine, type OsMirror, type WorkOrder } from "../../../omega/data";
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

  /** The page opened on one view (as a link with `live=` does). */
  async function openView(live: string, open = vi.fn(), initial: Record<string, string> = {}) {
    render(<Host open={open} initial={{ live, ...initial }} />);
    await screen.findByRole("group", { name: "View" });
    return open;
  }
  const rowOf = (grid: HTMLElement, key: string) => grid.querySelector<HTMLElement>(`[data-key="${key}"]`)!;

  it("a new tab opens on Work orders; the switcher names the four views and keeps the view in the link", async () => {
    render(<Host open={vi.fn()} />);
    const grid = await screen.findByRole("grid", { name: "Work orders" });
    const views = screen.getByRole("group", { name: "View" });
    expect(within(views).getAllByRole("button").map((b) => b.textContent)).toEqual(["Work orders", "Build check", "Traveler", "My sheets"]);
    expect(within(views).getByRole("button", { name: "Work orders" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { level: 1, name: "Manufacturing" })).toBeTruthy();
    expect(grid).toBeTruthy();
    fireEvent.click(within(views).getByRole("button", { name: "My sheets" }));
    await screen.findByRole("tab", { name: /^Sheet 1/ });
    expect(screen.getByLabelText("Cell address")).toBeTruthy();
  });

  it("Work orders: unit, part and station in words, status from the glossary, the work order opens as an entity", async () => {
    const open = await openView("wo");
    const grid = await screen.findByRole("grid", { name: "Work orders" });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(3));
    expect(rowOf(grid, "w1").textContent).toMatch(/WO-0001.*P3 thermal module.*rev C.*In progress.*Assembly 1/);
    expect(rowOf(grid, "w2").textContent).toContain("Not started");
    expect(rowOf(grid, "w1").querySelector(".h-status")?.className).not.toMatch(/warn|bad/);
    expect(screen.getByRole("group", { name: "View" })).toBeTruthy();
    expect(screen.queryByLabelText("Undo")).toBeNull();
    fireEvent.click(within(grid).getByText("WO-0002"));
    expect(open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "work_order", id: "w2" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Status" })).getByRole("button", { name: /^Complete/ }));
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(1));
  });

  it("selecting a work order says where the build stands and fetches its steps on demand", async () => {
    await openView("wo");
    const grid = await screen.findByRole("grid", { name: "Work orders" });
    expect(fake.calls.some((c) => c.path === "/step-executions")).toBe(false);
    fireEvent.click(rowOf(grid, "w1"));
    const panel = await screen.findByRole("complementary", { name: "Work order WO-0001" });
    await within(panel).findByText(/2 steps done/);
    expect(panel.textContent).toMatch(/Now\s*End-of-line test/);
    expect(panel.textContent).toContain("1 passed");
    expect(panel.textContent).toContain("expired calibration or qualification");
    fireEvent.click(within(panel).getByRole("button", { name: /Open traveler/ }));
    await screen.findByRole("grid", { name: "Traveler" });
  });

  it("Build check: units, roll-up for a build quantity, shortages offer a prefilled request", async () => {
    const open = await openView("bom");
    const grid = await screen.findByRole("grid", { name: "Bill of materials" });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(6));
    expect(screen.getByText("2 components short for a build of 1")).toBeTruthy();
    fireEvent.click(within(rowOf(grid, grid.querySelectorAll(".lt-row")[1].getAttribute("data-key")!)).getByRole("button", { name: "Raise request" }));
    expect(open).toHaveBeenCalledWith({ kind: "procurement.orders", params: expect.objectContaining({ new: "1", part: "P3-FRAME-02", qty: "1" }) });
    fireEvent.change(screen.getByLabelText("Build quantity"), { target: { value: "10" } });
    fireEvent.keyDown(screen.getByLabelText("Build quantity"), { key: "Enter" });
    await waitFor(() => expect(grid.querySelector(".lt-row")!.textContent).toContain("120"));
    fireEvent.click(screen.getByRole("button", { name: "Collapse Optics sub-assembly" }));
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(4));
    fireEvent.change(screen.getByLabelText("Assembly"), { target: { value: "r-optic" } });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(2));
  });

  it("Traveler: steps in words, Passed/Failed pills, who did it, qualification and tool calibration", async () => {
    await openView("traveler", vi.fn(), { wo: "w1" });
    const grid = await screen.findByRole("grid", { name: "Traveler" });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(2));
    const [first, second] = [...grid.querySelectorAll(".lt-row")];
    expect(first.textContent).toMatch(/Passed.*Ada Lovelace.*Grace Hopper.*Torque, level 2.*Calibrated.*TQ-7.*Assembly 1/);
    expect(second.textContent).toMatch(/Failed.*Calibration expired/);
    expect(second.classList.contains("mfg-fail")).toBe(true);
    expect(screen.getByText(/^2 steps done · 1 failed$/)).toBeTruthy();
    expect(fake.calls.find((c) => c.path === "/step-executions" && c.query?.work_order_id === "w1")!.query).toMatchObject({ work_order_id: "w1" });
  });

  it("Traveler: a step an agent recorded names the agent and the person it acted for (never a dash)", async () => {
    const m = mfgMirror();
    const stamp = { created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z" };
    const agent: Agent = { id: "ag1", name: "P3 QR commissioning simulation", kind: "sim", owner_person_id: "p-ada", meta: {}, ...stamp };
    m.entities.agents = [agent] as unknown as typeof m.entities.parts;
    mirror.dispose();
    fake = fakeData({ status: signedInStatus(), mirror: m });
    const agentStep = { ...steps[0], id: "se9", performed_by: null, performed_by_agent_id: "ag1", person_id: "p-ada", verified_by: null };
    fake.onQuery = (path) => (path === "/step-executions" ? { items: [agentStep], next_cursor: null } : { items: [], next_cursor: null });
    setDataBackend(fake);
    await openView("traveler", vi.fn(), { wo: "w1" });
    const grid = await screen.findByRole("grid", { name: "Traveler" });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(1));
    const row = grid.querySelector(".lt-row")!;
    expect(row.textContent).toContain("P3 QR commissioning simulation");
    expect(row.textContent).toContain("for Ada Lovelace");
    expect(row.textContent).not.toContain("—");
  });

  it("Traveler without a work order picks the latest in progress and writes it to the link", async () => {
    await openView("traveler");
    const grid = await screen.findByRole("grid", { name: "Traveler" });
    await waitFor(() => expect(grid.querySelectorAll(".lt-row")).toHaveLength(2));
    expect(screen.getByRole("combobox", { name: "Work order" })).toHaveProperty("value", expect.stringMatching(/^WO-0001 · In progress/));
    expect(screen.getByText(/Showing the most recent work order/)).toBeTruthy();
  });

  it("Copy to my sheets snapshots the live rows into a dated, labelled sheet", async () => {
    await openView("bom");
    await screen.findByRole("grid", { name: "Bill of materials" });
    fireEvent.click(screen.getByRole("button", { name: /Export/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy to my sheets" }));
    // "Build check P3 thermal module" and the time don't fit Excel's 31 characters: the next name that does.
    const note = await screen.findByText(/^Copied 6 rows to “Build check · \d+ \w+ \d\dh\d\d”\.$/);
    const name = note.textContent!.match(/“(.+)”/)![1];
    expect(screen.getByRole("tab", { name: new RegExp(`^${name}`) }).getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(store.set).toHaveBeenCalled());
    const saved = vi.mocked(store.set).mock.calls.at(-1)![1] as WorkbookDoc;
    const sheet = saved.sheets.find((s) => s.name === name)!;
    expect(sheet.name.length).toBeLessThanOrEqual(31);
    expect(sheet.cells.A1).toMatch(/^Snapshot of live Build check of P3 thermal module · rev C for 1, .*: not updated$/);
    expect(sheet.cells).toMatchObject({ A2: "Level", C3: "P3-LENS-01", G3: "12", J3: "each" });
  });

  it("signed out, the live views ask to sign in and My sheets still works", async () => {
    fake.current = { ...fake.current, signedIn: false };
    await openView("bom");
    expect(await screen.findByRole("button", { name: /sign in/i })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "My sheets" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /^Sheet 1/ }).getAttribute("aria-selected")).toBe("true"));
    expect(screen.getByLabelText("Cell address")).toBeTruthy();
  });

  it("100k work orders render only the visible window", async () => {
    mirror.dispose();
    setDataBackend(fakeData({ status: signedInStatus(), mirror: bigWoMirror(100_000) }));
    await openView("wo");
    const grid = await screen.findByRole("grid", { name: "Work orders" });
    await waitFor(() => expect(grid.getAttribute("aria-rowcount")).toBe("100001"));
    expect(grid.querySelectorAll(".lt-row").length).toBeLessThan(80);
    expect(screen.getByText(/100,000 of 100,000 work orders/)).toBeTruthy();
  });
});

describe("traveler words (R1 #12, #13, #16)", () => {
  it("says how far an open build is along its route, and only names the snapshot columns it shows", async () => {
    const { progressLine, snapshotHint } = await import("./TravelerView");
    expect(progressLine({ steps: 25, pass: 25, fail: 0 }, false, 26)).toBe("25 of 26 steps done · all passed");
    expect(progressLine({ steps: 25, pass: 25, fail: 0 }, true, null)).toBe("All 25 steps passed");
    expect(progressLine({ steps: 2, pass: 1, fail: 1 }, true, null)).toBe("1 of 2 passed · 1 failed");
    expect(snapshotHint(["step", "result", "who"])).toBe("Select a step for its details");
    expect(snapshotHint(["step", "tool"])).toBe("Tool calibration as it stood when each step was done");
    const { plainName } = await import("./model");
    expect(plainName("block trunk, block combiner -> site substation")).toBe("Block trunk, block combiner → site substation");
  });
});
