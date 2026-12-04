// Test fixtures for My Zip: one summary, two requests, two approvals (direct and through a queue), one PO
// and a request's full detail, as /api/v1/zip/me answers them. The tests and the offline demo workspace (demo/demoBackend.ts) use them.

export const summary = (patch: Record<string, unknown> = {}) => ({
  enabled: true,
  status: "ok",
  message: null,
  zip_user: { email: "ada@exowatt.com", name: "Ada Lovelace" },
  synced_at: "2026-11-17T17:00:00Z",
  syncing: false,
  counts: { requests: 2, open_requests: 1, approvals_waiting: 2, purchase_orders: 1, receipts: 1 },
  zip_web_url: "https://exowatt.zip.com/requests",
  ...patch,
});

const rec = (id: string, kind: string, extra: Record<string, unknown>) => ({
  id,
  kind,
  zip_id: `z-${id}`,
  number: null,
  title: "",
  status: "1",
  status_label: "",
  state: "open",
  vendor: null,
  amount: null,
  currency: "USD",
  zip_url: `https://exowatt.zip.com/request/z-${id}/overview`,
  zip_created_at: "2026-11-01T10:00:00Z",
  zip_updated_at: "2026-11-02T10:00:00Z",
  synced_at: "2026-11-17T17:00:00Z",
  os_match: null,
  ...extra,
});

export const po1 = () =>
  rec("po-1", "purchase_order", {
    zip_id: "zp-555",
    number: "PO-555",
    po_number: "PO-555",
    title: "Lens order",
    status: "OPEN",
    status_label: "Partly received",
    state: "partially_received",
    vendor: "Optics Co",
    amount: "1250.00",
    zip_url: "https://exowatt.zip.com/purchase-order-detail/zp-555",
    request_number: "REQ-101",
    request_zip_id: "z-r-1",
    billed_amount: "500.00",
    received_pct: 60,
    line_items: [{ line_number: 1, description: "Lens 50mm", quantity: "2", rate: "625", total: "1250", currency: "USD", received_amount: "1" }],
    receipts: [{ zip_id: "ir-1", receipt_number: "IR-1", status: "SUBMITTED", received_date: "2026-11-10" }],
    invoices: [{ zip_id: "inv-1", invoice_number: "INV-9", status: "PENDING_APPROVAL", status_label: "Pending approval", state: "pending", due_date: "2026-12-01" }],
    os_match: { entity_type: "purchase_order", entity_id: "po-3", number: "PO-000003-K" },
  });

export const req1 = () =>
  rec("r-1", "request", {
    number: "REQ-101",
    title: "Lens order",
    status: "1",
    status_label: "Awaiting approval",
    state: "pending",
    vendor: "Optics Co",
    amount: "1250.00",
    request_type: "Purchase",
    requester: { name: "Ada Lovelace", email: "ada@exowatt.com" },
    creator: { name: "Ada Lovelace", email: "ada@exowatt.com" },
    relation: ["requester", "creator"],
    department: "Optics",
    purchase_order: { zip_id: "zp-555", po_number: "PO-555" },
    line_items: [],
  });

export const req2 = () =>
  rec("r-2", "request", {
    number: "REQ-102",
    title: "Bolts for Bo",
    status: "3",
    status_label: "Approved",
    state: "approved",
    vendor: "Fastenal",
    amount: "90.5",
    requester: { name: "Bo Smith", email: "bo@exowatt.com" },
    creator: { name: "Ada Lovelace", email: "ada@exowatt.com" },
    relation: ["creator"],
    line_items: [],
  });

export const ap = (id: string, via: "direct" | "queue") =>
  rec(id, "approval", {
    title: via === "queue" ? "Finance review" : "Manager",
    status: "1",
    status_label: "Ready to start",
    state: "waiting",
    vendor: "Dell",
    amount: "2400",
    request: { zip_id: `zr-${id}`, number: via === "queue" ? "REQ-301" : "REQ-201", name: via === "queue" ? "Monitors" : "Laptop", requester: "Cy Young", request_type: "Purchase" },
    via,
    queue_name: via === "queue" ? "Finance" : null,
    due_date: "2026-11-20",
    started_at: "2026-11-15T09:00:00Z",
  });

export const req1Detail = () => ({
  ...req1(),
  line_items: [{ line_number: 1, description: "Lens 50mm", quantity: "2", rate: "625", total: "1250", currency: "USD" }],
  approvals: [
    { name: "Manager", status_label: "Approved", state: "approved", assignee: { name: "Bo Smith", email: null }, queue: null, started_at: "2026-11-01T10:00:00Z", completed_at: "2026-11-02T10:00:00Z" },
    { name: "Finance", status_label: "Ready to start", state: "pending", assignee: null, queue: "Finance", started_at: "2026-11-02T10:00:00Z", completed_at: null },
  ],
  comments: [{ author: "Bo Smith", text: "Looks fine to me", created_at: "2026-11-02T09:00:00Z" }],
  purchase_orders: [po1()],
});

/** Every answer My Zip reads, by path. */
export const zipAnswers = (): Record<string, unknown> => ({
  "/zip/me": summary(),
  "/zip/me/requests": { items: [req1(), req2()], next_cursor: null },
  "/zip/me/approvals": { items: [ap("a-1", "direct"), ap("a-2", "queue")], next_cursor: null },
  "/zip/me/purchase-orders": { items: [po1()], next_cursor: null },
  "/zip/me/requests/r-1": req1Detail(),
  "/zip/me/purchase-orders/po-1": po1(),
  "/zip/me/matches": [],
});
