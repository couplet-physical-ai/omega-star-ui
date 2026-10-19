import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearQueries, mirror, OsError, setDataBackend, type Lot, type Location, type OsMirror, type Part, type StockLevel } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import InboundPage from "../InboundPage";
import { level, lot, ordersMirror } from "../live/fixtures";
import { resetWarehouses } from "../live/inventree";
import { groupLots, stageCounts, stageFromParam, supplierName } from "./model";
import { byStageView, countStages, defaultReceiveLocation, filterLots, flatten, groupByPo, inboundRows, lotWords, needsAction, NO_FILTER, receiveWrites, STAGE_LABEL, toTable } from "./model";

const props = (params: Record<string, string> = {}) => ({
  tab: { id: "t-po", page: { kind: "procurement.inbound", params }, title: "Inbound & receiving", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "procurement", name: "Procurement & Inventory", icon: "package", color: "amber" as const, lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
});

const e = ordersMirror().entities;
const lots = e.lots as Lot[];
const parts = new Map((e.parts as Part[]).map((p) => [p.id, p]));

describe("inbound model", () => {
  it("groups lots by PO with stage counts; lots ordered by stage; no PO last", () => {
    const g = groupByPo(lots);
    expect(g.map((x) => x.po)).toEqual(["PO-1001", "PO-1002", "PO-1003", null]);
    expect(g[1]).toMatchObject({ suppliers: ["Fastenal"], qty: 700, counts: expect.objectContaining({ quarantined: 1, released: 1 }) });
    expect(g[1].lots.map((l) => l.lot_code)).toEqual(["LOT-B2", "LOT-B1"]);
  });

  it("POs with only closed lots sort after open ones, lots without a PO after all of them", () => {
    const closed = lots.map((l) => (l.netsuite_po_ref === "PO-1001" ? { ...l, status: "released" as const } : l));
    expect(groupByPo(closed).map((x) => x.po)).toEqual(["PO-1002", "PO-1003", "PO-1001", null]);
  });

  it("filters by search, stage and supplier; flatten honours collapsed POs", () => {
    expect(filterLots(lots, { ...NO_FILTER, q: "bolt" }, parts).map((l) => l.lot_code)).toEqual(["LOT-B1", "LOT-B2"]);
    expect(filterLots(lots, { ...NO_FILTER, q: "po-1003" }, parts).map((l) => l.lot_code)).toEqual(["LOT-C1"]);
    expect(filterLots(lots, { ...NO_FILTER, stage: "expected" }, parts)).toHaveLength(2);
    expect(filterLots(lots, { ...NO_FILTER, supplier: "Lumen Optics" }, parts)).toHaveLength(3);
    expect(countStages(lots)).toMatchObject({ expected: 2, received: 2, quarantined: 1, released: 1 });
    const rows = flatten(groupByPo(lots), new Set(["PO-1001"]));
    expect(rows.slice(0, 2).map((r) => r.key)).toEqual(["po:PO-1001", "po:PO-1002"]);
    expect(rows).toHaveLength(4 + 4);
  });

  it("opens on what needs action; the selected lot stays in view after it moves on", () => {
    expect(byStageView(lots, "action", null).map((l) => l.lot_code)).toEqual(["LOT-A1", "LOT-A2", "LOT-B2", "LOT-C1", "LOT-X1"]);
    expect(byStageView(lots, "action", "l3").map((l) => l.id)).toContain("l3");
    expect(byStageView(lots, "all", null)).toHaveLength(6);
    expect(needsAction(countStages(lots))).toBe(5);
  });

  it("speaks the glossary: On hold, Ready to use, Used in a build", () => {
    expect([STAGE_LABEL.quarantined, STAGE_LABEL.released, STAGE_LABEL.consumed]).toEqual(["On hold", "Ready to use", "Used in a build"]);
  });

  it("lots with no PO at all are one flat list (no group rows)", () => {
    const loose = lots.map((l) => ({ ...l, netsuite_po_ref: null }));
    const rows = inboundRows(groupByPo(loose), new Set());
    expect(rows.every((r) => r.kind === "lot")).toBe(true);
    expect(rows).toHaveLength(6);
  });

  it("a lot reads as its part and the unit it is for; sim codes carry the unit", () => {
    expect(lotWords(lots[0], parts.get("p-lens"))).toEqual({ name: "Fresnel lens", unit: "", sim: false });
    const sim = lot("ls", "X04R1-E280-6894-005E-00A1", "p-cable", "received", null, "simulated inbound", 1);
    expect(lotWords(sim, parts.get("p-cable"))).toEqual({ name: "Harness cable", unit: "P3 #0094", sim: true });
    const qr = lot("lq", "LOT-Q", "p-cable", "consumed", null, null, 1, { attrs: { for_serial: "P3-QRSIM-0001" } });
    expect(lotWords(qr, undefined).unit).toBe("P3 #0001");
  });

  it("a receipt is a receive move, the status, then received_at / qty on the lot", () => {
    const w = receiveWrites(lots[0], { qty: 38, locationId: "L-a1", note: "2 short" }, "m1", "2026-10-15T00:00:00Z");
    expect(w.map((x) => [x.method, x.path])).toEqual([
      ["POST", "/stock-moves"],
      ["POST", "/lots/l1/status"],
      ["PATCH", "/lots/l1"],
    ]);
    expect(w[0].body).toEqual({ id: "m1", kind: "receive", lot_id: "l1", qty: 38, to_location_id: "L-a1", reference: "PO-1001", occurred_at: "2026-10-15T00:00:00Z" });
    expect(w[2].lot).toMatchObject({ status: "received", qty_received: 38, received_at: "2026-10-15T00:00:00Z" });
  });

  it("receives where the part is already stocked, else into the first bin", () => {
    const locs = e.locations as Location[];
    const levels = e.stock_levels as StockLevel[];
    expect(defaultReceiveLocation(lots[0], levels, locs)).toBe("L-a1");
    expect(defaultReceiveLocation(lots[4], levels, locs)).toBe("L-a1"); // cable: no stock → first bin
    expect(toTable(lots.slice(0, 1), parts)[1]).toEqual(["PO-1001", "LOT-A1", "P3-LENS-01", "Fresnel lens", "Lumen Optics", "", 40, "", "Expected"]);
  });
});

describe("inbound strip and groups", () => {
  const parts = new Map((ordersMirror().entities.parts as Part[]).map((p) => [p.id, p]));
  it("a held lot is on Received; scrapped is on no stage; the default is Received when anything waits", () => {
    const lots = ordersMirror().entities.lots as Lot[];
    const c = stageCounts(lots);
    expect(c).toEqual({ expected: 2, received: 3, released: 1, consumed: 0 });
    expect(stageFromParam(undefined, c)).toBe("received");
    expect(stageFromParam("action", { ...c, received: 0 })).toBeNull();
    expect(stageFromParam("quarantined", c)).toBe("received");
    expect(stageFromParam("all", c)).toBeNull();
    expect(stageFromParam("consumed", c)).toBe("consumed");
  });
  it("groups by PO, else the unit a kit is for (one per run), else the supplier's day; held groups first", () => {
    const kit = (id: string, run: string) => lot(id, `${run}-K`, "p-frame", "received", null, "simulated inbound truck", 1, { attrs: { case: `${run}-P3-SIM-0001/fluid-kit` } });
    const lots = [...(ordersMirror().entities.lots as Lot[]), kit("k1", "LIVE1"), kit("k2", "LIVE2")];
    const gs = groupLots(lots, parts, false, Date.parse("2026-10-14T00:00:00Z"));
    expect(gs[0].label).toBe("PO-1002 · Fastenal"); // on hold
    const labels = gs.map((g) => g.label);
    expect(labels).toContain("For P3 #0001 · Live demo 1");
    expect(labels).toContain("For P3 #0001 · Live demo 2");
    expect(labels.some((l) => /^Lumen Optics · /.test(l))).toBe(true);
    expect(supplierName("simulated inbound truck")).toBe("Inbound truck");
  });
});

describe("InboundPage (Inbound & receiving)", () => {
  let fake: FakeData;
  const start = (m: OsMirror = ordersMirror()) => {
    fake = fakeData({ status: signedInStatus(), mirror: m });
    fake.onQuery = () => ({ items: [], next_cursor: null });
    setDataBackend(fake);
  };
  beforeEach(() => {
    mirror.dispose();
    clearQueries();
    resetWarehouses();
    start();
  });
  afterEach(() => {
    cleanup();
    mirror.dispose();
    setDataBackend(null);
  });

  // The list is the kit's GroupedList: groups are headers (buttons), lots are one-line buttons by part name.
  async function list() {
    const g = await screen.findByRole("region", { name: "Inbound lots" });
    await waitFor(() => expect(within(g).getAllByRole("button").length).toBeGreaterThan(0));
    return g;
  }
  // A stage change remounts the list: a held reference falls back to the one on screen.
  const cur = (g: HTMLElement) => (g.isConnected ? g : (screen.queryByRole("region", { name: "Inbound lots" }) ?? g));
  const lotRow = (g: HTMLElement, name: string) => within(cur(g)).queryAllByRole("button").find((b) => b.classList.contains("f-row") && b.querySelector(".f-row-title")?.textContent === name) ?? null;
  const groupHead = (g: HTMLElement, label: RegExp) => within(cur(g)).getAllByRole("button").find((b) => b.classList.contains("f-group-head") && label.test(b.textContent ?? ""))!;
  const strip = (name: RegExp) => within(screen.getByRole("group", { name: "Lot stages" })).getByRole("button", { name });

  it("asks to sign in when signed out", async () => {
    fake.current = { ...fake.current, signedIn: false };
    render(<InboundPage {...props()} />);
    expect(await screen.findByRole("button", { name: /sign in/i })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Inbound" })).toBeTruthy();
  });

  it("opens on Received (held lots count there), grouped by PO; one header, no lede or Live chip", async () => {
    render(<InboundPage {...props()} />);
    const g = await list();
    expect(strip(/^Received, 3 lots, 1 on hold/).getAttribute("aria-pressed")).toBe("true");
    expect(strip(/^Expected, 2 lots/)).toBeTruthy();
    expect(strip(/^Ready, 1 lot/)).toBeTruthy();
    expect(lotRow(g, "Lens frame")).toBeTruthy();
    expect(lotRow(g, "M8 bolt")).toBeTruthy(); // on hold: still received
    expect(lotRow(g, "Fresnel lens")).toBeTruthy(); // no PO: under its supplier's day
    expect(within(g).queryAllByRole("button").filter((b) => b.classList.contains("f-row"))).toHaveLength(3);
    expect(groupHead(g, /^PO-1001 · Lumen Optics/)).toBeTruthy();
    expect(groupHead(g, /^Lumen Optics · /)).toBeTruthy();
    expect(groupHead(g, /^PO-1002 · Fastenal/).textContent).toContain("1on hold");
    expect(document.querySelector(".f-head-badges")!.textContent).toContain("1on hold");
    expect(screen.queryByText(/waiting for inspection/)).toBeNull();
    expect(document.querySelector(".lt-live")).toBeNull();
    expect(document.body.textContent).not.toMatch(/127\.0\.0\.1|Omegastar \d/);
    fireEvent.click(strip(/^Ready/));
    await waitFor(() => expect(lotRow(g, "Lens frame")).toBeNull());
    expect(lotRow(g, "M8 bolt")).toBeTruthy();
  });

  it("rows are one line: the part, the status when the stage doesn't say it, the code on hover; the one action on hover", async () => {
    render(<InboundPage {...props({ stage: "all" })} />);
    const g = await list();
    const frame = lotRow(g, "Lens frame")!;
    expect(frame.title).toMatch(/^LOT-A2 · Lumen Optics/);
    expect(frame.textContent).not.toContain("LOT-A2");
    expect(frame.textContent).toContain("Received");
    expect(within(g).getByRole("button", { name: "Release… Lens frame" })).toBeTruthy();
    expect(within(g).getAllByRole("button", { name: /^Receive… / })).toHaveLength(2);
    expect(within(g).getByRole("button", { name: "Release… M8 bolt" })).toBeTruthy(); // on hold: release, not another hold
    expect(screen.getByRole("button", { name: /^Export/ }).className).not.toContain("primary");
  });

  it("groups fold from their header", async () => {
    render(<InboundPage {...props({ stage: "all" })} />);
    const g = await list();
    const head = groupHead(g, /^PO-1001/);
    expect(head.textContent).toContain("2");
    fireEvent.click(head);
    await waitFor(() => expect(lotRow(g, "Lens frame")).toBeNull());
    fireEvent.click(head);
    await waitFor(() => expect(lotRow(g, "Lens frame")).toBeTruthy());
  });

  it("stage and supplier filters go into the tab; an old stage key still lands", async () => {
    const p = props();
    render(<InboundPage {...p} />);
    const g = await list();
    fireEvent.click(strip(/^Expected/));
    expect(p.setParams).toHaveBeenLastCalledWith(expect.objectContaining({ stage: "expected" }));
    await waitFor(() => expect(lotRow(g, "Harness cable")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(p.setParams).toHaveBeenLastCalledWith(expect.objectContaining({ stage: "all" }));
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Wirecraft" }));
    await waitFor(() => expect(within(cur(g)).queryAllByRole("button").filter((b) => b.classList.contains("f-row"))).toHaveLength(1));
    expect(p.setParams).toHaveBeenLastCalledWith(expect.objectContaining({ supplier: "Wirecraft" }));
    cleanup();
    render(<InboundPage {...props({ stage: "quarantined" })} />);
    expect((await screen.findByRole("group", { name: "Lot stages" })).querySelector('[aria-pressed="true"]')!.getAttribute("aria-label")).toMatch(/^Received/);
  });

  it("restores its stage and selection from the tab", async () => {
    render(<InboundPage {...props({ stage: "released", sel: "l3" })} />);
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-B1" });
    expect(panel.textContent).toContain("M8 bolt");
    expect(strip(/^Ready/).getAttribute("aria-pressed")).toBe("true");
  });

  it("a row opens its lot in the panel; Open lot goes to the batch's own page", async () => {
    const p = props();
    render(<InboundPage {...p} />);
    const g = await list();
    fireEvent.click(lotRow(g, "M8 bolt")!);
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-B2" });
    fireEvent.click(within(panel).getByRole("button", { name: /Open lot/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "lot", id: "l4" } });
  });

  it("↑ / ↓ move between group headers and rows", async () => {
    render(<InboundPage {...props()} />);
    const g = await list();
    const heads = within(g).getAllByRole("button").filter((b) => b.classList.contains("f-group-head") || b.classList.contains("f-row"));
    heads[0].focus();
    fireEvent.keyDown(heads[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(heads[1]);
    fireEvent.keyDown(heads[1], { key: "ArrowUp" });
    expect(document.activeElement).toBe(heads[0]);
  });

  it("Receive says what it will do, records the move, status and lot patch, optimistically", async () => {
    let release: () => void = () => {};
    fake.onWrite = (_m, path) => (path === "/stock-moves" ? null : new Promise<void>((r) => (release = r)));
    render(<InboundPage {...props({ stage: "expected" })} />);
    const g = await list();
    fireEvent.click(within(g).getByRole("button", { name: "Receive… Fresnel lens" }));
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-A1" });
    expect((within(panel).getByLabelText("Quantity arrived") as HTMLInputElement).value).toBe("40");
    expect((within(panel).getByRole("combobox", { name: "Put it at" }) as HTMLInputElement).value).toBe("Bin A-01");
    fireEvent.change(within(panel).getByLabelText("Quantity arrived"), { target: { value: "39" } });
    expect(panel.textContent).toContain("Receives 39 at Bin A-01, then waits for inspection.");
    fireEvent.click(within(panel).getByRole("button", { name: "Receive" }));
    await waitFor(() => expect(within(panel).getAllByText("Received").length).toBeGreaterThan(0));
    expect(fake.calls.filter((c) => c.method !== "GET").map((c) => c.path)).toEqual(["/stock-moves", "/lots/l1/status"]);
    await act(async () => release());
    await waitFor(() => expect(fake.calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    await act(async () => release());
    expect(fake.calls.find((c) => c.path === "/stock-moves")!.body).toMatchObject({ kind: "receive", qty: 39, to_location_id: "L-a1", lot_id: "l1" });
    expect(await within(panel).findByText("Received. It now waits for inspection.")).toBeTruthy();
    expect(within(panel).getByRole("button", { name: /Next lot that needs action/ })).toBeTruthy();
  });

  it("Release for use confirms what it means before saving", async () => {
    render(<InboundPage {...props()} />);
    const g = await list();
    fireEvent.click(within(g).getByRole("button", { name: "Release… Lens frame" }));
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-A2" });
    expect(panel.textContent).toContain("Marks this lens frame as ready to use. It can then be used in builds.");
    fireEvent.click(within(panel).getByRole("button", { name: "Release for use" }));
    await waitFor(() => expect(fake.calls.find((c) => c.method === "POST")?.body).toEqual({ status: "released", note: null }));
  });

  it("Put on hold needs a reason; a refusal rolls back and offers retry", async () => {
    fake.onWrite = () => Promise.reject(new OsError("lot is locked", 409, "conflict"));
    render(<InboundPage {...props()} />);
    const g = await list();
    fireEvent.click(lotRow(g, "Lens frame")!);
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-A2" });
    fireEvent.click(within(panel).getByRole("button", { name: "Put on hold…" }));
    const go = within(panel).getByRole("button", { name: "Put on hold" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    expect(panel.textContent).toContain("Keeps this lens frame out of builds until someone releases it.");
    fireEvent.change(within(panel).getByLabelText("Reason"), { target: { value: "Damaged" } });
    fireEvent.change(within(panel).getByLabelText("Note"), { target: { value: "cracked frames" } });
    fireEvent.click(go);
    const alert = await within(panel).findByRole("alert");
    expect(alert.textContent).toContain("Someone changed this at the same time.");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(lotRow(g, "Lens frame")).toBeTruthy(); // rolled back: still under Received
    expect(fake.calls.find((c) => c.method === "POST")!.body).toEqual({ status: "quarantined", note: "Damaged: cracked frames" });
  });

  it("the lot's story is fetched when it is selected and told in sentences", async () => {
    fake.onQuery = (path) =>
      path === "/audit"
        ? {
            items: [
              { id: "a1", seq: 3, action: "lot.status_changed", payload: { status: "received", note: "Held for incoming inspection" }, person_id: "p-ada", agent_id: null, occurred_at: "2026-10-12T00:00:00Z" },
              { id: "a2", seq: 4, action: "lot.updated", payload: { supplier_lot: null }, person_id: "p-ada", agent_id: null, occurred_at: "2026-10-12T01:00:00Z" },
            ],
            next_cursor: null,
          }
        : { items: [], next_cursor: null };
    render(<InboundPage {...props()} />);
    const g = await list();
    expect(fake.calls.some((c) => c.path === "/audit")).toBe(false);
    fireEvent.click(lotRow(g, "Lens frame")!);
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-A2" });
    await within(panel).findByText("Marked received: Held for incoming inspection");
    expect(panel.textContent).not.toMatch(/Updated/);
    expect(fake.calls.find((c) => c.path === "/audit")!.query).toMatchObject({ entity_type: "lot", entity_id: "l2" });
  });

  it("flags a lot marked used in a build that still has stock", async () => {
    const m = ordersMirror();
    m.entities.lots = [...(m.entities.lots as Lot[]), lot("l7", "LOT-U1", "p-frame", "consumed", null, null, 1)];
    m.entities.stock_levels = [...(m.entities.stock_levels as StockLevel[]), level("s9", "p-frame", "L-lab", 1, "l7")];
    mirror.dispose();
    start(m);
    render(<InboundPage {...props({ stage: "all", sel: "l7" })} />);
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-U1" });
    expect(within(panel).getByRole("note").textContent).toContain("Marked used in a build, but 1 is still recorded at Test lab.");
  });

  it("an expected lot's panel shows InvenTree's stock of the part, quiet when unavailable", async () => {
    fake.onQuery = (path) => {
      if (path === "/parts/p-lens/inventree") return { link: { inventree_part_id: 7, matched_by: "ipn" }, inventree: { id: 7, ipn: "P3-LENS-01", units: null, in_stock: 41, url: "https://inventree.test/part/7/", stock: { total: 41 }, suppliers: [{ supplier: "Lumen", sku: "LO-1", mpn: null }] } };
      if (path.endsWith("/inventree")) return Promise.reject(new OsError("upstream down", 502, "integration_upstream"));
      return { items: [], next_cursor: null };
    };
    render(<InboundPage {...props({ sel: "l1" })} />);
    const panel = await screen.findByRole("complementary", { name: "Lot LOT-A1" });
    await waitFor(() => expect(panel.querySelector(".ord-receipt-it .f-sec-headrow")!.textContent).toContain("41 in stock"));
    fireEvent.click(within(panel).getByRole("button", { name: /InvenTree/ }));
    expect(panel.querySelector('a[href="https://inventree.test/part/7/"]')).toBeTruthy();
    expect(panel.textContent).toContain("Lumen · LO-1");
    resetWarehouses();
  });

  it("a failed sync shows the error card and keeps the last rows", async () => {
    fake.current = { ...fake.current, error: "network: Failed to fetch" };
    render(<InboundPage {...props()} />);
    await list();
    expect(await screen.findByText(/Showing (the last loaded data|data from)/)).toBeTruthy();
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
  });

  it("a PO group's PO progress shows its progress and what still needs action", async () => {
    render(<InboundPage {...props()} />);
    const g = await list();
    const po = groupHead(g, /^PO-1002/).closest(".f-group")!;
    fireEvent.click(within(po as HTMLElement).getByRole("button", { name: "PO progress" }));
    const panel = await screen.findByRole("complementary", { name: "PO-1002" });
    expect(panel.textContent).toContain("Fastenal");
    expect(panel.textContent).toContain("1 on hold · 1 ready to use");
    expect(panel.textContent).not.toContain("NetSuite / Zip");
    fireEvent.click(within(panel).getByRole("button", { name: "M8 bolt" }));
    await screen.findByRole("complementary", { name: "Lot LOT-B2" });
  });
});
