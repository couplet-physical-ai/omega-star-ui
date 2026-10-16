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
  const bodyRows = () => within(screen.getByLabelText("Requests")).queryAllByRole("row").slice(1);

  it("lists Omegastar's purchase orders live, with no sample or placeholder text", async () => {
    await mount();
    expect(bodyRows()).toHaveLength(3);
    expect(screen.getByText("Live · Omegastar omegastar.test")).toBeTruthy();
    expect(screen.queryByText(/sample|placeholder|not connected/i)).toBeNull();
    const strip = screen.getByRole("group", { name: "Pipeline" });
    expect(within(strip).getAllByRole("button")).toHaveLength(7);
    expect(within(strip.querySelector('[data-stage="ordered"]') as HTMLElement).getByText("2")).toBeTruthy();
    expect(within(bodyRows()[1]).getByText("Ramp")).toBeTruthy();
    expect(within(bodyRows()[2]).getAllByText("—").length).toBeGreaterThan(0);
  });

  it("signed out: the sign-in card and no orders", async () => {
    fake.current = { ...SIGNED_OUT };
    render(<OrdersPage {...props()} />);
    await screen.findByRole("button", { name: /Sign in/ });
    expect(screen.queryByLabelText("Requests")).toBeNull();
    expect(screen.queryByText("Local request")).toBeNull();
  });

  it("empty: says where purchase orders come from", async () => {
    fake.mirrorValue = { seq: 2, entities: { people: [], vendors: [], purchase_orders: [], purchase_order_lines: [] } };
    render(<OrdersPage {...props()} />);
    await screen.findByText("No purchase orders yet");
    expect(screen.getByText(/imported from Ramp \(Lightspeed's purchasing\) and InvenTree, or when someone makes one with/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /New request/ })).toHaveProperty("disabled", false);
  });

  it("a server without a procurement area says so and offers no New request", async () => {
    fake.mirrorValue = { seq: 2, entities: { people: [] } };
    render(<OrdersPage {...props()} />);
    await screen.findByText("Purchase orders aren't on this server yet");
    expect(screen.getByRole("button", { name: /New request/ })).toHaveProperty("disabled", true);
  });

  it("filters by status and search", async () => {
    await mount();
    fireEvent.click(screen.getByRole("group", { name: "Pipeline" }).querySelector('[data-stage="ordered"]') as HTMLElement);
    expect(bodyRows()).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("Status filter"), { target: { value: "requested" } });
    expect(bodyRows()).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Status filter"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("Search requests"), { target: { value: "zzzz-nothing" } });
    expect(screen.getByText("No requests match")).toBeTruthy();
  });

  it("detail: lines, history from the audit chain, and an imported order is read-only", async () => {
    const p = await mount();
    fireEvent.click(bodyRows()[0]);
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    expect(within(panel).getByTestId("po-total").textContent).toBe("$40.00");
    await waitFor(() => expect(within(panel).getByText("Oct 10, 2026", { exact: false })).toBeTruthy());
    expect(fake.calls.some((c) => c.path === "/purchase-orders/po-3/history")).toBe(true);
    expect(within(panel).getByRole("button", { name: "Advance to Approved" })).toBeTruthy();
    expect(p.setParams).toHaveBeenCalledWith({ selected: "po-3" });
    fireEvent.click(bodyRows()[1]);
    const imported = screen.getByRole("complementary", { name: "Request detail" });
    expect(within(imported).getByRole("link", { name: /Ramp/ }).getAttribute("href")).toBe("https://app.ramp.test/po/rpo-2");
    expect(within(imported).queryByRole("button", { name: /Advance/ })).toBeNull();
    expect(within(imported).getByText(/Imported from Ramp/)).toBeTruthy();
    fireEvent.keyDown(imported, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Request detail" })).toBeNull();
  });

  it("advancing writes the status to Omegastar, optimistically", async () => {
    let answer: (v: unknown) => void = () => {};
    fake.onWrite = () => new Promise((r) => (answer = r));
    await mount();
    fireEvent.click(bodyRows()[0]);
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    fireEvent.click(within(panel).getByRole("button", { name: "Advance to Approved" }));
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Advance to Ordered" })).toBeTruthy());
    expect(fake.calls.filter((c) => c.method === "POST")).toEqual([
      expect.objectContaining({ path: "/purchase-orders/po-3/status", body: { status: "approved" }, opts: expect.objectContaining({ idempotencyKey: expect.any(String) }) }),
    ]);
    answer({ ...mirror.row("purchase_orders", "po-3"), status: "approved" });
  });

  it("a failed status change rolls back and says why", async () => {
    fake.onWrite = () => Promise.reject({ status: 409, code: "conflict", message: "purchase order po-3 is closed" });
    await mount();
    fireEvent.click(bodyRows()[0]);
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    fireEvent.click(within(panel).getByRole("button", { name: "Reject" }));
    await within(panel).findByRole("alert");
    expect(within(panel).getByRole("alert").textContent).toContain("is closed");
    expect(mirror.row("purchase_orders", "po-3")).toMatchObject({ status: "requested" });
  });

  it("validates, then creates a request in Omegastar and selects it", async () => {
    fake.onWrite = (_m, _p, body) => ({ ...order((body as { id: string }).id), ...(body as object), po_number: "PO-000042-C", vendor_id: "v-1" });
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /New request/ }));
    const form = screen.getByRole("complementary", { name: "New request" });
    expect([...form.querySelectorAll("datalist option")].map((o) => (o as HTMLOptionElement).value)).toEqual(["Vendor One", "Vendor Two", "Pilot"]);
    fireEvent.click(within(form).getByRole("button", { name: "Create request" }));
    expect(within(form).getByText("Vendor is required")).toBeTruthy();
    expect(fake.calls.filter((c) => c.method === "POST")).toEqual([]);

    fireEvent.change(within(form).getByLabelText("Vendor"), { target: { value: "Vendor One" } });
    fireEvent.change(within(form).getByLabelText("Title"), { target: { value: "Spare lenses" } });
    fireEvent.change(within(form).getByLabelText("Part no. 1"), { target: { value: "P3-LENS-01" } });
    fireEvent.change(within(form).getByLabelText("Qty 1"), { target: { value: "5" } });
    fireEvent.change(within(form).getByLabelText("Unit price 1"), { target: { value: "20" } });
    expect(within(form).getByTestId("po-form-total").textContent).toBe("$100.00");
    fireEvent.click(within(form).getByRole("button", { name: "Create request" }));

    const panel = await screen.findByRole("complementary", { name: "Request detail" });
    expect(within(panel).getByText("Spare lenses")).toBeTruthy();
    const post = fake.calls.find((c) => c.method === "POST")!;
    expect(post).toMatchObject({ path: "/purchase-orders", body: { title: "Spare lenses", vendor_name: "Vendor One", lines: [{ sku: "P3-LENS-01", qty: 5, unit_price: 20 }] } });
    expect(bodyRows()).toHaveLength(4);
  });

  it("each part line shows InvenTree's on hand, supplier and a link; read-only and lazy", async () => {
    fake.onQuery = (path, q) =>
      path === "/integrations/inventree/parts"
        ? { items: [{ id: 3, ipn: String(q?.q ?? ""), units: "ea", in_stock: 12, url: "https://inventree.test/part/3/", suppliers: [{ supplier: "Acme", sku: "A-1", mpn: "M-1" }] }] }
        : path.endsWith("/history")
          ? []
          : null;
    await mount();
    expect(fake.calls.filter((c) => c.path === "/integrations/inventree/parts")).toEqual([]);
    fireEvent.click(bodyRows()[0]);
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    const lines = await within(panel).findAllByLabelText(/^InvenTree \(warehouse\) for /);
    expect(lines).toHaveLength(1);
    await waitFor(() => expect(lines[0].textContent).toContain("12"));
    expect(within(lines[0]).getByRole("link", { name: /Open in InvenTree/ }).getAttribute("href")).toBe("https://inventree.test/part/3/");
    expect(fake.calls.every((c) => c.method === "GET" || c.method === "SYNC")).toBe(true);
  });
});

