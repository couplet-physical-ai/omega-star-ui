import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearQueries, mirror, setDataBackend } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import InboundPage from "../InboundPage";
import { ordersMirror } from "../live/fixtures";
import { relTime } from "../live/format";
import { resetWarehouses } from "../live/inventree";
import { receiptTimeline, utc, whoText, type ReceiptDetail } from "./ReceiptSection";

const props = () => ({
  tab: { id: "t-po", page: { kind: "procurement.inbound" }, title: "Inbound & receiving", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "procurement", name: "Procurement & Inventory", icon: "package", color: "amber" as const, lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
});

const place = (id: string, code: string, name: string) => ({ id, code, name });
const by = { person_id: "p-ada", person_name: "Ada", agent_id: "a-1", agent_name: "dexi-5-sim" };
const dock = place("L-dock", "DOCK-D1", "Inbound dock D1");
const stop = place("L-stop", "RECV-STOP-1", "Receiving stop 1");
const rack = place("L-rack", "RACK-A1", "Rack slot 1");

const scan = { id: "s1", kind: "checkin", payload: "E280-6894-0001-00A0", occurred_at: "2026-10-16T15:00:30Z", location: stop, device: "DEXI-5 drone", epc: "E280-6894-0001-00A0", by, meta: {} };
const receipt = (inventree: ReceiptDetail["inventree"]): ReceiptDetail => ({
  lot_id: "l3",
  lot_code: "LOT-B1",
  classification: "simulated",
  part: { id: "p-bolt", part_number: "BOLT", name: "Bolt", trace_level: "lot" },
  rfid_epc: "E280-6894-0001-00A0",
  received: { id: "m1", kind: "receive", qty: 1, occurred_at: "2026-10-16T15:00:00Z", from: null, to: dock, reference: null, by },
  first_scan: scan,
  scan_count: 1,
  here: { location: rack, qty: 1 },
  scans: [scan],
  moves: [
    { id: "m1", kind: "receive", qty: 1, occurred_at: "2026-10-16T15:00:00Z", from: null, to: dock, reference: null, by },
    { id: "m2", kind: "move", qty: 1, occurred_at: "2026-10-16T15:01:00Z", from: stop, to: rack, reference: null, by },
  ],
  on_hand: [{ location: rack, qty: 1 }],
  inventree,
});
const tess = { serial_id: "u7", serial_no: "P3-SIM-0007-SA-TESS", part_number: "SA-TESS", occurred_at: "2026-09-01T08:08:20Z", by };
const consumed = (r: ReceiptDetail, into: ReceiptDetail["consumed_into"]): ReceiptDetail => ({ ...r, here: null, on_hand: [], consumed_into: into });
const linked: ReceiptDetail["inventree"] = {
  state: "linked",
  message: null,
  link: { inventree_part_id: 42, matched_by: "attr" },
  part: { id: 42, name: "Bracket", ipn: "RAW-1", units: "pcs", url: "https://inventree.test/part/42/", stock: { total: 7 } },
  batch_items: [{ id: 900, batch: "LOT-B1", quantity: 1 }],
};

describe("receipt model", () => {
  it("orders scans and moves into one timeline, oldest first", () => {
    const rows = receiptTimeline(receipt(linked));
    expect(rows.map((r) => r.what)).toEqual(["Received", "Scanned (checkin)", "Moved (move)"]);
    expect(rows[1]).toMatchObject({ where: "RECV-STOP-1 · Receiving stop 1", by: "DEXI-5 drone" });
    expect(rows[2].where).toBe("RECV-STOP-1 → RACK-A1");
    expect(whoText({ person_id: null, person_name: null, agent_id: null, agent_name: null })).toBe("—");
  });

  it("formats absolute UTC times, and adds the unit a lot was consumed into to the timeline", () => {
    expect(utc("2026-09-01T08:01:01Z")).toBe("Sep 1, 08:01:01 UTC");
    expect(utc("2026-10-16T00:00:05.250+02:00")).toBe("Oct 15, 22:00:05 UTC");
    expect([utc(null), utc("not a time")]).toEqual(["—", "—"]);
    const last = receiptTimeline(consumed(receipt(linked), [{ ...tess, occurred_at: "2026-10-16T15:08:20Z", by: null }])).at(-1);
    expect(last).toMatchObject({ what: "Consumed into", where: "P3-SIM-0007-SA-TESS", by: "—" });
  });
});

describe("Lot panel: Received & scanned", () => {
  let fake: FakeData;
  beforeEach(() => {
    mirror.dispose();
    clearQueries();
    resetWarehouses();
    fake = fakeData({ status: signedInStatus(), mirror: ordersMirror() });
    fake.onQuery = () => ({ items: [], next_cursor: null });
    setDataBackend(fake);
  });
  afterEach(() => {
    cleanup();
    mirror.dispose();
    setDataBackend(null);
  });

  async function openLot(key: string, code: string) {
    render(<InboundPage {...props()} />);
    const g = await screen.findByRole("grid", { name: "Inbound lots" });
    await waitFor(() => expect(g.querySelector(`[data-key="${key}"]`)).toBeTruthy());
    fireEvent.click(g.querySelector(`[data-key="${key}"]`)!);
    return screen.findByRole("complementary", { name: `Lot ${code}` });
  }

  it("shows the EPC, who scanned it where, where it is now and InvenTree's batch beside it", async () => {
    fake.onQuery = (path) => (path === "/receipts/l3" ? receipt(linked) : { items: [], next_cursor: null });
    const panel = await openLot("l3", "LOT-B1");
    const sec = await within(panel).findByRole("region", { name: "Received and scanned" });
    expect(sec.textContent).toContain("E280-6894-0001-00A0");
    expect(sec.textContent).toContain("DEXI-5 drone · dexi-5-sim for Ada");
    expect(sec.textContent).toContain("RACK-A1 · Rack slot 1 (1)");
    expect(sec.textContent).toContain("RECV-STOP-1 · Receiving stop 1 · Oct 16, 15:00:30 UTC");
    expect(sec.textContent).toContain("DOCK-D1 · Inbound dock D1 · Oct 16, 15:00:00 UTC");
    expect(sec.textContent).not.toMatch(/ ago|just now/);
    expect(within(sec).getAllByText(/Oct 16, 15:00:30 UTC/)[0].closest("[title]")?.getAttribute("title")).toBe(relTime("2026-10-16T15:00:30Z"));
    expect(sec.textContent).not.toContain("Built into");
    expect(sec.textContent).toContain("simulated");
    const it = within(sec).getByLabelText("InvenTree counterpart");
    expect(it.textContent).toContain("#42");
    expect(it.textContent).toContain("1 stock item · 1");
    expect(it.querySelector('a[href="https://inventree.test/part/42/"]')).toBeTruthy();
  });

  it("says which unit a consumed lot went into, linked to the unit, and falls back on an older server", async () => {
    const p = props();
    fake.onQuery = (path) => (path === "/receipts/l3" ? consumed(receipt(linked), [tess]) : { items: [], next_cursor: null });
    render(<InboundPage {...p} />);
    const g = await screen.findByRole("grid", { name: "Inbound lots" });
    await waitFor(() => expect(g.querySelector('[data-key="l3"]')).toBeTruthy());
    fireEvent.click(g.querySelector('[data-key="l3"]')!);
    const sec = await screen.findByRole("region", { name: "Received and scanned" });
    await waitFor(() => expect(sec.textContent).toContain("Consumed into P3-SIM-0007-SA-TESS · Sep 1, 08:08:20 UTC"));
    expect(sec.textContent).not.toContain("Built into");
    fireEvent.click(within(sec).getAllByRole("button", { name: "P3-SIM-0007-SA-TESS" })[0]);
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "serial", id: "u7" } });
    cleanup();
    clearQueries();
    fake.onQuery = (path) => (path === "/receipts/l3" ? consumed(receipt(linked), undefined) : { items: [], next_cursor: null });
    const older = await within(await openLot("l3", "LOT-B1")).findByRole("region", { name: "Received and scanned" });
    expect(older.textContent).toContain("Not on hand");
  });

  it("lists every unit under 'Built into' when the lot is still on hand", async () => {
    const two = [tess, { ...tess, serial_id: "u8", serial_no: "P3-SIM-0008-SA-TESS", occurred_at: "2026-09-01T09:00:00Z" }];
    fake.onQuery = (path) => (path === "/receipts/l3" ? { ...receipt(linked), consumed_into: two } : { items: [], next_cursor: null });
    const panel = await openLot("l3", "LOT-B1");
    const sec = await within(panel).findByRole("region", { name: "Received and scanned" });
    expect(sec.textContent).toContain("RACK-A1 · Rack slot 1 (1)");
    expect(sec.textContent).toContain("Built intoP3-SIM-0007-SA-TESS · Sep 1, 08:08:20 UTC; P3-SIM-0008-SA-TESS · Sep 1, 09:00:00 UTC");
  });

  it("says why InvenTree is missing, and stays quiet for a lot never received", async () => {
    fake.onQuery = (path) => (path === "/receipts/l3" ? receipt({ state: "not_configured", message: null, link: null, part: null, batch_items: [] }) : { items: [], next_cursor: null });
    const panel = await openLot("l3", "LOT-B1");
    const sec = await within(panel).findByRole("region", { name: "Received and scanned" });
    expect(sec.textContent).toContain("InvenTree isn't connected");
    cleanup();
    const expected = await openLot("l1", "LOT-A1");
    expect(within(expected).queryByRole("region", { name: "Received and scanned" })).toBeNull();
    expect(fake.calls.some((c) => c.path === "/receipts/l1")).toBe(false);
  });
});
