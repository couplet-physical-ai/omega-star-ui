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

  const list = (name: string) => screen.findByRole("region", { name });
  const rowTitles = (el: HTMLElement) => [...el.querySelectorAll(".f-row-title")].map((t) => t.textContent);
  const more = async () => {
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    return screen.findByRole("menu");
  };

  it("a new tab opens on Work orders; three views in the switcher, My sheets from ⋯, the view kept in the link", async () => {
    await openView("wo");
    await list("Builds");
    const views = screen.getByRole("group", { name: "View" });
    expect(within(views).getAllByRole("button").map((b) => b.textContent)).toEqual(["Work orders", "Build check", "Traveler"]);
    expect(within(views).getByRole("button", { name: "Work orders" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { level: 1, name: "Work orders" })).toBeTruthy();
    fireEvent.click(within(await more()).getByRole("menuitem", { name: /My sheets/ }));
    await screen.findByRole("tab", { name: /^Sheet 1/ });
    expect(screen.getByRole("heading", { level: 1, name: "My sheets" })).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "My sheets" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByLabelText("Cell address")).toBeTruthy();
  });

  it("Work orders: the build strip filters, rows are one line with the code on hover, a unit opens its traveler", async () => {
    await openView("wo");
    const strip = screen.getByRole("group", { name: "Build stages" });
    expect(strip.textContent).toMatch(/Not started\s*1.*In build\s*1.*Built\s*1/);
    const builds = await list("Builds");
    // 3 builds: a short list, so its group is open; the stage shows as a badge, the code only on hover.
    await waitFor(() => expect(rowTitles(builds)).toEqual(["WO-0001", "WO-0002", "WO-0003"]));
    // WO-0001 started Oct 1 and nothing has moved since: stuck, in its row, on the strip and in the header.
    const w1 = builds.querySelector<HTMLElement>(".f-row")!;
    expect(w1.textContent).toContain("Stuck");
    expect(within(strip).getByRole("button", { name: /^In build/ }).getAttribute("aria-label")).toBe("In build, 1 build, 1 stuck");
    expect(screen.getByRole("heading", { level: 1, name: "Work orders" }).closest(".f-head")!.textContent).toMatch(/1\s*stuck/);
    expect(builds.textContent).toContain("Not started");
    expect(builds.textContent).not.toMatch(/In progress|Complete/);
    // In build: grouped by where the build is (its last step's station), the stage badge drops; stuck stays.
    fireEvent.click(within(strip).getByRole("button", { name: /^In build/ }));
    await waitFor(() => expect(rowTitles(builds)).toEqual(["WO-0001"]));
    await waitFor(() => expect(builds.textContent).toContain("Assembly 1"));
    expect(builds.querySelector(".f-row")!.textContent).not.toContain("In build");
    expect(builds.querySelector(".f-row")!.textContent).toContain("Stuck");
    fireEvent.click(builds.querySelector(".f-row")!);
    await screen.findByRole("region", { name: "Steps by station" });
    expect(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "Traveler" }).getAttribute("aria-pressed")).toBe("true");
    // Back on Work orders, the stage it was filtered to comes back.
    fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "Work orders" }));
    await waitFor(() => expect(rowTitles(screen.getByRole("region", { name: "Builds" }))).toEqual(["WO-0001"]));
  });

  it("Work orders: no step is fetched until a build is in progress", async () => {
    fake.onQuery = () => ({ items: [], next_cursor: null });
    mirror.dispose();
    const m = mfgMirror();
    m.entities.work_orders = (m.entities.work_orders as WorkOrder[]).filter((w) => w.status !== "in_progress") as never;
    setDataBackend(fakeData({ status: signedInStatus(), mirror: m }));
    await openView("wo");
    await list("Builds");
    expect(fake.calls.some((c) => c.path === "/step-executions")).toBe(false);
  });

  it("Build check: parts under their sub-assembly, what's short is a badge, shortages offer a prefilled request", async () => {
    const open = await openView("bom");
    const parts = await list("Parts by sub-assembly");
    expect(screen.getByRole("heading", { level: 1, name: "Build check" })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Build check" }).closest(".f-head")!.textContent).toMatch(/2\s*short/));
    const short = [...parts.querySelectorAll<HTMLElement>(".f-row-wrap")].find((r) => r.textContent!.startsWith("Lens frame"))!;
    expect(short.textContent).toContain("Short");
    expect(short.textContent).toMatch(/Need 1.*have 0/);
    // A group whose every part is short says it once, in its header; its rows don't repeat "Short" (W2).
    expect(parts.querySelectorAll(".f-group.is-open").length).toBeGreaterThan(0);
    for (const g of parts.querySelectorAll<HTMLElement>(".f-group.is-open")) {
      const rows = g.querySelectorAll(".f-group-body .f-row");
      const mix = [...g.querySelectorAll(".f-group-head .f-badge")].find((b) => /short/.test(b.textContent ?? ""));
      const n = Number(/(\d+)/.exec(mix?.textContent ?? "")?.[1] ?? 0);
      const badged = [...rows].filter((r) => /Short/.test(r.querySelector(".f-row-badge")?.textContent ?? "")).length;
      expect(badged).toBe(n === rows.length ? 0 : n);
    }
    fireEvent.click(within(short).getByRole("button", { name: "Raise request" }));
    expect(open).toHaveBeenCalledWith({ kind: "procurement.orders", params: expect.objectContaining({ new: "1", part: "P3-FRAME-02", qty: "1" }) });
    fireEvent.change(screen.getByLabelText("Build quantity"), { target: { value: "10" } });
    fireEvent.keyDown(screen.getByLabelText("Build quantity"), { key: "Enter" });
    await waitFor(() => expect(parts.textContent).toMatch(/Need 120/));
    fireEvent.change(screen.getByLabelText("Assembly"), { target: { value: "r-optic" } });
    await waitFor(() => expect(parts.textContent).not.toMatch(/Need 120/));
  });

  it("Traveler: steps grouped by station, Failed as a badge, who did it; the step opens with its snapshots", async () => {
    await openView("traveler", vi.fn(), { wo: "w1" });
    const legs = await list("Steps by station");
    await waitFor(() => expect(rowTitles(legs)).toHaveLength(2));
    expect(legs.textContent).toContain("Assembly 1");
    const [first, second] = [...legs.querySelectorAll<HTMLElement>(".f-row")];
    expect(first.textContent).toContain("Ada Lovelace");
    expect(second.textContent).toContain("Failed");
    expect(screen.getByRole("heading", { level: 1, name: "Traveler" }).closest(".f-head")!.textContent).toMatch(/1\s*failed/);
    expect(fake.calls.find((c) => c.path === "/step-executions" && c.query?.work_order_id === "w1")!.query).toMatchObject({ work_order_id: "w1" });
    fireEvent.click(first);
    const panel = await screen.findByRole("complementary");
    expect(panel.textContent).toMatch(/Ada Lovelace.*Grace Hopper/);
    expect(panel.textContent).toMatch(/Torque, level 2/);
    expect(panel.textContent).toMatch(/Calibrated/);
    fireEvent.click(within(panel).getByRole("button", { name: "Close panel" }));
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull());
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
    await openView("traveler", vi.fn(), { wo: "w1", step: "se9" });
    const legs = await list("Steps by station");
    await waitFor(() => expect(rowTitles(legs)).toHaveLength(1));
    const row = legs.querySelector(".f-row")!;
    expect(row.textContent).toContain("P3 QR commissioning simulation");
    const panel = await screen.findByRole("complementary");
    expect(panel.textContent).toContain("for Ada Lovelace");
    expect(panel.textContent).not.toContain("—");
  });

  it("Traveler without a work order picks the latest in progress and writes it to the link", async () => {
    await openView("traveler");
    const legs = await list("Steps by station");
    await waitFor(() => expect(rowTitles(legs)).toHaveLength(2));
    expect(screen.getByRole("combobox", { name: "Work order" })).toHaveProperty("value", expect.stringMatching(/^WO-0001 · .*In build/));
  });

  it("Copy to my sheets snapshots the live rows into a dated, labelled sheet", async () => {
    await openView("bom");
    await list("Parts by sub-assembly");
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
    expect(screen.getByRole("heading", { level: 1, name: "Build check" })).toBeTruthy();
    fireEvent.click(within(await more()).getByRole("menuitem", { name: /My sheets/ }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /^Sheet 1/ }).getAttribute("aria-selected")).toBe("true"));
    expect(screen.getByLabelText("Cell address")).toBeTruthy();
  });

  it("100k work orders: one group, at most 50 rows on screen", async () => {
    mirror.dispose();
    setDataBackend(fakeData({ status: signedInStatus(), mirror: bigWoMirror(100_000) }));
    await openView("wo");
    const builds = await list("Builds");
    await waitFor(() => expect(screen.getByRole("group", { name: "Build stages" }).textContent).toMatch(/Built\s*66.7K/));
    const head = builds.querySelector<HTMLElement>("button[aria-expanded]")!;
    if (head.getAttribute("aria-expanded") !== "true") fireEvent.click(head);
    await waitFor(() => expect(builds.querySelectorAll(".f-row").length).toBeGreaterThan(0));
    expect(builds.querySelectorAll(".f-row").length).toBeLessThanOrEqual(50);
  }, 20_000); // 100k rows: past vitest's 5 s default on a loaded CI runner
});

