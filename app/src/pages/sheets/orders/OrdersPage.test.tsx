import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PageProps } from "../../types";
import OrdersPage from "../OrdersPage";
import { clearQueries, mirror, setDataBackend } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import { SIGNED_OUT } from "../../../omega/data/types";
import { resetWarehouses } from "../live/inventree";
import { order, procurementMirror } from "./fixtures";
import {
  allowedNext,
  displayId,
  endStatus,
  fmtMoney,
  lineTotal,
  linesTotal,
  newOrderBody,
  nextStatus,
  sortOrders,
  stageSummary,
  toOrders,
  validateRequest,
  type Rows,
} from "./model";

function props(): PageProps {
  return {
    tab: { id: "t-1", page: { kind: "procurement.orders" }, title: "Purchase orders", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "procurement", name: "Procurement & Inventory", icon: "package", color: "amber", lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  } as unknown as PageProps;
}

const rowsOf = (m = procurementMirror()): Rows => {
  const e = m.entities as unknown as Rows & { purchase_orders: Rows["orders"]; purchase_order_lines: Rows["lines"] };
  return { orders: e.purchase_orders, vendors: e.vendors, lines: e.purchase_order_lines, people: e.people, parts: e.parts };
};

describe("model", () => {
  it("follows the server's status flow", () => {
    expect(nextStatus("requested")).toBe("approved");
    expect(nextStatus("ordered")).toBe("received");
    expect(nextStatus("closed")).toBeNull();
    expect(nextStatus("cancelled")).toBeNull();
    expect(allowedNext("requested")).toEqual(["approved", "rejected", "cancelled"]);
    expect(allowedNext("ordered")).toEqual(["received", "closed", "cancelled"]);
    expect(allowedNext("received")).toEqual(["closed"]);
    expect(endStatus("approved")).toBe("rejected");
    expect(endStatus("ordered")).toBe("cancelled");
    expect(endStatus("received")).toBeNull();
  });

  it("totals are unknown, not zero, when a price or quantity is missing", () => {
    expect(lineTotal({ qty: 3, unit: 19.99 })).toBe(59.97);
    expect(lineTotal({ qty: 3, unit: null })).toBeNull();
    expect(linesTotal([{ qty: 2, unit: 100 }, { qty: 1, unit: 0.5 }])).toBe(200.5);
    expect(linesTotal([{ qty: 2, unit: 100 }, { qty: null, unit: 1 }])).toBeNull();
    expect(fmtMoney(1234.5)).toBe("$1,234.50");
    expect(fmtMoney(null)).toBe("—");
    expect(fmtMoney(10, "EUR")).toBe("€10.00");
  });

  it("joins orders with vendors, requesters, parts and lines, newest first", () => {
    const orders = toOrders(rowsOf());
    expect(orders.map((o) => displayId(o))).toEqual(["PO-000003-K", "PO-2002", "rpo-1"]);
    expect(orders[0]).toMatchObject({ vendor: "Vendor One", requester: "Ada Lovelace", editable: true, needBy: "2026-11-01" });
    expect(orders[0].lines[0]).toMatchObject({ part: "P3-LENS-01", qty: 2, unit: 20 });
    expect(orders[1]).toMatchObject({ vendor: "Vendor Two", requester: "Grace Hopper", editable: false, source: "ramp" });
    expect(orders[2]).toMatchObject({ vendor: "", total: null, editable: false, number: "" });
    expect(orders[2].lines[0]).toMatchObject({ part: "IPN-9", qty: null, unit: null });
    const sum = stageSummary(orders);
    expect(sum.find((s) => s.status === "ordered")).toEqual({ status: "ordered", count: 2, total: 250 });
    expect(sortOrders(orders, "amount", 1).map((o) => o.total)).toEqual([null, 40, 250]);
  });

  it("validates a request and builds the POST body (requester by person, else by name)", () => {
    const empty = { vendor: "", title: "", requester: "", needBy: "", project: "", lines: [] };
    expect(Object.keys(validateRequest(empty)).sort()).toEqual(["lines", "title", "vendor"]);
    const req = { vendor: " Vendor One ", title: "Lenses", requester: "Ada Lovelace", needBy: "2026-11-01", project: "", lines: [{ part: "P3-LENS-01", desc: "", qty: 2, unit: null }] };
    expect(validateRequest(req)).toEqual({});
    let n = 0;
    const body = newOrderBody(req, { order: "o-1", line: () => `l-${++n}` }, rowsOf().people);
    expect(body).toEqual({ id: "o-1", title: "Lenses", vendor_name: "Vendor One", requester_person_id: "p-ada", project: "", due_date: "2026-11-01", notes: "", lines: [{ id: "l-1", sku: "P3-LENS-01", description: "", qty: 2 }] });
    expect(newOrderBody({ ...req, requester: "Someone Else" }, { order: "o-2", line: () => "l" }, [])).toMatchObject({ requester_name: "Someone Else" });
    expect(newOrderBody({ ...req, requester: "" }, { order: "o-3", line: () => "l" }, [])).not.toHaveProperty("requester_name");
  });
});

describe("OrdersPage", () => {
  let fake: FakeData;
  beforeEach(() => {
    mirror.dispose();
    resetWarehouses();
    clearQueries();
    fake = fakeData({ status: signedInStatus(), mirror: procurementMirror() });
    fake.onQuery = (path) => (path.endsWith("/history") ? [{ at: "2026-10-10T12:00:00Z", action: "purchase_order.created", status: "requested", note: null }] : null);
    setDataBackend(fake);
  });
  afterEach(() => {
    cleanup();
    mirror.dispose();
    setDataBackend(null);
  });

  async function mount() {
    const p = props();
    render(<OrdersPage {...p} />);
    await screen.findByText("Local request");
    return p;
  }
  /** The list's one-line rows (kit GroupedList), in order. */
  const bodyRows = () => [...screen.getByRole("region", { name: "Requests" }).querySelectorAll<HTMLElement>(".f-row")];
  const rowNamed = (name: string) => bodyRows().find((r) => r.querySelector(".f-row-title")?.textContent === name)!;
  const strip = () => screen.getByRole("group", { name: "Order stages" });
  const stage = (name: RegExp) => within(strip()).getByRole("button", { name });
  /** The page with its tab params kept in state, as the shell does. */
  async function mountHost(initial: Record<string, string> = {}, open = vi.fn()) {
    const spy = vi.fn();
    function Host() {
      const [params, setParams] = useState<Record<string, string>>(initial);
      const p = props();
      return (
        <OrdersPage
          {...p}
          tab={{ ...p.tab, page: { kind: "procurement.orders", params } }}
          open={open}
          setParams={(x) => {
            spy(x);
            setParams((s) => ({ ...s, ...x }));
          }}
        />
      );
    }
    render(<Host />);
    await screen.findAllByText("Local request");
    return spy;
  }

  it("lists Omegastar's purchase orders by vendor, one line each, with no sample or placeholder text", async () => {
    await mount();
    expect(bodyRows()).toHaveLength(3);
    // DESIGN §5: no Live chip; the server address stays out of the page.
    expect(document.querySelector(".lt-live")).toBeNull();
    expect(screen.queryByText(/sample|placeholder|not connected|127\.0\.0\.1/i)).toBeNull();
    // The lifetime strip: five stages, rejected / cancelled fold into Closed.
    expect(strip().querySelectorAll(".f-stage")).toHaveLength(5);
    expect(stage(/^Ordered, 2 orders/)).toBeTruthy();
    // Groups by vendor, with lines and the known total (never "$0" for unknown totals).
    const heads = [...document.querySelectorAll(".f-group-head")].map((h) => h.querySelector(".f-group-label")!.textContent);
    expect(heads).toEqual(["Vendor One", "Vendor Two", "No vendor yet"]);
    expect(document.querySelectorAll(".f-group-head")[1].textContent).toContain("$250");
    // The source and the PO number are on hover (R1 #36), not a second line.
    expect(rowNamed("Imported order").title).toMatch(/from Ramp/);
    expect(rowNamed("Local request").title).toMatch(/^PO-000003-K · Vendor One/);
    // an untitled import reads as what its first line is, never an id tail
    expect(bodyRows()[2].textContent).toContain("Derived line");
    expect(bodyRows()[2].textContent).not.toContain("-po-1");
    // tones from the glossary: Ordered is info, never the brand accent
    expect(rowNamed("Imported order").querySelector(".f-badge")!.getAttribute("data-tone")).toBe("info");
    expect(document.querySelector(".pill.accent")).toBeNull();
    expect(screen.getByRole("button", { name: /New request/ }).className).toContain("primary");
  });

  it("signed out: the sign-in card and no orders", async () => {
    fake.current = { ...SIGNED_OUT };
    render(<OrdersPage {...props()} />);
    await screen.findByRole("button", { name: /Sign in/ });
    expect(screen.queryByLabelText("Requests")).toBeNull();
    expect(screen.queryByText("Local request")).toBeNull();
  });

  it("empty: one line and a New request button (where orders come from is the header's tip), no pipeline of zeros", async () => {
    fake.mirrorValue = { seq: 2, entities: { people: [], vendors: [], purchase_orders: [], purchase_order_lines: [] } };
    const p = props();
    render(<OrdersPage {...p} />);
    await screen.findByText("No purchase orders yet");
    expect(screen.queryByText(/appear here automatically/)).toBeNull(); // the second sentence went to the tip
    expect(screen.queryByRole("group", { name: "Order stages" })).toBeNull();
    // One New request, and no search or status filter that could only match nothing (R1 #37, R5 F40).
    const buttons = screen.getAllByRole("button", { name: /New request/ });
    expect(buttons).toHaveLength(1);
    expect(screen.queryByRole("searchbox", { name: "Search requests" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Group by" })).toBeNull();
    fireEvent.click(buttons[0]);
    expect(p.setParams).toHaveBeenCalledWith({ new: "1", selected: "" });
  });

  it("a server without a procurement area says so and offers no New request", async () => {
    fake.mirrorValue = { seq: 2, entities: { people: [] } };
    render(<OrdersPage {...props()} />);
    await screen.findByText("Purchase orders aren't available on this server yet");
    expect(screen.queryByText(/Omegastar at/)).toBeNull();
    expect(screen.queryByRole("button", { name: /New request/ })).toBeNull();
  });

  it("filters by stage and search; both live in the tab params; old status values land on Closed", async () => {
    const setParams = await mountHost();
    fireEvent.click(stage(/^Ordered/));
    expect(bodyRows()).toHaveLength(2);
    expect(setParams).toHaveBeenLastCalledWith({ status: "ordered" });
    fireEvent.click(stage(/^Requested/));
    expect(bodyRows()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(setParams).toHaveBeenLastCalledWith({ status: "" });
    fireEvent.change(screen.getByLabelText("Search requests"), { target: { value: "zzzz-nothing" } });
    expect(screen.getByText("No requests match")).toBeTruthy();
    expect(setParams).toHaveBeenLastCalledWith({ q: "zzzz-nothing" });
    cleanup();
    await mountHost({ status: "ended", selected: "po-3" });
    expect(stage(/^Closed/).getAttribute("aria-pressed")).toBe("true");
  });

  it("groups by status on request (kept in the tab)", async () => {
    const setParams = await mountHost();
    fireEvent.click(screen.getByRole("button", { name: "By status" }));
    expect(setParams).toHaveBeenLastCalledWith({ group: "status" });
    const heads = [...document.querySelectorAll(".f-group-head .f-group-label")].map((h) => h.textContent);
    expect(heads).toEqual(["Requested", "Ordered"]);
    expect(rowNamed("Local request").querySelector(".f-badge")).toBeNull(); // its group says it
  });

  it("a selection the stage hides says so and offers to show it", async () => {
    await mountHost({ selected: "po-3", status: "ordered" });
    expect(bodyRows()).toHaveLength(2);
    expect(screen.getByText(/is hidden by the stage/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show anyway" }));
    expect(bodyRows()).toHaveLength(3);
  });

  it("detail: actions up top, inferred status steps, receipt, and an imported order is read-only", async () => {
    const setParams = await mountHost();
    fireEvent.click(rowNamed("Local request"));
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    expect(within(panel).getByTestId("po-total").textContent).toBe("$40.00");
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/purchase-orders/po-3/history")).toBe(true));
    // the actions sit in the header, as verbs
    const head = panel.querySelector(".po-dhead") as HTMLElement;
    expect(within(head).getByRole("button", { name: "Approve" })).toBeTruthy();
    expect(within(head).getByRole("button", { name: "Reject…" })).toBeTruthy();
    expect(setParams).toHaveBeenCalledWith(expect.objectContaining({ selected: "po-3" }));
    // the part links to its page
    expect(within(panel).getByRole("button", { name: "P3-LENS-01" })).toBeTruthy();

    fireEvent.click(rowNamed("Imported order"));
    const imported = screen.getByRole("complementary", { name: "Request detail" });
    expect(within(imported).getByRole("link", { name: /Open in Ramp/ }).getAttribute("href")).toBe("https://app.ramp.test/po/rpo-2");
    expect(within(imported).queryByRole("button", { name: /Approve|Mark/ })).toBeNull();
    expect(within(imported).getByText(/Managed in Ramp/)).toBeTruthy();
    // imported straight into Ordered: Requested and Approved are done, Ordered is now
    const steps = imported.querySelector(".po-tl")!;
    const items = [...steps.querySelectorAll("li")];
    expect(items.map((li) => li.className)).toEqual(["done", "done", "now", "todo", "todo"]);
    expect(items[2].textContent).toMatch(/Ordered.*Now.*Imported as Ordered/);
    // nothing has arrived: the receipt says so (no received quantities recorded by Ramp)
    expect(within(imported).getByLabelText("Received").textContent).toContain("doesn't say");
    fireEvent.keyDown(imported, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Request detail" })).toBeNull();
  });

  it("a partly received order is flagged on the row and the strip; the panel and lines say how much", async () => {
    fake.mirrorValue = procurementMirror();
    const lines = fake.mirrorValue.entities.purchase_order_lines as { id: string; received_qty: number | null; qty: number | null }[];
    lines.find((l) => l.id === "l-2")!.received_qty = 3;
    await mountHost({ selected: "po-2" });
    expect(rowNamed("Imported order").textContent).toContain("Partly received");
    expect(stage(/^Ordered, 2 orders, 1 partly received/)).toBeTruthy();
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    expect(within(panel).getByLabelText("Received").textContent).toBe("3 of 5 received · 2 still to come");
    expect(panel.querySelector(".po-lcard")!.textContent).toMatch(/Ordered 5.*Received 3.*Open 2/);
  });

  it("links the lots received against the order to Inbound", async () => {
    fake.mirrorValue = procurementMirror();
    (fake.mirrorValue.entities.purchase_orders as { id: string; netsuite_po_ref: string | null }[]).find((o) => o.id === "po-2")!.netsuite_po_ref = "NS-77";
    fake.mirrorValue.entities.lots = [lot("lot-a", "NS-77"), lot("lot-b", "NS-77"), lot("lot-c", "NS-99")];
    const open = vi.fn();
    await mountHost({ selected: "po-2" }, open);
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    expect(within(panel).getByText(/lots received against this order/).textContent).toContain("2");
    fireEvent.click(within(panel).getByRole("button", { name: /Open in Inbound/ }));
    expect(open).toHaveBeenCalledWith({ kind: "procurement.inbound", params: { sel: "po:NS-77" } });
  });

  it("approving writes the status to Omegastar, optimistically", async () => {
    let answer: (v: unknown) => void = () => {};
    fake.onWrite = () => new Promise((r) => (answer = r));
    await mountHost({ selected: "po-3" });
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    fireEvent.click(within(panel).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Mark ordered" })).toBeTruthy());
    expect(fake.calls.filter((c) => c.method === "POST")).toEqual([
      expect.objectContaining({ path: "/purchase-orders/po-3/status", body: { status: "approved" }, opts: expect.objectContaining({ idempotencyKey: expect.any(String) }) }),
    ]);
    answer({ ...mirror.row("purchase_orders", "po-3"), status: "approved" });
  });

  it("rejecting asks first, keeps the reason, and a failure rolls back and says why", async () => {
    fake.onWrite = () => Promise.reject({ status: 409, code: "conflict", message: "purchase order po-3 is closed" });
    await mountHost({ selected: "po-3" });
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    fireEvent.click(within(panel).getByRole("button", { name: "Reject…" }));
    expect(fake.calls.filter((c) => c.method === "POST")).toEqual([]);
    const ask = within(panel).getByRole("group", { name: "Reject request" });
    expect(ask.textContent).toContain("Reject Local request?");
    fireEvent.click(within(ask).getByRole("button", { name: "Keep it" }));
    expect(within(panel).queryByRole("group", { name: "Reject request" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Reject…" }));
    fireEvent.change(within(panel).getByLabelText(/Reason/), { target: { value: "Duplicate" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Reject" }));
    const alert = await within(panel).findByRole("alert");
    expect(alert.textContent).toContain("Couldn't reject it");
    expect(alert.textContent).toContain("is closed");
    expect(fake.calls.find((c) => c.method === "POST")).toMatchObject({ body: { status: "rejected", note: "Duplicate" } });
    expect(mirror.row("purchase_orders", "po-3")).toMatchObject({ status: "requested" });
  });

  it("validates (a blank line is no error), then creates a request in Omegastar and selects it", async () => {
    fake.onWrite = (_m, _p, body) => ({ ...order((body as { id: string }).id), ...(body as object), po_number: "PO-000042-C", vendor_id: "v-1" });
    await mountHost({ new: "1" });
    const form = screen.getByRole("complementary", { name: "New purchase request" });
    expect([...form.querySelectorAll("datalist option")].map((o) => (o as HTMLOptionElement).value)).toEqual(["Vendor One", "Vendor Two", "Pilot", "P3-LENS-01"]);
    fireEvent.change(within(form).getByLabelText("Title"), { target: { value: "Spare lenses" } });
    fireEvent.click(within(form).getByRole("button", { name: "Submit request" }));
    expect(within(form).getByText("Vendor is required")).toBeTruthy();
    expect(within(form).getByText("Add at least one line item")).toBeTruthy();
    expect(within(form).queryByText(/Each line needs/)).toBeNull();
    expect(fake.calls.filter((c) => c.method === "POST")).toEqual([]);

    fireEvent.change(within(form).getByLabelText("Vendor"), { target: { value: "Vendor One" } });
    fireEvent.change(within(form).getByLabelText("Part no. 1"), { target: { value: "P3-LENS-01" } });
    expect(within(form).getByLabelText("Description 1")).toHaveProperty("value", "Fresnel lens");
    fireEvent.change(within(form).getByLabelText("Qty 1"), { target: { value: "5" } });
    fireEvent.change(within(form).getByLabelText("Unit price 1"), { target: { value: "20" } });
    expect(within(form).getByTestId("po-form-total").textContent).toBe("$100.00");
    fireEvent.click(within(form).getByRole("button", { name: "Add line" }));
    fireEvent.click(within(form).getByRole("button", { name: "Submit request" }));

    const panel = await screen.findByRole("complementary", { name: "Request detail" });
    expect(within(panel).getByText("Spare lenses")).toBeTruthy();
    const post = fake.calls.find((c) => c.method === "POST")!;
    expect(post).toMatchObject({ path: "/purchase-orders", body: { title: "Spare lenses", vendor_name: "Vendor One", lines: [{ sku: "P3-LENS-01", qty: 5, unit_price: 20 }] } });
    expect((post.body as { lines: unknown[] }).lines).toHaveLength(1);
    expect(bodyRows()).toHaveLength(4);
  });

  it("a BOM shortage opens a prefilled request", async () => {
    await mountHost({ new: "1", part: "P3-LENS-01", qty: "24", desc: "Fresnel lens", title: "Fresnel lens for P3-ASSY" });
    const form = screen.getByRole("complementary", { name: "New purchase request" });
    expect(within(form).getByLabelText("Part no. 1")).toHaveProperty("value", "P3-LENS-01");
    expect(within(form).getByLabelText("Qty 1")).toHaveProperty("value", "24");
    expect(within(form).getByLabelText("Title")).toHaveProperty("value", "Fresnel lens for P3-ASSY");
  });

  it("each part line shows the warehouse's stock, supplier and a link; read-only and lazy", async () => {
    fake.onQuery = (path, q) =>
      path === "/integrations/inventree/parts"
        ? { items: [{ id: 3, ipn: String(q?.q ?? ""), units: "ea", in_stock: 12, url: "https://inventree.test/part/3/", suppliers: [{ supplier: "Acme", sku: "A-1", mpn: "M-1" }] }] }
        : path.endsWith("/history")
          ? []
          : null;
    await mountHost();
    expect(fake.calls.filter((c) => c.path === "/integrations/inventree/parts")).toEqual([]);
    fireEvent.click(rowNamed("Local request"));
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    const line = await within(panel).findByLabelText("Warehouse stock for P3-LENS-01");
    await waitFor(() => expect(line.textContent).toContain("Warehouse stock: 12 on hand"));
    expect(line.textContent).not.toMatch(/InvenTree \(warehouse\)/);
    expect(within(line).getByRole("link", { name: /Open in InvenTree/ }).getAttribute("href")).toBe("https://inventree.test/part/3/");
    expect(fake.calls.every((c) => c.method === "GET" || c.method === "SYNC")).toBe(true);
  });
});

const lot = (id: string, po: string) => ({
  id,
  lot_code: id.toUpperCase(),
  part_id: "p-lens",
  part_revision_id: null,
  supplier: null,
  supplier_lot: null,
  qty_received: 1,
  received_at: "2026-10-11T12:00:00Z",
  netsuite_po_ref: po,
  status: "received",
  attrs: {},
  created_at: "2026-10-11T12:00:00Z",
  updated_at: "2026-10-11T12:00:00Z",
  person_id: null,
  agent_id: null,
});
