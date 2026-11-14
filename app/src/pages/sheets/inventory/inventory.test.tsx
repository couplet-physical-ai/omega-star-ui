import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearQueries, mirror, OsError, setDataBackend } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import InventoryPage from "../InventoryPage";
import { answerFromMirror, bigMirror, inventoryMirror, level } from "../live/fixtures";
import { adjustMove, byState, countStates, locRows, locationScope, NO_PAGE_FILTER, pageSearch, pageTable, partRows, planCounts, searchRows, stateOrder, viewRows, type InvData, NO_FILTER } from "./model";
import type { Location, Lot, OsMirror, Part, StockLevel } from "../../../omega/data";

/** The inventory fixture plus a level below zero (more shipped from Test lab than was recorded there). */
function negativeMirror(): OsMirror {
  const m = inventoryMirror();
  const levels = [...(m.entities.stock_levels as StockLevel[]), level("s5", "p-frame", "L-lab", -12, "lot-frame-1")];
  return { ...m, entities: { ...m.entities, stock_levels: levels } };
}

function invDataOf(m: OsMirror): InvData {
  const e = m.entities;
  const levelsByPart = new Map<string, StockLevel[]>();
  for (const l of e.stock_levels as StockLevel[]) levelsByPart.set(l.part_id, [...(levelsByPart.get(l.part_id) ?? []), l]);
  const locations = e.locations as Location[];
  return { parts: e.parts as Part[], locations, levelsByPart, locById: new Map(locations.map((l) => [l.id, l])) };
}

