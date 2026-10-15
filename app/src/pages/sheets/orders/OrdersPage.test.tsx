import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PageProps } from "../../types";

vi.mock("../../../omega/store", () => ({
  store: {
    get: vi.fn(() => Promise.resolve(undefined)),
    set: vi.fn(() => Promise.resolve()),
    delete: vi.fn(() => Promise.resolve()),
    keys: vi.fn(() => Promise.resolve([])),
  },
  debounce: <A extends unknown[]>(fn: (...a: A) => void, ms = 400) => {
    let t: ReturnType<typeof setTimeout> | undefined;
    let last: A;
    const d = (...a: A) => {
      last = a;
      clearTimeout(t);
      t = setTimeout(() => fn(...last), ms);
    };
    d.flush = () => {
      if (t !== undefined) {
        clearTimeout(t);
        t = undefined;
        fn(...last);
      }
    };
    return d;
  },
}));

import OrdersPage from "../OrdersPage";
import { mirror, setDataBackend } from "../../../omega/data";
import { fakeData, signedInStatus } from "../../../omega/data/fake";
import { resetWarehouses } from "../live/inventree";
import {
  advance,
  canReject,
  createRequest,
  displayId,
  fmtUsd,
  lineTotal,
  nextPoId,
  nextPrId,
  nextStatus,
  orderTotal,
  reject,
  sortOrders,
  stageSummary,
  validateRequest,
} from "./model";
import { sampleOrders } from "./sample";

afterEach(cleanup);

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

async function mount() {
  const p = props();
  render(<OrdersPage {...p} />);
  await screen.findByText("Purchase orders");
  return p;
}

const bodyRows = () => within(screen.getByLabelText("Requests")).queryAllByRole("row").slice(1);

describe("model", () => {
  it("steps through the pipeline and stops at closed / rejected", () => {
    expect(nextStatus("pr")).toBe("approved");
    expect(nextStatus("approved")).toBe("po");
    expect(nextStatus("po")).toBe("received");
    expect(nextStatus("received")).toBe("closed");
    expect(nextStatus("closed")).toBeNull();
    expect(nextStatus("rejected")).toBeNull();
    expect(canReject("received")).toBe(false);
  });

  it("computes line and order totals", () => {
    expect(lineTotal({ qty: 3, unit: 19.99 })).toBe(59.97);
    expect(orderTotal([{ qty: 2, unit: 100 }, { qty: 1, unit: 0.5 }])).toBe(200.5);
    expect(orderTotal([])).toBe(0);
    expect(fmtUsd(1234.5)).toBe("$1,234.50");
  });

  it("generates the next PR and PO ids", () => {
    expect(nextPrId([])).toBe("PR-2026-0001");
    expect(nextPrId([{ prId: "PR-2026-0142" }, { prId: "PR-2026-0099" }])).toBe("PR-2026-0143");
    expect(nextPoId([{ poId: undefined }])).toBe("PO-2026-4401");
    expect(nextPoId([{ poId: "PO-2026-4410" }])).toBe("PO-2026-4411");
  });

  it("sample data is deterministic and spans every status", () => {
    const a = sampleOrders();
    expect(a).toHaveLength(40);
    expect(JSON.stringify(sampleOrders())).toBe(JSON.stringify(a));
    const sum = stageSummary(a);
    expect(sum.every((s) => s.count > 0)).toBe(true);
    expect(sum.reduce((n, s) => n + s.count, 0)).toBe(40);
  });

  it("advance issues a PO number and records history; reject only when open", () => {
    const list = sampleOrders();
    const pr = list.find((o) => o.status === "approved")!;
    const out = advance(list, pr.key, "2026-10-14T09:00:00");
    const po = out.find((o) => o.key === pr.key)!;
    expect(po.status).toBe("po");
    expect(po.poId).toMatch(/^PO-2026-\d+$/);
    expect(displayId(po)).toBe(po.poId);
    expect(po.history.at(-1)).toEqual({ status: "po", at: "2026-10-14T09:00:00" });
    const closed = list.find((o) => o.status === "closed")!;
    expect(reject(list, closed.key, "x").find((o) => o.key === closed.key)!.status).toBe("closed");
    expect(reject(list, pr.key, "x").find((o) => o.key === pr.key)!.status).toBe("rejected");
  });

  it("validates a new request and creates it at PR status", () => {
    const empty = { vendor: "", title: "", requester: "", needBy: "", project: "", lines: [] };
    expect(Object.keys(validateRequest(empty)).sort()).toEqual(["lines", "needBy", "requester", "title", "vendor"]);
    const ok = {
      vendor: " Fresnel Optics Co. ", title: "Lens order", requester: "Maya R.", needBy: "2026-11-01", project: "",
      lines: [{ part: "HV11-LENS-040", desc: "Lens", qty: 10, unit: 400 }],
    };
    expect(validateRequest(ok)).toEqual({});
    const created = createRequest(sampleOrders(), ok, "2026-10-14T09:00:00");
    expect(created.status).toBe("pr");
    expect(created.prId).toBe("PR-2026-0141");
    expect(created.vendor).toBe("Fresnel Optics Co.");
  });

  it("sorts by amount in both directions", () => {
    const list = sampleOrders();
    const asc = sortOrders(list, "amount", 1).map((o) => orderTotal(o.lines));
    expect(asc).toEqual([...asc].sort((x, y) => x - y));
    expect(sortOrders(list, "amount", -1)[0].key).toBe(sortOrders(list, "amount", 1).at(-1)!.key);
  });
});

