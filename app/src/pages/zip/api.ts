// My Zip through Omegastar: the types of /api/v1/zip/me (os-zip SPEC › OS REST contract), parsers that
// keep a half-built or older server from breaking a page, and one fetcher per endpoint. Read-only: Zip
// attributes API writes to the key, not the person, so every action is a deep link into Zip.

import { data, toOsError, type OsError, type QueryParams } from "../../omega/data";

export type ZipState =
  | "draft" | "pending" | "approved" | "rejected" | "canceled" | "closed" | "open" | "partially_received"
  | "received" | "billed" | "paid" | "upcoming" | "waiting" | "done";

export type ZipSummaryStatus = "ok" | "never_synced" | "no_zip_user" | "error" | "not_configured" | "requires_person";

export interface ZipSummary {
  enabled: boolean;
  status: ZipSummaryStatus;
  message: string | null;
  zip_user: { email: string; name: string } | null;
  synced_at: string | null;
  syncing: boolean;
  counts: { requests: number; open_requests: number; approvals_waiting: number; purchase_orders: number; receipts: number };
  zip_web_url: string;
}

/** An Omegastar procurement PO a Zip record is linked to. */
export interface ZipMatch {
  entity_type: "purchase_order";
  entity_id: string;
  number: string;
}

export interface ZipRecord {
  /** The Omegastar row id (UUID); the detail endpoints take it. */
  id: string;
  kind: "request" | "purchase_order" | "approval" | "receipt" | "invoice";
  zip_id: string;
  number: string | null;
  title: string;
  status: string;
  status_label: string;
  state: ZipState;
  vendor: string | null;
  amount: string | null;
  currency: string | null;
  zip_url: string;
  zip_created_at: string | null;
  zip_updated_at: string | null;
  synced_at: string;
  os_match: ZipMatch | null;
}

export interface ZipPerson {
  name: string;
  email: string | null;
}

export interface ZipLine {
  line_number: number | null;
  description: string | null;
  quantity: string | null;
  rate: string | null;
  total: string | null;
  currency: string | null;
  received_amount?: string | null;
}

export interface ZipRequest extends ZipRecord {
  request_type: string | null;
  requester: ZipPerson | null;
  creator: ZipPerson | null;
  relation: string[];
  department: string | null;
  purchase_order: { zip_id: string; po_number: string | null } | null;
  line_items: ZipLine[];
}

export interface ZipApprovalStep {
  name: string;
  status_label: string;
  state: ZipState;
  assignee: ZipPerson | null;
  queue: string | null;
  started_at: string | null;
  completed_at: string | null;
}

export interface ZipComment {
  author: string;
  text: string;
  created_at: string | null;
}

export interface ZipReceipt {
  zip_id: string;
  receipt_number: string | null;
  status: string;
  received_date: string | null;
}

export interface ZipInvoice {
  zip_id: string;
  invoice_number: string | null;
  status: string;
  status_label: string;
  state: ZipState;
  due_date: string | null;
}

export interface ZipPurchaseOrder extends ZipRecord {
  po_number: string | null;
  request_number: string | null;
  request_zip_id: string | null;
  billed_amount: string | null;
  received_pct: number | null;
  line_items: ZipLine[];
  receipts: ZipReceipt[];
  invoices: ZipInvoice[];
}

export interface ZipApproval extends ZipRecord {
  request: { zip_id: string; number: string | null; name: string; requester: string | null; request_type: string | null };
  via: "direct" | "queue";
  queue_name: string | null;
  due_date: string | null;
  started_at: string | null;
}

export interface ZipRequestDetail extends ZipRequest {
  approvals: ZipApprovalStep[];
  comments: ZipComment[];
  purchase_orders: ZipPurchaseOrder[];
}

/** Omegastar's page shape (src/page.rs). */
export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

// ---------- parsing ----------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
const text = (v: unknown, fallback = ""): string => str(v) ?? fallback;
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const count = (v: unknown) => Math.max(0, Math.round(num(v) ?? 0));
const list = <T>(v: unknown, f: (x: unknown) => T): T[] => (Array.isArray(v) ? v.map(f) : []);

