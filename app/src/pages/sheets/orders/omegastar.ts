// Purchase-order writes to Omegastar, shared by the page and its tools: create a request with its
// lines, move it along its status flow. Each write is optimistic in the mirror, carries an
// Idempotency-Key (and X-Agent for tools), and puts the server's row in place when it answers.

import { data, mirror, toOsError, uuidv7, type Id, type LocalChange, type Person, type PurchaseOrder, type PurchaseOrderLine } from "../../../omega/data";
import { newOrderBody, type NewRequest, type Status } from "./model";

export interface WriteAs {
  /** X-Agent: the agent driving the write (page tools), none for the person at the page. */
  agent?: string;
}

/** Whether the signed-in server mirrors purchase orders (an older server has no procurement area). */
export function procurementMirrored(): boolean {
  return mirror.counts().purchase_orders !== undefined || mirror.status.counts?.purchase_orders !== undefined;
}

async function send<T>(method: "POST", path: string, body: unknown, local: LocalChange[], as: WriteAs): Promise<T> {
  const handle = mirror.local(local);
  try {
    const out = await data.write<T>(method, path, body, { idempotencyKey: uuidv7(), agent: as.agent });
    handle.done();
    return out;
  } catch (e) {
    handle.undo();
    throw toOsError(e);
  }
}

function provisional(body: ReturnType<typeof newOrderBody>, vendorId: Id | null, me: Id | null, now: string): PurchaseOrder {
  return {
    id: body.id,
    po_number: null,
    title: body.title,
    vendor_id: vendorId,
    status: "requested",
    requester_person_id: "requester_person_id" in body ? (body.requester_person_id ?? null) : "requester_name" in body ? null : me,
    requester_name: "requester_name" in body ? (body.requester_name ?? null) : null,
    project: body.project,
    category: "",
    currency: "USD",
    total: null,
    due_date: body.due_date ?? null,
    ordered_at: null,
    source: "omegastar",
    ramp_po_id: null,
    inventree_po_id: null,
    netsuite_po_ref: null,
    external_url: null,
    notes: body.notes,
    attrs: {},
    person_id: me,
    agent_id: null,
    created_at: now,
    updated_at: now,
  };
}

function provisionalLines(body: ReturnType<typeof newOrderBody>, now: string): PurchaseOrderLine[] {
  return body.lines.map((l, i) => ({
    id: l.id,
    purchase_order_id: body.id,
    line_no: i + 1,
    part_id: null,
    sku: l.sku,
    description: l.description,
    qty: l.qty,
    unit_price: "unit_price" in l ? (l.unit_price ?? null) : null,
    received_qty: 0,
    ramp_line_id: null,
    inventree_line_id: null,
    inventree_part_id: null,
    person_id: null,
    agent_id: null,
    created_at: now,
    updated_at: now,
  }));
}

/** POST /purchase-orders: the request, its vendor (by name) and lines; returns the server's order. */
export async function createOrder(req: NewRequest, people: readonly Person[], as: WriteAs = {}): Promise<PurchaseOrder> {
  const body = newOrderBody(req, { order: uuidv7(), line: uuidv7 }, people);
  const now = new Date().toISOString();
  const vendor = (mirror.rows("vendors") as readonly { id: Id; name: string }[]).find((v) => v.name.toLowerCase() === body.vendor_name.toLowerCase());
  const me = mirror.status.account?.personId ?? null;
  const local: LocalChange[] = [
    { type: "purchase_orders", row: provisional(body, vendor?.id ?? null, me, now) },
    ...provisionalLines(body, now).map((row): LocalChange => ({ type: "purchase_order_lines", row })),
  ];
  const row = await send<PurchaseOrder>("POST", "/purchase-orders", body, local, as);
  if (row && typeof row === "object" && row.id) mirror.local([{ type: "purchase_orders", row }]).done();
  return row;
}

/** POST /purchase-orders/{id}/status; the server checks the move and stamps when it was ordered. */
export async function setOrderStatus(order: PurchaseOrder, status: Status, note: string | undefined, as: WriteAs = {}): Promise<PurchaseOrder> {
  const now = new Date().toISOString();
  const optimistic = { ...order, status, updated_at: now, ordered_at: status === "ordered" ? (order.ordered_at ?? now) : order.ordered_at };
  const body = note ? { status, note } : { status };
  const row = await send<PurchaseOrder>("POST", `/purchase-orders/${order.id}/status`, body, [{ type: "purchase_orders", row: optimistic }], as);
  if (row && typeof row === "object" && row.id) mirror.local([{ type: "purchase_orders", row }]).done();
  return row ?? optimistic;
}
