import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearQueries, mirror, setDataBackend, type Lot, type OsMirror } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import InboundPage from "../InboundPage";
import { ordersMirror } from "../live/fixtures";
import { resetWarehouses } from "../live/inventree";
import { whoText, type ReceiptDetail } from "./ReceiptSection";
import { lotSteps, noteText, receiptSteps, type AuditEntry } from "./timeline";

const props = (params: Record<string, string> = {}) => ({
  tab: { id: "t-po", page: { kind: "procurement.inbound", params }, title: "Inbound & receiving", parent: null, createdAt: "", lastSeen: "" },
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
const bench = place("L-bench", "BENCH-2", "Bench 2");

const scan = { id: "s1", kind: "checkin", payload: "E280-6894-0001-00A0", occurred_at: "2026-10-16T15:00:30Z", location: stop, device: "DEXI-5 drone (RFID) (robot)", epc: "E280-6894-0001-00A0", by, meta: {} };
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
const tess = { serial_id: "u7", serial_no: "X04R1-P3-SIM-0007-SA-TESS", part_number: "SA-TESS", occurred_at: "2026-10-16T16:08:20Z", by };
const issue = { id: "m3", kind: "issue", qty: 1, occurred_at: "2026-10-16T16:08:00Z", from: bench, to: null, reference: null, by };
const consumed = (r: ReceiptDetail, into: ReceiptDetail["consumed_into"]): ReceiptDetail => ({ ...r, here: null, on_hand: [], moves: [...r.moves, issue], consumed_into: into });
const linked: ReceiptDetail["inventree"] = {
  state: "linked",
  message: null,
  link: { inventree_part_id: 42, matched_by: "attr" },
  part: { id: 42, name: "Bracket", ipn: "RAW-1", units: null, url: "https://inventree.test/part/42/", stock: { total: 7 } },
  batch_items: [{ id: 900, batch: "LOT-B1", quantity: 1 }],
};
const audit = (id: string, at: string, action: string, payload: AuditEntry["payload"]): AuditEntry => ({ id, seq: Number(id.slice(1)), action, payload, person_id: "p-ada", agent_id: null, occurred_at: at });

describe("a lot's story", () => {
  it("tells scans and moves as sentences with names, not codes, oldest first", () => {
    expect(receiptSteps(receipt(linked)).sort((a, b) => a.at.localeCompare(b.at)).map((s) => s.text)).toEqual([
      "Received at Inbound dock D1",
      "Checked in at Receiving stop 1 by DEXI-5 drone",
      "Moved from Receiving stop 1 to Rack slot 1",
    ]);
    expect(whoText({ person_id: null, person_name: null, agent_id: null, agent_name: null })).toBe("");
  });

  it("folds the issue move into the build it went into, and never says '→ —'", () => {
    const steps = lotSteps(consumed(receipt(linked), [tess]), []);
    expect(steps.at(-1)).toMatchObject({ text: "Used in TESS sub-assembly for P3 #0007 at Bench 2", serial: { id: "u7" } });
    expect(steps.map((s) => s.text).join("|")).not.toMatch(/→|Issued/);
  });

  it("merges the audit trail, dropping what the receipt already says and edits that say nothing", () => {
    const steps = lotSteps(receipt(linked), [
      audit("a1", "2026-10-16T14:00:00Z", "lot.created", {}),
      audit("a2", "2026-10-16T15:00:01Z", "lot.status_changed", { status: "received", note: "sim is-manufacturing-sim: received at dock" }),
      audit("a3", "2026-10-16T15:00:02Z", "lot.updated", { supplier_lot: null }),
      audit("a4", "2026-10-16T17:00:00Z", "lot.status_changed", { status: "quarantined", note: "Damaged: cracked" }),
    ]);
    expect(steps.map((s) => s.text)).toEqual([
      "Registered in Omega Star",
      "Received at Inbound dock D1",
      "Checked in at Receiving stop 1 by DEXI-5 drone",
      "Moved from Receiving stop 1 to Rack slot 1",
      "Put on hold: Damaged: cracked",
    ]);
  });

  it("reads simulation notes as simulation, with dates and codes in words", () => {
    expect(noteText("sim mideast-deployment-sim/X04R1:X04R1-P3-SIM-0088:0052")).toMatchObject({ sim: true, text: expect.stringContaining("Simulation step 52") });
    const free = noteText("sim omega-demo/QRSIM-0001: consumed into P3-QRSIM-0001 at 2026-10-14T13:20:00Z (WO-QRS1-P3-QRSIM-0001)")!;
    expect(free.sim).toBe(true);
    expect(free.text).not.toMatch(/T13:20|Z\b|omega-demo/);
    expect(noteText("cracked frames")).toEqual({ text: "Cracked frames", sim: false });
    expect(noteText("  ")).toBeNull();
  });
});

describe("Lot panel: what happened", () => {
  let fake: FakeData;
  const start = (m: OsMirror = ordersMirror()) => {
    fake = fakeData({ status: signedInStatus(), mirror: m });
    fake.onQuery = () => ({ items: [], next_cursor: null });
    setDataBackend(fake);
  };
  const withLot = (patch: Partial<Lot>) => {
    const m = ordersMirror();
    m.entities.lots = (m.entities.lots as Lot[]).map((l) => (l.id === "l3" ? { ...l, ...patch } : l));
    return m;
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

  const openLot = (id: string, code: string, p = props({ stage: "all", sel: id })) => {
    render(<InboundPage {...p} />);
    return screen.findByRole("complementary", { name: `Lot ${code}` });
  };

  it("one timeline in sentences, where it is now, and InvenTree's batch beside it", async () => {
    fake.onQuery = (path) => (path === "/receipts/l3" ? receipt(linked) : { items: [], next_cursor: null });
    const panel = await openLot("l3", "LOT-B1");
    await within(panel).findByText("Moved from Receiving stop 1 to Rack slot 1");
    expect(panel.textContent).toContain("Checked in at Receiving stop 1 by DEXI-5 drone");
    expect(panel.textContent).toContain("Rack slot 1");
    expect(panel.textContent).not.toMatch(/UTC|\(move\)|\(checkin\)|RECV-STOP-1/);
    const it = panel.querySelector<HTMLElement>(".ord-receipt-it")!;
    expect(it.querySelector(".f-sec-headrow")!.textContent).toContain("Bracket"); // shut, its state in the header
    fireEvent.click(within(it).getByRole("button", { name: /InvenTree/ }));
    expect(it.textContent).toMatch(/1 in 1 stock item/);
    expect(it.querySelector('a[href="https://inventree.test/part/42/"]')).toBeTruthy();
    expect(panel.textContent).not.toContain("RFID tag"); // codes wait under Details
    fireEvent.click(within(panel).getByRole("button", { name: /^Details/ }));
    expect(panel.textContent).toContain("RFID tag");
  });

  it("shows the last three steps, then all of them on request", async () => {
    fake.onQuery = (path) =>
      path === "/receipts/l3" ? receipt(linked) : path === "/audit" ? { items: [audit("a1", "2026-10-16T14:00:00Z", "lot.created", {})], next_cursor: null } : { items: [], next_cursor: null };
    const panel = await openLot("l3", "LOT-B1");
    const more = await within(panel).findByRole("button", { name: "Show all 4" });
    expect(panel.querySelectorAll(".ord-history > li")).toHaveLength(3);
    fireEvent.click(more);
    expect(panel.querySelectorAll(".ord-history > li")).toHaveLength(4);
    expect(panel.textContent).toContain("Registered in Omega Star");
  });

  it("a used lot says which unit it went into, linked", async () => {
    mirror.dispose();
    start(withLot({ status: "consumed" }));
    fake.onQuery = (path) => (path === "/receipts/l3" ? consumed(receipt(linked), [tess]) : { items: [], next_cursor: null });
    const p = props({ stage: "all", sel: "l3" });
    const panel = await openLot("l3", "LOT-B1", p);
    await waitFor(() => expect(within(panel).getByLabelText("Now").textContent).toContain("used in TESS sub-assembly for P3 #0007"));
    fireEvent.click(within(within(panel).getByLabelText("Now")).getByRole("button", { name: "TESS sub-assembly for P3 #0007" }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "serial", id: "u7" } });
    expect(panel.textContent).not.toContain("Not on hand anywhere");
  });

  it("marks a simulated time in the future instead of reading it as now", async () => {
    mirror.dispose();
    start(withLot({ attrs: { simulated: true } }));
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
    fake.onQuery = (path) => (path === "/receipts/l3" ? { ...receipt(linked), scans: [{ ...scan, occurred_at: later }] } : { items: [], next_cursor: null });
    const panel = await openLot("l3", "LOT-B1");
    await within(panel).findByText(/\(simulated time\)/);
    expect(panel.textContent).not.toMatch(/just now/);
  });

  it("says why InvenTree is missing, and fetches no receipt for a lot not yet here", async () => {
    fake.onQuery = (path) => (path === "/receipts/l3" ? receipt({ state: "not_configured", message: null, link: null, part: null, batch_items: [] }) : { items: [], next_cursor: null });
    const panel = await openLot("l3", "LOT-B1");
    await waitFor(() => expect(panel.querySelector(".ord-receipt-it .f-sec-headrow")!.textContent).toContain("Not connected"));
    fireEvent.click(within(panel.querySelector<HTMLElement>(".ord-receipt-it")!).getByRole("button", { name: /InvenTree/ }));
    expect(panel.querySelector(".ord-receipt-it")!.textContent).toContain("InvenTree isn't connected to Omega Star.");
    cleanup();
    await openLot("l1", "LOT-A1");
    expect(fake.calls.some((c) => c.path === "/receipts/l1")).toBe(false);
  });
});