const STATES: readonly ZipState[] = ["draft", "pending", "approved", "rejected", "canceled", "closed", "open", "partially_received", "received", "billed", "paid", "upcoming", "waiting", "done"];
const asState = (v: unknown): ZipState => (STATES.includes(v as ZipState) ? (v as ZipState) : "open");
const SUMMARY_STATUSES: readonly ZipSummaryStatus[] = ["ok", "never_synced", "no_zip_user", "error", "not_configured", "requires_person"];

const person = (v: unknown): ZipPerson | null => {
  const o = obj(v);
  const name = str(o.name) ?? str(o.email);
  return name ? { name, email: str(o.email) } : null;
};

const line = (v: unknown): ZipLine => {
  const o = obj(v);
  return { line_number: num(o.line_number), description: str(o.description), quantity: str(o.quantity), rate: str(o.rate), total: str(o.total), currency: str(o.currency), received_amount: str(o.received_amount) };
};

const match = (v: unknown): ZipMatch | null => {
  const o = obj(v);
  const id = str(o.entity_id);
  return id ? { entity_type: "purchase_order", entity_id: id, number: text(o.number) } : null;
};

export function parseRecord(v: unknown): ZipRecord {
  const o = obj(v);
  const state = asState(o.state);
  const status = text(o.status);
  return {
    id: text(o.id),
    kind: (str(o.kind) as ZipRecord["kind"]) ?? "request",
    zip_id: text(o.zip_id),
    number: str(o.number),
    title: text(o.title) || text(o.name),
    status,
    status_label: text(o.status_label) || status,
    state,
    vendor: str(o.vendor),
    amount: str(o.amount),
    currency: str(o.currency),
    zip_url: text(o.zip_url),
    zip_created_at: str(o.zip_created_at),
    zip_updated_at: str(o.zip_updated_at),
    synced_at: text(o.synced_at),
    os_match: match(o.os_match),
  };
}

export function parseRequest(v: unknown): ZipRequest {
  const o = obj(v);
  const po = obj(o.purchase_order);
  return {
    ...parseRecord(v),
    kind: "request",
    request_type: str(o.request_type),
    requester: person(o.requester),
    creator: person(o.creator),
    relation: list(o.relation, (x) => text(x)).filter(Boolean),
    department: str(o.department),
    purchase_order: str(po.zip_id) ? { zip_id: text(po.zip_id), po_number: str(po.po_number) } : null,
    line_items: list(o.line_items, line),
  };
}

const step = (v: unknown): ZipApprovalStep => {
  const o = obj(v);
  return { name: text(o.name, "Approval"), status_label: text(o.status_label), state: asState(o.state), assignee: person(o.assignee), queue: str(o.queue), started_at: str(o.started_at), completed_at: str(o.completed_at) };
};

const comment = (v: unknown): ZipComment => {
  const o = obj(v);
  return { author: text(o.author, "Someone"), text: text(o.text), created_at: str(o.created_at) };
};

const receipt = (v: unknown): ZipReceipt => {
  const o = obj(v);
  return { zip_id: text(o.zip_id), receipt_number: str(o.receipt_number), status: text(o.status), received_date: str(o.received_date) };
};

const invoice = (v: unknown): ZipInvoice => {
  const o = obj(v);
  const status = text(o.status);
  return { zip_id: text(o.zip_id), invoice_number: str(o.invoice_number), status, status_label: text(o.status_label) || status, state: asState(o.state), due_date: str(o.due_date) };
};

export function parsePurchaseOrder(v: unknown): ZipPurchaseOrder {
  const o = obj(v);
  const pct = num(o.received_pct);
  const rec = parseRecord(v);
  return {
    ...rec,
    kind: "purchase_order",
    po_number: str(o.po_number) ?? rec.number,
    request_number: str(o.request_number),
    request_zip_id: str(o.request_zip_id),
    billed_amount: str(o.billed_amount),
    received_pct: pct === null ? null : Math.max(0, Math.min(100, pct)),
    line_items: list(o.line_items, line),
    receipts: list(o.receipts, receipt),
    invoices: list(o.invoices, invoice),
  };
}