const props = () => ({
  tab: { id: "t-inv", page: { kind: "inventory.sheet" }, title: "Inventory", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "procurement", name: "Procurement & Inventory", icon: "package", color: "amber" as const, lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
});

const invData = () => invDataOf(inventoryMirror());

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

  it("a level below zero is never netted: on hand and short apart, the part flagged Check count", () => {
    const rows = partRows(invDataOf(negativeMirror()));
    const by = Object.fromEntries(rows.map((r) => [r.part.part_number, r]));
    expect(by["P3-FRAME-02"]).toMatchObject({ qty: -12, status: "Out", onHand: 0, short: 12, state: "check" });
    expect(by["EL-CABLE-9"]).toMatchObject({ state: "none", onHand: 0, short: 0 });
    expect(by["P3-LENS-01"].state).toBe("low");
    expect(by["HW-BOLT-M8"]).toMatchObject({ state: "ok", name: "M8 bolt" });
    expect(stateOrder([...rows]).map((r) => r.state)).toEqual(["check", "low", "ok", "none"]);
    expect(countStates(rows)).toEqual({ check: 1, low: 1, out: 0, ok: 1, none: 1 });
    // Never-stocked parts are behind "Show N never-stocked parts" until asked for.
    expect(byState(pageSearch(rows, NO_PAGE_FILTER), NO_PAGE_FILTER).map((r) => r.part.id).sort()).toEqual(["p-bolt", "p-frame", "p-lens"]);
    expect(byState(rows, { ...NO_PAGE_FILTER, never: true })).toHaveLength(4);
    const loc = locRows(rows).find((r) => r.key === "p-frame:L-lab")!;
    expect(loc).toMatchObject({ onHand: 0, short: 12, state: "check" });
    expect(pageTable(rows.filter((r) => r.part.id === "p-frame"), "part")).toEqual([
      ["Part", "Part no.", "On hand", "Short (below zero)", "Unit", "Where", "Status", "Reorder at", "Class", "Tracked", "Simulated", "Updated"],
      ["Lens frame", "P3-FRAME-02", 0, 12, "", "Bin A-02 0, Test lab -12", "Check count", 5, "Assembly", expect.any(String), "No", expect.any(String)],
    ]);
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
      "Row 4 · M8 bolt is in 2 places. Add a Location (and Lot) column.",
      'Row 5 · we don\'t know part "NOPE"',
      "Row 6 · Harness cable has never been stocked. Receive it on Inbound first.",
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

  it("paints one-line rows grouped by part family, codes on hover; never-stocked behind Filter", async () => {
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    await within(grid).findByText("Fresnel lens");
    const lens = grid.querySelector('[data-key="p-lens"]')!;
    expect(lens.className).toContain("low");
    expect(lens.textContent).not.toContain("P3-LENS-01"); // the code is on hover only
    expect(lens.querySelector('[title^="P3-LENS-01"]')).toBeTruthy();
    expect(lens.textContent).toContain("Running low");
    expect(grid.querySelector('[data-key="p-frame"]')!.className).toContain("zero");
    expect(grid.querySelector('[data-key="p-bolt"]')!.textContent).toContain("350");
    expect(grid.querySelector('[data-key="p-bolt"]')!.textContent).toContain("Bin A-01");
    expect(grid.querySelector('[data-key="p-cable"]')).toBeNull();
    // Families (a short list opens every group): Optics, Assemblies, Consumables.
    const heads = [...grid.querySelectorAll(".inv-grow .inv-glabel")].map((e) => e.textContent);
    expect(heads).toEqual(["Assemblies", "Optics", "Consumables"]);
    // The strip counts; no lede sentence, no Live chip, no footer.
    expect(screen.getByRole("button", { name: "In stock, 1 part" })).toBeTruthy();
    expect(screen.queryByText(/of 4 parts/)).toBeNull();
    expect(screen.queryByText("Live")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Show never-stocked parts/ }));
    await waitFor(() => expect(grid.querySelector('[data-key="p-cable"]')!.textContent).toContain("Not stocked"));
    expect(document.body.textContent).not.toMatch(/127\.0\.0\.1|ea\b/);
    expect(fake.calls.filter((c) => c.method === "GET")).toEqual([]);
  });

  it("a group header folds its rows: click, Enter, ← / →", async () => {
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    await within(grid).findByText("M8 bolt");
    const head = grid.querySelector<HTMLElement>('[data-key="g:Consumables"]')!;
    fireEvent.click(within(head).getByRole("button", { name: /Consumables/ }));
    await waitFor(() => expect(grid.querySelector('[data-key="p-bolt"]')).toBeNull());
    fireEvent.click(head);
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    await waitFor(() => expect(grid.querySelector('[data-key="p-bolt"]')).toBeTruthy());
    fireEvent.keyDown(grid, { key: "Enter" });
    await waitFor(() => expect(grid.querySelector('[data-key="p-bolt"]')).toBeNull());
  });

  it("a level below zero shows as Check count with what's short, and the panel says where to count", async () => {
    mirror.dispose();
    fake = fakeData({ status: signedInStatus(), mirror: negativeMirror() });
    setDataBackend(fake);
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    const frame = await waitFor(() => grid.querySelector<HTMLElement>('[data-key="p-frame"]')!);
    expect(frame.className).toContain("check");
    expect(frame.textContent).toMatch(/Check count/);
    const badge = frame.querySelector<HTMLElement>('.f-badge[data-tone="warn"]')!;
    expect(badge.title).toMatch(/^12 short: below zero at Test lab\./); // the old second line, on hover
    expect(badge.title).not.toMatch(/−12 short/); // no double negative (R1 #20)
    expect(document.querySelector(".f-head-badges")?.textContent ?? "").not.toMatch(/to count/); // the strip says it; no header repeat
    expect(grid.querySelector(".lt-row:not(.inv-grow)")!.getAttribute("data-key")).toBe("p-frame"); // worst first
    fireEvent.click(frame);
    const panel = await screen.findByRole("complementary", { name: "Part Lens frame" });
    const now = within(panel).getByLabelText("Now");
    expect(now.textContent).toMatch(/12 short at Test lab/); // one Now line; the long sentence on hover
    expect(now.querySelector<HTMLElement>(".rp-now-text")!.title).toMatch(/12 more left Test lab than were ever recorded there/);
    fireEvent.click(within(panel).getByRole("button", { name: "Count Test lab" }));
    const form = within(panel).getByRole("form", { name: "Count at Test lab" });
    // Never prefilled with the negative level: the count starts empty (R1 #2).
    expect((within(form).getByLabelText("Counted quantity") as HTMLInputElement).value).toBe("");
    expect(within(form).getByRole("button", { name: "Save count" })).toHaveProperty("disabled", true);
  });

  it("short units at one place are one line and one count: each unit Here / Not here (R1 #2)", async () => {
    mirror.dispose();
    const m = inventoryMirror();
    const units = ["u1", "u2", "u3"].map((u, i) => level(`su${i}`, "p-frame", "L-lab", -1, null, u));
    fake = fakeData({ status: signedInStatus(), mirror: { ...m, entities: { ...m.entities, stock_levels: [...(m.entities.stock_levels as StockLevel[]), ...units] } } });
    setDataBackend(fake);
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    fireEvent.click(await waitFor(() => grid.querySelector<HTMLElement>('[data-key="p-frame"]')!));
    const panel = await screen.findByRole("complementary", { name: "Part Lens frame" });
    const tip = within(panel).getByLabelText("Now").querySelector<HTMLElement>(".rp-now-text")!.title;
    expect(tip).toMatch(/^3 units left Test lab without being recorded there\./);
    expect(tip).not.toMatch(/other place/);
    fireEvent.click(within(panel).getByRole("button", { name: "Count Test lab" }));
    const form = within(panel).getByRole("form", { name: "Count at Test lab" });
    expect(within(form).queryByLabelText("Counted quantity")).toBeNull();
    const asks = within(form).getAllByRole("group", { name: "Is it here?" });
    expect(asks).toHaveLength(3);
    fireEvent.click(within(asks[0]).getByRole("button", { name: "Not here" }));
    expect(within(form).getByText("1 of 3 counted")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Save count" }));
    await waitFor(() => expect(fake.calls.some((c) => c.method === "POST")).toBe(true));
    const post = fake.calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe("/stock-moves");
    expect(post.body).toMatchObject({ kind: "adjust", serial_id: expect.stringMatching(/^u[123]$/), qty: 1, to_location_id: "L-lab", reference: "cycle count" });
  });

  it("filters by stage and place (kept in the tab's params); an old status= link still works", async () => {
    const p = props();
    render(<InventoryPage {...p} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    await within(grid).findByText("Fresnel lens");
    const rows = () => grid.querySelectorAll(".lt-row:not(.inv-grow)");
    fireEvent.click(screen.getByRole("button", { name: /^Running low/ }));
    expect(rows()).toHaveLength(1);
    expect(p.setParams).toHaveBeenLastCalledWith(expect.objectContaining({ stage: "low", status: "" }));
    fireEvent.click(screen.getByRole("button", { name: /^Running low/ }));
    const picker = screen.getByRole("combobox", { name: "Location" });
    fireEvent.change(picker, { target: { value: "test lab" } });
    fireEvent.click(await screen.findByRole("option", { name: /Test lab/ }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(grid.textContent).toContain("M8 bolt");
    expect(p.setParams).toHaveBeenLastCalledWith(expect.objectContaining({ loc: "L-lab" }));
  });

  it("opens the part entity from its name and Enter", async () => {
    const p = props();
    render(<InventoryPage {...p} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    fireEvent.click(await within(grid).findByRole("button", { name: "M8 bolt" }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "part", id: "p-bolt" } });
  });

  it("selecting a part shows stock by place, recent scans as sentences, and Save count posts a stock move optimistically", async () => {
    let release: () => void = () => {};
    fake.onWrite = () => new Promise<void>((r) => (release = r));
    fake.onQuery = (path, q) => (path === "/scans" && q?.entity_id === "p-lens" ? { items: [{ id: "sc1", payload: "LOT-LENS-1", kind: "checkin", entity_type: "lot", entity_id: "p-lens", location_id: "L-a1", meta: {}, occurred_at: "2026-10-14T10:00:00Z", recorded_at: "", person_id: "p-ada", agent_id: null }], next_cursor: null } : path === "/scans" ? { items: [], next_cursor: null } : answerFromMirror(() => fake.mirrorValue)(path, q));
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    fireEvent.click(grid.querySelector('[data-key="p-lens"]')!);
    const panel = await screen.findByRole("complementary", { name: "Part Fresnel lens" });
    expect(within(panel).getByRole("heading", { name: /Fresnel lens/ })).toBeTruthy();
    expect(within(panel).getByTestId("inv-total").textContent).toBe("12");
    expect(within(panel).getByText("Bin A-01")).toBeTruthy();
    await waitFor(() => expect(panel.querySelector('[title*="by Ada Lovelace"]')).toBeTruthy()); // who, on hover
    expect(panel.querySelector(".inv-scan-text")!.textContent).toMatch(/Bin A-01/);
    expect(fake.calls.filter((c) => c.path === "/scans").map((c) => c.query?.entity_id)).toEqual(["p-lens", "lot-lens-1"]);

    fireEvent.click(within(panel).getByRole("button", { name: /Adjust the count at Bin A-01/ }));
    fireEvent.change(within(panel).getByLabelText("Counted quantity"), { target: { value: "9" } });
    expect(within(panel).getByText(/removes 3/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Save count" }));
    await waitFor(() => expect(within(panel).getByTestId("inv-total").textContent).toBe("9"));
    const post = fake.calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe("/stock-moves");
    expect(post.body).toMatchObject({ kind: "adjust", lot_id: "lot-lens-1", qty: 3, from_location_id: "L-a1", reference: "cycle count" });
    await act(async () => release());
  });

  it("a refused count rolls back and says what happened, with Try again", async () => {
    fake.onWrite = () => Promise.reject(new OsError("qty would go negative", 422, "invalid"));
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    fireEvent.click(grid.querySelector('[data-key="p-lens"]')!);
    const panel = await screen.findByRole("complementary", { name: "Part Fresnel lens" });
    fireEvent.click(within(panel).getByRole("button", { name: /Adjust the count/ }));
    fireEvent.change(within(panel).getByLabelText("Counted quantity"), { target: { value: "1" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save count" }));
    const alert = await within(panel).findByRole("alert");
    expect(alert.textContent).toMatch(/Omega Star didn't accept this/);
    expect(alert.textContent).toMatch(/qty would go negative/);
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(within(panel).getByTestId("inv-total").textContent).toBe("12");
  });

  it("the reorder point is set with an explicit Save", async () => {
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    fireEvent.click(grid.querySelector('[data-key="p-lens"]')!);
    const panel = await screen.findByRole("complementary", { name: "Part Fresnel lens" });
    expect(within(panel).getByTitle(/Running low at or under 20/).textContent).toBe("20");
    fireEvent.click(within(panel).getByRole("button", { name: "Change" }));
    expect(within(panel).getByRole("button", { name: "Save" })).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    expect(within(panel).queryByLabelText("Reorder point")).toBeNull();
  });

  it("InvenTree is fetched only when its panel opens, and shown apart", async () => {
    fake.onQuery = (path) =>
      path === "/parts/p-bolt/inventree"
        ? { part_id: "p-bolt", part_number: "HW-BOLT-M8", link: { inventree_part_id: 77, matched_by: "ipn" }, inventree: { id: 77, ipn: "HW-BOLT-M8", name: "Bolt M8", stock: { total: 999, by_location: [{ location_id: 3, location_path: "Main/Shelf 2", quantity: 999 }] }, suppliers: [], url: "https://inventree.test/part/77/" } }
        : { items: [], next_cursor: null };
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    fireEvent.click(grid.querySelector('[data-key="p-bolt"]')!);
    const panel = await screen.findByRole("complementary", { name: "Part M8 bolt" });
    expect(fake.calls.some((c) => c.path.endsWith("/inventree"))).toBe(false);
    fireEvent.click(within(panel).getByRole("button", { name: /InvenTree/ }));
    await within(panel).findByText("Main/Shelf 2");
    expect(within(panel).getByTestId("inv-total").textContent).toContain("350");
    expect(panel.textContent).toMatch(/Matched by part number/);
  });

  it("By location: stock held at the site itself says so instead of repeating the group's site (W2)", async () => {
    render(<InventoryPage {...props()} tab={{ ...props().tab, page: { kind: "inventory.sheet", params: { view: "location" } } }} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    const atLab = await waitFor(() => grid.querySelector<HTMLElement>('[data-key="p-bolt:L-lab"]')!);
    expect(atLab.textContent).toContain("At the site"); // Test lab is its own top-level place: its group says "Test lab"
    expect(atLab.textContent).not.toContain("Test lab");
    expect(grid.querySelector('[data-key="p-bolt:L-a1"]')!.textContent).toContain("Bin A-01");
  });

  it("a picked stage drops the Status column; Check count says how many are short instead (W2)", async () => {
    mirror.dispose();
    fake = fakeData({ status: signedInStatus(), mirror: negativeMirror() });
    setDataBackend(fake);
    render(<InventoryPage {...props()} />);
    const grid = await screen.findByRole("grid", { name: "Inventory" });
    await within(grid).findByText("Fresnel lens");
    const heads = () => [...grid.querySelectorAll('[role="columnheader"]')].map((h) => h.textContent?.trim());
    expect(heads()).toContain("Status");
    fireEvent.click(screen.getByRole("button", { name: /^In stock/ }));
    await waitFor(() => expect(heads()).not.toContain("Status"));
    fireEvent.click(screen.getByRole("button", { name: /^Check count/ }));
    await waitFor(() => expect(heads()).toContain("Short"));
    expect(grid.querySelector('[data-key="p-frame"]')!.textContent).toContain("12 short");
  });

  // The bound was 8 s of wall time: it failed whenever the box was busy. What it protected is opening 100k parts with
  // work that grows with the rows, not their square (grouping, joining stock, sorting): field reads say that without
  // a clock, and the DOM holds only a window.
  it("shows 100k parts with only a window of rows in the DOM, in work about n log n", async () => {
    mirror.dispose();
    const big = bigMirror(100_000);
    const reads = { n: 0 };
    const cap = INV_READS_PER_ROW * 200_000;
    // Past the bound a read throws and the test ends there: a quadratic change fails at once, never blocks for minutes.
    let trip: (e: Error) => void = () => {};
    const tripped = new Promise<never>((_, no) => (trip = no));
    const read = (o: object, k: string | symbol, rc: unknown) => {
      if (++reads.n <= cap) return Reflect.get(o, k, rc);
      const e = new Error(`more than ${cap} field reads: the work grows faster than the rows`);
      trip(e);
      throw e;
    };
    const count = <T extends object>(rows: T[]) => rows.map((r) => new Proxy(r, { get: read }));
    const e = big.entities as { parts: object[]; stock_levels: object[] };
    e.parts = count(e.parts);
    e.stock_levels = count(e.stock_levels);
    fake = fakeData({ status: signedInStatus(), mirror: big });
    setDataBackend(fake);
    const t0 = performance.now();
    render(<InventoryPage {...props()} />);
    const grid = await Promise.race([screen.findByRole("grid", { name: "Inventory" }, { timeout: 60_000 }), tripped]);
    await Promise.race([waitFor(() => expect(grid.getAttribute("aria-rowcount")).toBe("100002"), { timeout: 60_000 }), tripped]); // 100k rows under one family header
    expect(grid.querySelectorAll(".lt-row").length).toBeLessThan(80);
    expect(reads.n).toBeLessThan(cap);
    // Liveness only (a hang fails, a busy box doesn't).
    expect(performance.now() - t0).toBeLessThan(90_000);
  }, 120_000);
});

/** About 26 now (sorting is n log n); a stock search per part measured 10,025 at n = 10,000 (and grows with n). */
const INV_READS_PER_ROW = 150;
