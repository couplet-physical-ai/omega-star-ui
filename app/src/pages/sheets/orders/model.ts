// Pure model for the Purchase orders page: types, status flow, totals, id generation, formatting.

export type Status = "pr" | "approved" | "po" | "received" | "closed" | "rejected";

/** The pipeline, in order. "rejected" sits outside it. */
export const STAGES: Status[] = ["pr", "approved", "po", "received", "closed"];
export const ALL_STATUSES: Status[] = [...STAGES, "rejected"];

export const STATUS_LABEL: Record<Status, string> = {
  pr: "PR",
  approved: "Approved",
  po: "PO issued",
  received: "Received",
  closed: "Closed",
  rejected: "Rejected",
};

export interface Line {
  part: string;
  desc: string;
  qty: number;
  unit: number;
}

export interface HistoryEntry {
  status: Status;
  /** ISO timestamp */
  at: string;
}

export interface Order {
  /** Stable internal key (the PR id). */
  key: string;
  prId: string;
  /** Set once the request becomes a PO. */
  poId?: string;
  title: string;
  vendor: string;
  requester: string;
  project: string;
  /** yyyy-mm-dd */
  needBy: string;
  status: Status;
  lines: Line[];
  history: HistoryEntry[];
  netsuitePo?: string;
  notes: string;
}

export const YEAR = 2026;

export function lineTotal(l: Pick<Line, "qty" | "unit">): number {
  const q = Number.isFinite(l.qty) ? l.qty : 0;
  const u = Number.isFinite(l.unit) ? l.unit : 0;
  return Math.round(q * u * 100) / 100;
}

export function orderTotal(lines: Pick<Line, "qty" | "unit">[]): number {
  return Math.round(lines.reduce((s, l) => s + lineTotal(l), 0) * 100) / 100;
}

/** Id shown in lists: the PO number once issued, else the PR number. */
export function displayId(o: Pick<Order, "prId" | "poId" | "status">): string {
  return o.poId && o.status !== "pr" && o.status !== "approved" ? o.poId : o.prId;
}

/** The next stage in the pipeline, or null for closed / rejected. */
export function nextStatus(s: Status): Status | null {
  const i = STAGES.indexOf(s);
  return i < 0 || i === STAGES.length - 1 ? null : STAGES[i + 1];
}

/** Only requests that are still open to a decision can be rejected / cancelled. */
export function canReject(s: Status): boolean {
  return s === "pr" || s === "approved" || s === "po";
}

export function rejectLabel(s: Status): string {
  return s === "po" ? "Cancel" : "Reject";
}

function numPart(id: string): number {
  const m = /-(\d+)$/.exec(id);
  return m ? parseInt(m[1], 10) : 0;
}

function fmtId(prefix: "PR" | "PO", n: number): string {
  return `${prefix}-${YEAR}-${String(n).padStart(4, "0")}`;
}

export function nextPrId(orders: Pick<Order, "prId">[]): string {
  return fmtId("PR", orders.reduce((m, o) => Math.max(m, numPart(o.prId)), 0) + 1);
}

export function nextPoId(orders: Pick<Order, "poId">[]): string {
  return fmtId("PO", orders.reduce((m, o) => Math.max(m, o.poId ? numPart(o.poId) : 0), 4400) + 1);
}

/** Move an order one stage forward (issuing a PO number when it reaches "PO issued"). Local only. */
export function advance(orders: Order[], key: string, now: string): Order[] {
  return orders.map((o) => {
    if (o.key !== key) return o;
    const next = nextStatus(o.status);
    if (!next) return o;
    return {
      ...o,
      status: next,
      poId: next === "po" ? (o.poId ?? nextPoId(orders)) : o.poId,
      history: [...o.history, { status: next, at: now }],
    };
  });
}

export function reject(orders: Order[], key: string, now: string): Order[] {
  return orders.map((o) =>
    o.key === key && canReject(o.status)
      ? { ...o, status: "rejected" as const, history: [...o.history, { status: "rejected" as const, at: now }] }
      : o,
  );
}

export interface NewRequest {
  vendor: string;
  title: string;
  requester: string;
  needBy: string;
  project: string;
  lines: Line[];
  notes?: string;
}

export function createRequest(orders: Order[], req: NewRequest, now: string): Order {
  const prId = nextPrId(orders);
  return {
    key: prId,
    prId,
    title: req.title.trim(),
    vendor: req.vendor.trim(),
    requester: req.requester.trim(),
    project: req.project.trim(),
    needBy: req.needBy,
    status: "pr",
    lines: req.lines.map((l) => ({ ...l, part: l.part.trim(), desc: l.desc.trim() })),
    history: [{ status: "pr", at: now }],
    notes: req.notes?.trim() ?? "",
  };
}

export type FormErrors = Partial<Record<"vendor" | "title" | "requester" | "needBy" | "lines", string>>;

export function validateRequest(req: NewRequest): FormErrors {
  const e: FormErrors = {};
  if (!req.vendor.trim()) e.vendor = "Vendor is required";
  if (!req.title.trim()) e.title = "Title is required";
  if (!req.requester.trim()) e.requester = "Requester is required";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.needBy)) e.needBy = "Need-by date is required";
  const real = req.lines.filter((l) => l.part.trim() || l.desc.trim() || l.qty || l.unit);
  if (real.length === 0) e.lines = "Add at least one line item";
  else if (real.some((l) => !(l.part.trim() || l.desc.trim()) || !(l.qty > 0) || !(l.unit >= 0)))
    e.lines = "Each line needs a part or description and a quantity above 0";
  return e;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const fmtUsd = (n: number) => usd.format(n);
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const fmtUsdShort = (n: number) => usd0.format(n);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-10-03" or an ISO timestamp -> "Oct 3, 2026". Timezone-independent. */
export function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${MONTHS[parseInt(m[2], 10) - 1]} ${parseInt(m[3], 10)}, ${m[1]}`;
}
export function fmtStamp(iso: string): string {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  return m ? `${fmtDate(iso)} ${m[1]}:${m[2]}` : fmtDate(iso);
}

export type SortKey = "id" | "title" | "vendor" | "amount" | "requester" | "needBy" | "status";

export function sortOrders(list: Order[], key: SortKey, dir: 1 | -1): Order[] {
  const val = (o: Order): string | number => {
    switch (key) {
      case "id": return numPart(o.prId);
      case "title": return o.title.toLowerCase();
      case "vendor": return o.vendor.toLowerCase();
      case "amount": return orderTotal(o.lines);
      case "requester": return o.requester.toLowerCase();
      case "needBy": return o.needBy;
      case "status": return ALL_STATUSES.indexOf(o.status);
    }
  };
  return [...list].sort((a, b) => {
    const x = val(a), y = val(b);
    const c = x < y ? -1 : x > y ? 1 : 0;
    return (c || numPart(a.prId) - numPart(b.prId)) * (c ? dir : 1);
  });
}

export function matchesQuery(o: Order, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const hay = [o.prId, o.poId ?? "", o.title, o.vendor, o.requester, o.project, ...o.lines.flatMap((l) => [l.part, l.desc])]
    .join(" ")
    .toLowerCase();
  return s.split(/\s+/).every((t) => hay.includes(t));
}

export function stageSummary(orders: Order[]): { status: Status; count: number; total: number }[] {
  return ALL_STATUSES.map((status) => {
    const xs = orders.filter((o) => o.status === status);
    return { status, count: xs.length, total: orderTotal(xs.flatMap((o) => o.lines)) };
  });
}