describe("traveler words (R1 #12, #13, #16)", () => {
  it("says how far an open build is along its route, and only names the snapshot columns it shows", async () => {
    const { progressLine } = await import("./TravelerView");
    expect(progressLine({ steps: 25, pass: 25, fail: 0 }, false, 26)).toBe("25 of 26 steps done · all passed");
    expect(progressLine({ steps: 25, pass: 25, fail: 0 }, true, null)).toBe("All 25 steps passed");
    expect(progressLine({ steps: 2, pass: 1, fail: 1 }, true, null)).toBe("1 of 2 passed · 1 failed");
    const { plainName } = await import("./model");
    expect(plainName("block trunk, block combiner -> site substation")).toBe("Block trunk, block combiner → site substation");
  });
});

describe("the build process (build.ts)", () => {
  const se = (id: string, step_code: string, at: string, station_id: string | null = null, result = "pass") =>
    ({ id, step_code, occurred_at: at, station_id, result, work_order_id: "w", serial_id: null }) as unknown as StepExecution;
  it("a build is stuck when it started and last changed over 2 days ago (the Dashboard's rule)", async () => {
    const { isStuck } = await import("./build");
    const now = Date.parse("2026-10-19T12:00:00Z");
    const w = (started: string, updated: string, status = "in_progress") => ({ status, started_at: started, updated_at: updated }) as unknown as WorkOrder;
    expect(isStuck(w("2026-10-10T00:00:00Z", "2026-10-16T00:00:00Z"), now)).toBe(true);
    expect(isStuck(w("2026-10-10T00:00:00Z", "2026-10-18T00:00:00Z"), now)).toBe(false);
    expect(isStuck(w("2026-10-10T00:00:00Z", "2026-10-16T00:00:00Z", "open"), now)).toBe(false);
  });
  it("names weeks Monday first: This week, Last week, then the dates", async () => {
    const { weekOf } = await import("./build");
    const now = new Date(2026, 9, 19, 12).getTime(); // Monday Oct 19
    expect(weekOf(new Date(2026, 9, 19, 9).toISOString(), now).label).toBe("This week");
    expect(weekOf(new Date(2026, 9, 18, 9).toISOString(), now).label).toBe("Last week");
    expect(weekOf(new Date(2026, 9, 7, 9).toISOString(), now).label).toBe("Oct 5–11");
    expect(weekOf(new Date(2026, 8, 30, 9).toISOString(), now).label).toBe("Sep 28–Oct 4");
    expect(weekOf(null, now).label).toBe("No finish date");
  });
  it("says where a build is on its route, and cuts its traveler into stations", async () => {
    const { buildPosition, positionWords, stationLegs, stationRoute } = await import("./build");
    const d = { stations: new Map([["b1", { id: "b1", code: "B1", name: "Bench 1" }], ["gx", { id: "gx", code: "GX", name: "Gantry" }]]) } as unknown as MfgData;
    const done = [se("1", "station/inbound", "2026-10-18T10:00:00Z"), se("2", "build/sa/1", "2026-10-18T10:01:00Z", "b1"), se("3", "station/subassembly", "2026-10-18T10:02:00Z", "b1"), se("4", "station/p3", "2026-10-18T10:03:00Z", "gx")];
    const route = stationRoute(done);
    expect(route).toEqual(["station/inbound", "station/subassembly", "station/p3"]);
    const half = done.slice(0, 2);
    const pos = buildPosition(half, route, d);
    expect(pos).toMatchObject({ passed: 1, total: 3, station: "station/subassembly", where: "Bench 1" });
    expect(positionWords(pos)).toBe("Station 2 of 3");
    expect(positionWords(buildPosition(done, route, d))).toBe("All 3 stations done");
    const legs = stationLegs(done, d);
    expect(legs.map((l) => [l.code, l.steps.map((s) => s.id)])).toEqual([
      ["station/inbound", ["1"]],
      ["station/subassembly", ["2", "3"]],
      ["station/p3", ["4"]],
    ]);
    // Still building: the steps after the last station are the station it's at now.
    const now = stationLegs(half, d, "station/subassembly");
    expect(now.map((l) => [l.code, l.label, l.steps.map((s) => s.id)])).toEqual([
      ["station/inbound", "Inbound", ["1"]],
      [null, "Sub-assembly", ["2"]],
    ]);
    // No station steps: by each step's own station, in order.
    expect(stationLegs([se("a", "TORQUE", "2026-10-18T10:00:00Z", "b1"), se("b", "EOL", "2026-10-18T10:05:00Z", "b1")], d).map((l) => l.label)).toEqual(["Bench 1"]);
  });
});
