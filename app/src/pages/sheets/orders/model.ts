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

export const SOURCE_LABEL: Record<PurchaseOrder["source"], string> = { omegastar: "Omega Star", ramp: "Ramp", inventree: "InvenTree" };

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
  /** The catalog part, when the line names one. */
  partId: Id | null;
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
  const byNumber = new Map(r.parts.map((p) => [p.part_number.trim().toLowerCase(), p]));
  const linesOf = new Map<Id, Line[]>();
  for (const l of r.lines) {
    const list = linesOf.get(l.purchase_order_id) ?? [];
    const p = (l.part_id ? parts.get(l.part_id) : undefined) ?? (l.sku.trim() ? byNumber.get(l.sku.trim().toLowerCase()) : undefined);
    list.push({ id: l.id, lineNo: l.line_no, part: p?.part_number || l.sku, partId: p?.id ?? null, desc: l.description, qty: l.qty, unit: l.unit_price, received: l.received_qty });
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

/** A line nobody filled in (no part, description, quantity or price): ignored, never an error. */
const blank = (l: NewRequest["lines"][number]) => !l.part.trim() && !l.desc.trim() && !l.qty && l.unit === null;

/** What's wrong with one filled-in line, naming it ("Line 2: add a part or a description."), or null. */
function lineProblem(l: NewRequest["lines"][number], n: number): string | null {
  if (!(l.part.trim() || l.desc.trim())) return `Line ${n}: add a part or a description.`;
  if (!(l.qty > 0)) return `Line ${n}: add a quantity above 0.`;
  if (l.unit !== null && !(l.unit >= 0)) return `Line ${n}: the unit price can't be negative.`;
  return null;
}

export function validateRequest(req: NewRequest): FormErrors {
  const e: FormErrors = {};
  if (!req.vendor.trim()) e.vendor = "Vendor is required";
  if (!req.title.trim()) e.title = "Title is required";
  if (req.needBy && !/^\d{4}-\d{2}-\d{2}$/.test(req.needBy)) e.needBy = "Need-by date must be yyyy-mm-dd";
  const filled = req.lines.map((l, i) => ({ l, n: i + 1 })).filter((x) => !blank(x.l));
  if (filled.length === 0) e.lines = "Add at least one line item";
  else {
    const problem = filled.map((x) => lineProblem(x.l, x.n)).find(Boolean);
    if (problem) e.lines = problem;
  }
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

// ---------- how the page shows an order ----------

/** What the list and panel call an order: its PO number, else a typed placeholder (never an id tail). */
export function poLabel(o: Pick<Order, "number" | "source" | "rampPoId">): { text: string; placeholder: boolean } {
  if (o.number) return { text: o.number, placeholder: false };
  if (o.rampPoId) return { text: o.rampPoId, placeholder: false };
  return { text: o.source === "omegastar" ? "Draft request" : "No PO number", placeholder: true };
}

/** Its title, else what its first line is, else a typed placeholder. `derived`: not the order's own title. */
export function poTitle(o: Pick<Order, "title" | "source" | "lines">): { text: string; derived: boolean } {
  if (o.title.trim()) return { text: o.title.trim(), derived: false };
  const first = o.lines.find((l) => l.desc.trim() || l.part.trim());
  if (first) {
    const more = o.lines.length - 1;
    return { text: `${first.desc.trim() || first.part.trim()}${more > 0 ? ` +${more} more` : ""}`, derived: true };
  }
  return { text: o.source === "omegastar" ? "Untitled request" : `Untitled ${SOURCE_LABEL[o.source]} order`, derived: true };
}

/** The button for a move: verbs, not "Advance to …". Destructive ones end in "…" (they ask first). */
export const MOVE_LABEL: Record<Status, string> = {
  requested: "Request",
  approved: "Approve",
  ordered: "Mark ordered",
  received: "Mark received",
  closed: "Close",
  rejected: "Reject…",
  cancelled: "Cancel order…",
};
/** "Couldn't <verb>: …" */
export const MOVE_VERB: Record<Status, string> = {
  requested: "request it",
  approved: "approve",
  ordered: "mark it ordered",
  received: "mark it received",
  closed: "close it",
  rejected: "reject it",
  cancelled: "cancel it",
};

export interface Receipt {
  /** Lines with a quantity. */
  lines: number;
  /** Lines received in full. */
  done: number;
  ordered: number;
  received: number;
  open: number;
  /** Any line says how much has arrived. */
  known: boolean;
}

/** How much of the order has arrived, from the lines' received quantities; null when no line has a quantity. */
export function receipt(lines: readonly Line[]): Receipt | null {
  const counted = lines.filter((l) => l.qty !== null && l.qty > 0);
  if (!counted.length) return null;
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const ordered = r(counted.reduce((n, l) => n + (l.qty ?? 0), 0));
  const received = r(counted.reduce((n, l) => n + Math.min(l.received ?? 0, l.qty ?? 0), 0));
  return {
    lines: counted.length,
    done: counted.filter((l) => (l.received ?? 0) >= (l.qty ?? 0)).length,
    ordered,
    received,
    open: r(Math.max(0, ordered - received)),
    known: counted.some((l) => l.received !== null),
  };
}

export interface TimelineStep {
  status: Status;
  state: "done" | "now" | "todo";
  /** When it happened (history, else what the order itself stamps). */
  at: string | null;
  /** Said instead of a time when there is none ("Imported as Ordered"). */
  how?: string;
}

export interface HistoryLike {
  at: string;
  status: Status | null;
}

/**
 * The status steps, derived from the order's status (so an imported order never reads as if nothing
 * happened): every stage up to the current one is done, the current one is "now". An ended order
 * shows the stages it reached, then how it ended.
 */
export function timeline(o: Pick<Order, "status" | "source" | "createdAt" | "orderedAt">, history: readonly HistoryLike[] = []): TimelineStep[] {
  const last = (s: Status) => history.filter((h) => h.status === s).at(-1)?.at ?? null;
  const own = (s: Status) => last(s) ?? (s === "ordered" ? o.orderedAt : s === "requested" && o.source === "omegastar" ? o.createdAt : null);
  const ended = ENDED.includes(o.status);
  const reached = ended ? reachedBefore(o, history) : STAGES.indexOf(o.status);
  const imported = o.source !== "omegastar";
  const stages = STAGES.slice(0, ended ? reached + 1 : STAGES.length).map((s, i): TimelineStep => {
    const state = ended || i < reached ? "done" : i === reached ? "now" : "todo";
    const at = state === "todo" ? null : own(s);
    const how = state === "now" && !at && imported ? `Imported as ${STATUS_LABEL[s]}` : undefined;
    return { status: s, state, at: at ?? (how ? o.createdAt : null), how };
  });
  if (!ended) return stages;
  return [...stages, { status: o.status, state: "now", at: last(o.status) }];
}

/** The last pipeline stage an ended order reached: from its history, else what it stamps. */
function reachedBefore(o: Pick<Order, "orderedAt">, history: readonly HistoryLike[]): number {
  const seen = history.map((h) => (h.status ? STAGES.indexOf(h.status) : -1)).filter((i) => i >= 0);
  if (seen.length) return Math.max(...seen);
  return o.orderedAt ? STAGES.indexOf("ordered") : 0;
}

/** Count and total per stage for the pipeline bar; `total` null when no order in it has one. */
export function pipeline(orders: readonly Order[]): { status: Status; count: number; total: number | null }[] {
  return ALL_STATUSES.map((status) => {
    const xs = orders.filter((o) => o.status === status);
    const priced = xs.filter((o) => o.currency === "USD" && o.total !== null);
    return { status, count: xs.length, total: priced.length ? priced.reduce((n, o) => n + (o.total ?? 0), 0) : null };
  });
}

const compact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
/** "$612", "$18.5K", "$1.2M": for the pipeline bar. */
export const fmtMoneyCompact = (n: number) => (Math.abs(n) < 10_000 ? fmtMoneyShort(n) : compact.format(n));

/** Status filter values: one status, every ended one, or all. */
export type StatusFilter = Status | "ended" | "all";
export const passesFilter = (o: Pick<Order, "status">, f: StatusFilter) => f === "all" || (f === "ended" ? ENDED.includes(o.status) : o.status === f);
export function parseFilter(v: string | undefined): StatusFilter {
  return v === "ended" || ALL_STATUSES.includes(v as Status) ? (v as StatusFilter) : "all";
}
const SORT_KEYS: SortKey[] = ["id", "title", "vendor", "amount", "requester", "needBy", "status"];
export function parseSort(key: string | undefined, dir: string | undefined): { key: SortKey; dir: 1 | -1 } {
  const k = SORT_KEYS.includes(key as SortKey) ? (key as SortKey) : "id";
  return { key: k, dir: dir === "asc" ? 1 : dir === "desc" ? -1 : k === "amount" || k === "id" ? -1 : 1 };
}