describe("OrdersPage", () => {
  it("says purchasing stays local (Omegastar has no purchasing area)", async () => {
    await mount();
    expect(screen.getByRole("note").textContent).toBe("Purchasing isn't in Omegastar yet — local requests");
  });

  it("renders the sample rows and the pipeline strip", async () => {
    await mount();
    expect(bodyRows()).toHaveLength(40);
    expect(screen.getByText("Sample data — connect Zip / NetSuite")).toBeTruthy();
    const strip = screen.getByRole("group", { name: "Pipeline" });
    expect(within(strip).getAllByRole("button")).toHaveLength(6);
  });

  it("filters by status from the pipeline strip and the select", async () => {
    await mount();
    const strip = screen.getByRole("group", { name: "Pipeline" });
    const stage = strip.querySelector('[data-stage="received"]') as HTMLElement;
    const expected = Number(stage.querySelector(".po-stage-n")!.textContent);
    fireEvent.click(stage);
    expect(bodyRows()).toHaveLength(expected);
    for (const r of bodyRows()) expect(within(r).getByText("Received")).toBeTruthy();
    fireEvent.click(stage);
    expect(bodyRows()).toHaveLength(40);
    fireEvent.change(screen.getByLabelText("Status filter"), { target: { value: "rejected" } });
    expect(bodyRows()).toHaveLength(3);
  });

  it("shows an empty state when nothing matches the search", async () => {
    await mount();
    fireEvent.change(screen.getByLabelText("Search requests"), { target: { value: "zzzz-nothing" } });
    expect(screen.getByText("No requests match")).toBeTruthy();
  });

  it("opens the detail panel on row click and closes it with Escape", async () => {
    const p = await mount();
    fireEvent.click(bodyRows()[0]);
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    expect(within(panel).getByText("Line items")).toBeTruthy();
    expect(within(panel).getByText("Zip link — not connected")).toBeTruthy();
    expect(within(panel).getByTestId("po-total").textContent).toMatch(/^\$/);
    expect(p.setParams).toHaveBeenCalled();
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Request detail" })).toBeNull();
  });

  it("advances a request to the next status", async () => {
    await mount();
    fireEvent.change(screen.getByLabelText("Status filter"), { target: { value: "pr" } });
    const before = bodyRows().length;
    fireEvent.click(bodyRows()[0]);
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    fireEvent.click(within(panel).getByRole("button", { name: "Advance to Approved" }));
    expect(within(panel).getByRole("button", { name: "Advance to PO issued" })).toBeTruthy();
    expect(bodyRows()).toHaveLength(before - 1);
  });

  it("moves selection with the arrow keys when the list has focus", async () => {
    await mount();
    const list = screen.getByLabelText("Requests");
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(bodyRows()[0].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(bodyRows()[1].getAttribute("aria-selected")).toBe("true");
  });

  it("validates, then creates a new request from the form and selects it", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /New request/ }));
    const form = screen.getByRole("complementary", { name: "New request" });
    fireEvent.click(within(form).getByRole("button", { name: "Create request" }));
    expect(within(form).getByText("Vendor is required")).toBeTruthy();
    expect(bodyRows()).toHaveLength(40);

    fireEvent.change(within(form).getByLabelText("Vendor"), { target: { value: "Fresnel Optics Co." } });
    fireEvent.change(within(form).getByLabelText("Title"), { target: { value: "Spare lens panels" } });
    fireEvent.change(within(form).getByLabelText("Requester"), { target: { value: "Maya R." } });
    fireEvent.change(within(form).getByLabelText("Need-by date"), { target: { value: "2026-11-02" } });
    fireEvent.change(within(form).getByLabelText("Part no. 1"), { target: { value: "HV11-LENS-040" } });
    fireEvent.change(within(form).getByLabelText("Qty 1"), { target: { value: "5" } });
    fireEvent.change(within(form).getByLabelText("Unit price 1"), { target: { value: "400" } });
    expect(within(form).getByTestId("po-form-total").textContent).toBe("$2,000.00");
    fireEvent.click(within(form).getByRole("button", { name: "Create request" }));

    expect(bodyRows()).toHaveLength(41);
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    expect(within(panel).getAllByText("PR-2026-0141").length).toBeGreaterThan(0);
    expect(within(panel).getByText("Spare lens panels")).toBeTruthy();
  });
});

describe("OrdersPage line items: InvenTree (warehouse)", () => {
  afterEach(() => {
    mirror.dispose();
    setDataBackend(null);
    resetWarehouses();
  });

  it("each part line shows InvenTree's on hand, supplier and a link; read-only and lazy", async () => {
    mirror.dispose();
    resetWarehouses();
    const fake = fakeData({ status: signedInStatus() });
    fake.onQuery = (path, q) =>
      path === "/integrations/inventree/parts" ? { items: [{ id: 3, ipn: String(q?.q ?? ""), units: "ea", in_stock: 12, url: "https://inventree.test/part/3/", suppliers: [{ supplier: "Acme", sku: "A-1", mpn: "M-1" }] }] } : null;
    setDataBackend(fake);
    await mount();
    expect(fake.calls).toEqual([]);
    fireEvent.click(bodyRows()[0]);
    const panel = screen.getByRole("complementary", { name: "Request detail" });
    const lines = await within(panel).findAllByLabelText(/^InvenTree \(warehouse\) for /);
    expect(lines.length).toBeGreaterThan(0);
    await waitFor(() => expect(lines[0].textContent).toContain("12"));
    expect(within(lines[0]).getByRole("link", { name: /Open in InvenTree/ }).getAttribute("href")).toBe("https://inventree.test/part/3/");
    expect(fake.calls.every((c) => c.method === "GET")).toBe(true);
  });
});