export function parseApproval(v: unknown): ZipApproval {
  const o = obj(v);
  const r = obj(o.request);
  const rec = parseRecord(v);
  return {
    ...rec,
    kind: "approval",
    request: { zip_id: text(r.zip_id), number: str(r.number), name: text(r.name) || rec.title, requester: str(r.requester), request_type: str(r.request_type) },
    via: o.via === "queue" ? "queue" : "direct",
    queue_name: str(o.queue_name),
    due_date: str(o.due_date),
    started_at: str(o.started_at),
  };
}

export function parseRequestDetail(v: unknown): ZipRequestDetail {
  const o = obj(v);
  return { ...parseRequest(v), approvals: list(o.approvals, step), comments: list(o.comments, comment), purchase_orders: list(o.purchase_orders, parsePurchaseOrder) };
}

/** A Page<T>; a bare array (an older answer) reads as one page. */
export function parsePage<T>(v: unknown, item: (x: unknown) => T): Page<T> {
  if (Array.isArray(v)) return { items: v.map(item), next_cursor: null };
  const o = obj(v);
  return { items: list(o.items, item), next_cursor: str(o.next_cursor) };
}

/** null when the answer isn't a summary at all (an old server's HTML, an empty body). */
export function parseSummary(v: unknown): ZipSummary | null {
  const o = obj(v);
  if (typeof o.status !== "string" && typeof o.enabled !== "boolean") return null;
  const c = obj(o.counts);
  const u = obj(o.zip_user);
  const email = str(u.email);
  return {
    enabled: o.enabled !== false,
    status: SUMMARY_STATUSES.includes(o.status as ZipSummaryStatus) ? (o.status as ZipSummaryStatus) : "error",
    message: str(o.message),
    zip_user: email || str(u.name) ? { email: email ?? "", name: text(u.name) || (email ?? "") } : null,
    synced_at: str(o.synced_at),
    syncing: o.syncing === true,
    counts: { requests: count(c.requests), open_requests: count(c.open_requests), approvals_waiting: count(c.approvals_waiting), purchase_orders: count(c.purchase_orders), receipts: count(c.receipts) },
    zip_web_url: /^https:\/\//.test(text(o.zip_web_url)) ? text(o.zip_web_url) : ZIP_WEB,
  };
}

// ---------- what an answer or a failure means ----------

/** loading · the summary's own status · unavailable (this server has no Zip routes) · error (no answer). */
export type ZipMode = "loading" | ZipSummaryStatus | "unavailable";

/** A failed call in the page's terms: 403 requires_person, 503 not configured, an old server's 404. */
export function zipProblem(e: OsError): Exclude<ZipMode, "loading" | "ok" | "never_synced"> {
  const code = e.code ?? "";
  if (code === "requires_person" || e.status === 403) return "requires_person";
  if (code === "zip_user_not_found" || code === "no_zip_user") return "no_zip_user";
  if (code.endsWith("not_configured") || e.status === 503) return "not_configured";
  return e.status === 404 ? "unavailable" : "error";
}

export function zipMode(summary: ZipSummary | null | undefined, error: OsError | null | undefined): ZipMode {
  if (summary) return summary.enabled ? summary.status : "not_configured";
  return error ? zipProblem(error) : "loading";
}

/** The modes that have records to show (an error summary still has the last sync's rows). */
export const hasRecords = (m: ZipMode) => m === "ok" || m === "never_synced" || m === "error";

// ---------- deep links ----------

export const ZIP_WEB = "https://exowatt.zip.com/requests";
export const ZIP_APPROVALS = "https://exowatt.zip.com/approvals";
const ZIP_HOST = "https://exowatt.zip.com";

