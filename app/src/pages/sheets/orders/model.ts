// Pure model for the Purchase orders page: Omegastar's purchase orders, vendors and lines as the
// page shows them, the status flow the server enforces, totals, filters and formatting.

import type { Id, Part, Person, PurchaseOrder, PurchaseOrderLine, PurchaseOrderStatus, Vendor } from "../../../omega/data";

export type Status = PurchaseOrderStatus;

/** The pipeline, in order. "rejected" and "cancelled" sit outside it. */
export const STAGES: Status[] = ["requested", "approved", "ordered", "received", "closed"];
export const ENDED: Status[] = ["rejected", "cancelled"];
export const ALL_STATUSES: Status[] = [...STAGES, ...ENDED];

export const STATUS_LABEL: Record<Status, string> = {
  requested: "Requested",
  approved: "Approved",
  ordered: "Ordered",
  received: "Received",
  closed: "Closed",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

export const SOURCE_LABEL: Record<PurchaseOrder["source"], string> = { omegastar: "Omegastar", ramp: "Ramp", inventree: "InvenTree" };

/** The moves POST /purchase-orders/{id}/status accepts (server: procurement STEPS). */
const STEPS: [Status, Status][] = [
  ["requested", "approved"],
  ["requested", "rejected"],
  ["requested", "cancelled"],
  ["approved", "ordered"],
  ["approved", "rejected"],
  ["approved", "cancelled"],
  ["ordered", "received"],
  ["ordered", "closed"],
  ["ordered", "cancelled"],
  ["received", "closed"],
];

export function allowedNext(s: Status): Status[] {
  return STEPS.filter(([from]) => from === s).map(([, to]) => to);
}

/** The next stage in the pipeline, or null for closed / rejected / cancelled. */
export function nextStatus(s: Status): Status | null {
  const i = STAGES.indexOf(s);
  return i < 0 || i === STAGES.length - 1 ? null : STAGES[i + 1];
}

/** How an open order leaves the pipeline: rejected before it is ordered, cancelled after. */
export function endStatus(s: Status): Status | null {
  if (s === "requested" || s === "approved") return "rejected";
  return s === "ordered" ? "cancelled" : null;
}

export interface Line {
  id: Id;
  lineNo: number;
  /** The catalog part number, else the line's sku ("" when it has neither). */
  part: string;
  desc: string;
  qty: number | null;
  unit: number | null;
  received: number | null;
}

export interface Order {
  id: Id;
  /** PO number, or "" when the source has none. */
  number: string;
  title: string;
  vendor: string;
  requester: string;
  project: string;
  category: string;
  status: Status;
  currency: string;
  total: number | null;
  /** yyyy-mm-dd or "" */
  needBy: string;
  orderedAt: string | null;
  createdAt: string;
  source: PurchaseOrder["source"];
  externalUrl: string | null;
  netsuitePo: string | null;
  rampPoId: string | null;
  notes: string;
  lines: Line[];
  /** Created in Omegastar; imported orders change at their source. */
  editable: boolean;
}

export interface Rows {
  orders: readonly PurchaseOrder[];
  vendors: readonly Vendor[];
  lines: readonly PurchaseOrderLine[];
  people: readonly Person[];
  parts: readonly Part[];
}

function byId<T extends { id: Id }>(rows: readonly T[]): Map<Id, T> {
  return new Map(rows.map((r) => [r.id, r]));
}

/** The mirror's rows joined into what the page lists, newest first. */
export function toOrders(r: Rows): Order[] {
  const vendors = byId(r.vendors);
  const people = byId(r.people);
  const parts = byId(r.parts);
  const linesOf = new Map<Id, Line[]>();
  for (const l of r.lines) {
    const list = linesOf.get(l.purchase_order_id) ?? [];
    list.push({ id: l.id, lineNo: l.line_no, part: (l.part_id && parts.get(l.part_id)?.part_number) || l.sku, desc: l.description, qty: l.qty, unit: l.unit_price, received: l.received_qty });
    linesOf.set(l.purchase_order_id, list);
  }
  const out = r.orders.map((o): Order => {
    const who = o.requester_person_id ? people.get(o.requester_person_id) : undefined;
    return {
      id: o.id,
      number: o.po_number ?? "",
      title: o.title,
      vendor: (o.vendor_id && vendors.get(o.vendor_id)?.name) || "",
      requester: who?.name || who?.email || o.requester_name || "",
      project: o.project,
      category: o.category,
      status: o.status,
      currency: o.currency || "USD",
      total: o.total,
      needBy: o.due_date ?? "",
      orderedAt: o.ordered_at,
      createdAt: o.created_at,
      source: o.source,
      externalUrl: o.external_url,
      netsuitePo: o.netsuite_po_ref,
      rampPoId: o.ramp_po_id,
      notes: o.notes,
      lines: (linesOf.get(o.id) ?? []).sort((a, b) => a.lineNo - b.lineNo),
      editable: o.source === "omegastar",
    };
  });
  return out.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/** Id shown in lists: the PO number, else the source's id, else a short Omegastar id. */
export function displayId(o: Pick<Order, "number" | "rampPoId" | "id">): string {
  return o.number || o.rampPoId || o.id.slice(-8);
}

/** null when either side is unknown. */
export function lineTotal(l: Pick<Line, "qty" | "unit">): number | null {
  return l.qty === null || l.unit === null ? null : Math.round(l.qty * l.unit * 100) / 100;
}

/** The sum of the lines when every one is priced, else null. */
export function linesTotal(lines: Pick<Line, "qty" | "unit">[]): number | null {
  let sum = 0;
  for (const l of lines) {
    const t = lineTotal(l);
    if (t === null) return null;
    sum += t;
  }
  return Math.round(sum * 100) / 100;
}

export interface NewRequest {
  vendor: string;
  title: string;
  /** "" = the signed-in person */
  requester: string;
  needBy: string;
  project: string;
  lines: { part: string; desc: string; qty: number; unit: number | null }[];
  notes?: string;
}

export type FormErrors = Partial<Record<"vendor" | "title" | "needBy" | "lines", string>>;

export function validateRequest(req: NewRequest): FormErrors {
  const e: FormErrors = {};
  if (!req.vendor.trim()) e.vendor = "Vendor is required";
  if (!req.title.trim()) e.title = "Title is required";
  if (req.needBy && !/^\d{4}-\d{2}-\d{2}$/.test(req.needBy)) e.needBy = "Need-by date must be yyyy-mm-dd";
  const real = req.lines.filter((l) => l.part.trim() || l.desc.trim() || l.qty || l.unit);
  if (real.length === 0) e.lines = "Add at least one line item";
  else if (real.some((l) => !(l.part.trim() || l.desc.trim()) || !(l.qty > 0) || (l.unit !== null && !(l.unit >= 0))))
    e.lines = "Each line needs a part or description and a quantity above 0";
  return e;
}

/** The POST /purchase-orders body; ids are minted by the caller so a retry never makes two. */
export function newOrderBody(req: NewRequest, ids: { order: Id; line: () => Id }, people: readonly Person[]) {
  const who = req.requester.trim();
  const person = who ? people.find((p) => p.email.toLowerCase() === who.toLowerCase() || p.name.toLowerCase() === who.toLowerCase()) : undefined;
  return {
    id: ids.order,
    title: req.title.trim(),
    vendor_name: req.vendor.trim(),
    ...(person ? { requester_person_id: person.id } : who ? { requester_name: who } : {}),
    project: req.project.trim(),
    ...(req.needBy ? { due_date: req.needBy } : {}),
    notes: req.notes?.trim() ?? "",
    lines: req.lines
      .filter((l) => l.part.trim() || l.desc.trim())
      .map((l) => ({ id: ids.line(), sku: l.part.trim(), description: l.desc.trim(), qty: l.qty, ...(l.unit === null ? {} : { unit_price: l.unit }) })),
  };
}

const money = new Map<string, Intl.NumberFormat>();
function fmt(currency: string, digits: number): Intl.NumberFormat {
  const key = `${currency}/${digits}`;
  let f = money.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: digits, minimumFractionDigits: digits });
    } catch {
      f = new Intl.NumberFormat("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
    }
    money.set(key, f);
  }
  return f;
}
/** "—" for an unknown amount. */
export const fmtMoney = (n: number | null, currency = "USD") => (n === null ? "—" : fmt(currency, 2).format(n));
export const fmtMoneyShort = (n: number, currency = "USD") => fmt(currency, 0).format(n);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-10-03" or an ISO timestamp -> "Oct 3, 2026". Timezone-independent; "" -> "—". */
export function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${MONTHS[parseInt(m[2], 10) - 1]} ${parseInt(m[3], 10)}, ${m[1]}`;
}
/** A timestamp in local time: "Oct 3, 2026 14:05". */
export function fmtStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fmtDate(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export type SortKey = "id" | "title" | "vendor" | "amount" | "requester" | "needBy" | "status";

export function sortOrders(list: Order[], key: SortKey, dir: 1 | -1): Order[] {
  const val = (o: Order): string | number => {
    switch (key) {
      case "id": return o.id;
      case "title": return o.title.toLowerCase();
      case "vendor": return o.vendor.toLowerCase();
      case "amount": return o.total ?? -1;
      case "requester": return o.requester.toLowerCase();
      case "needBy": return o.needBy;
      case "status": return ALL_STATUSES.indexOf(o.status);
    }
  };
  return [...list].sort((a, b) => {
    const x = val(a), y = val(b);
    const c = x < y ? -1 : x > y ? 1 : 0;
    return c ? c * dir : a.id < b.id ? 1 : -1;
  });
}

export function matchesQuery(o: Order, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const hay = [o.number, o.rampPoId ?? "", o.netsuitePo ?? "", o.title, o.vendor, o.requester, o.project, o.category, ...o.lines.flatMap((l) => [l.part, l.desc])]
    .join(" ")
    .toLowerCase();
  return s.split(/\s+/).every((t) => hay.includes(t));
}

/** Count and known total per status; orders in another currency or without a total are counted, not summed. */
export function stageSummary(orders: Order[]): { status: Status; count: number; total: number }[] {
  return ALL_STATUSES.map((status) => {
    const xs = orders.filter((o) => o.status === status);
    return { status, count: xs.length, total: xs.reduce((n, o) => n + (o.currency === "USD" && o.total !== null ? o.total : 0), 0) };
  });
}