/** Where a record opens in Zip: the server's zip_url, else the SPEC's link for its kind. */
export function zipLink(r: Pick<ZipRecord, "kind" | "zip_id" | "zip_url"> & { request?: { zip_id: string } }): string {
  if (/^https:\/\//.test(r.zip_url)) return r.zip_url;
  const id = encodeURIComponent(r.kind === "approval" ? (r.request?.zip_id ?? "") : r.zip_id);
  if (!id) return ZIP_WEB;
  return r.kind === "purchase_order" ? `${ZIP_HOST}/purchase-order-detail/${id}` : `${ZIP_HOST}/request/${id}/overview`;
}

export const poLink = (zipId: string) => (zipId ? `${ZIP_HOST}/purchase-order-detail/${encodeURIComponent(zipId)}` : ZIP_WEB);
export const requestLink = (zipId: string) => (zipId ? `${ZIP_HOST}/request/${encodeURIComponent(zipId)}/overview` : ZIP_WEB);

// ---------- fetchers ----------

export const ZIP_PATH = "/zip/me";
export const PATHS = {
  summary: ZIP_PATH,
  sync: `${ZIP_PATH}/sync`,
  requests: `${ZIP_PATH}/requests`,
  request: (id: string) => `${ZIP_PATH}/requests/${encodeURIComponent(id)}`,
  approvals: `${ZIP_PATH}/approvals`,
  purchaseOrders: `${ZIP_PATH}/purchase-orders`,
  purchaseOrder: (id: string) => `${ZIP_PATH}/purchase-orders/${encodeURIComponent(id)}`,
  matches: `${ZIP_PATH}/matches`,
} as const;

export interface ListArgs {
  state?: string;
  q?: string;
  limit?: number;
  cursor?: string;
}

const listQuery = (a: ListArgs = {}): QueryParams => {
  const q: QueryParams = {};
  if (a.state) q.state = a.state;
  if (a.q) q.q = a.q;
  if (a.limit) q.limit = a.limit;
  if (a.cursor) q.cursor = a.cursor;
  return q;
};

const get = async <T>(path: string, parse: (v: unknown) => T, q?: QueryParams): Promise<T> => {
  try {
    return parse(await data.query<unknown>(path, q, { maxAgeMs: 0 }));
  } catch (e) {
    throw toOsError(e);
  }
};

const summaryOrThrow = (v: unknown): ZipSummary => {
  const s = parseSummary(v);
  if (!s) throw toOsError({ message: "Omega Star didn't answer with a Zip summary", status: 404, code: "not_found" });
  return s;
};

export const fetchZipSummary = () => get(PATHS.summary, summaryOrThrow);

/** POST /zip/me/sync: a refresh from Zip (≤ 1 per 30 s per person); answers with the summary after it. */
export async function syncZip(opts: { agent?: string } = {}): Promise<ZipSummary> {
  try {
    return summaryOrThrow(await data.write<unknown>("POST", PATHS.sync, {}, { agent: opts.agent }));
  } catch (e) {
    throw toOsError(e);
  }
}

export const fetchZipRequests = (a?: ListArgs) => get(PATHS.requests, (v) => parsePage(v, parseRequest), listQuery(a));
export const fetchZipRequest = (id: string) => get(PATHS.request(id), parseRequestDetail);
export const fetchZipApprovals = (a?: Pick<ListArgs, "limit" | "cursor">) => get(PATHS.approvals, (v) => parsePage(v, parseApproval), listQuery(a));
export const fetchZipPurchaseOrders = (a?: Omit<ListArgs, "q">) => get(PATHS.purchaseOrders, (v) => parsePage(v, parsePurchaseOrder), listQuery(a));
export const fetchZipPurchaseOrder = (id: string) => get(PATHS.purchaseOrder(id), parsePurchaseOrder);

export const matchQuery = (entityId: string): QueryParams => ({ entity_type: "purchase_order", entity_id: entityId });
/** Matched records; a purchase order keeps its receipts, invoices and received share. */
export const parseMatches = (v: unknown): ZipRecord[] => parsePage(v, (x) => (obj(x).kind === "purchase_order" ? parsePurchaseOrder(x) : parseRecord(x))).items;
/** My Zip records linked to an Omegastar purchase order (empty when none). */
export const fetchZipMatches = (entityId: string) => get(PATHS.matches, parseMatches, matchQuery(entityId));
