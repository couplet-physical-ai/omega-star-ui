// How Zip records read on Omega Star's pages: a tone per state (the status word's color, never a box),
// amounts in their own currency, and who the record is to me.

import type { ZipApproval, ZipPurchaseOrder, ZipRecord, ZipRequest, ZipState } from "./api";

export type ZipTone = "good" | "warn" | "bad" | "info" | "neutral";

const TONE: Record<ZipState, ZipTone> = {
  draft: "neutral",
  pending: "info",
  waiting: "warn",
  upcoming: "neutral",
  approved: "good",
  rejected: "bad",
  canceled: "neutral",
  closed: "neutral",
  open: "info",
  partially_received: "info",
  received: "good",
  billed: "info",
  paid: "good",
  done: "good",
};

const WORD: Record<ZipState, string> = {
  draft: "Draft",
  pending: "Awaiting approval",
  waiting: "Waiting on you",
  upcoming: "Upcoming",
  approved: "Approved",
  rejected: "Rejected",
  canceled: "Canceled",
  closed: "Closed",
  open: "Open",
  partially_received: "Partly received",
  received: "Received",
  billed: "Billed",
  paid: "Paid",
  done: "Done",
};

export const toneOfState = (s: ZipState): ZipTone => TONE[s] ?? "neutral";
/** The server's own words for the status, else ours for the state. */
export const stateWord = (r: { state: ZipState; status_label?: string | null }) => (r.status_label && r.status_label.trim()) || WORD[r.state] || "Open";

/** Still moving: not ended (rejected, canceled, closed, done, paid, received). */
export const isOpenState = (s: ZipState) => ["draft", "pending", "waiting", "upcoming", "approved", "open", "partially_received", "billed"].includes(s);

/** "$1,250.00" / "€90.00"; an unknown currency code still shows ("1,250.00 XYZ"); "" when no amount. */
export function fmtAmount(amount: string | null | undefined, currency: string | null | undefined): string {
  if (amount === null || amount === undefined || amount === "") return "";
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${amount}${currency ? ` ${currency}` : ""}`;
  const cur = (currency || "USD").toUpperCase();
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${cur}`;
  }
}

/** "Mar 4, 2026" for a date or timestamp; "" for none. */
export function fmtDay(v: string | null | undefined): string {
  if (!v) return "";
  const t = Date.parse(v.length === 10 ? `${v}T12:00:00` : v);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : v;
}

/** Who the request is to me: requester, else "Created for <requester>", else owner / approver. */
export function relationWord(r: Pick<ZipRequest, "relation" | "requester">): string {
  const rel = r.relation;
  if (rel.includes("requester")) return "You requested";
  if (rel.includes("creator")) return r.requester ? `You created it for ${r.requester.name}` : "You created it";
  if (rel.includes("owner")) return "You own it";
  if (rel.includes("approver")) return "You approve it";
  return "";
}

/** "PO-1042" / "REQ-311" or the kind's name when Zip gave no number. */
export function numberOf(r: Pick<ZipRecord, "number" | "kind"> & { po_number?: string | null }): string {
  const n = r.po_number ?? r.number;
  if (n) return n;
  return r.kind === "purchase_order" ? "PO" : r.kind === "approval" ? "Approval" : "Request";
}

/** "60 % received" / "Nothing received yet" / "" when Zip doesn't say. */
export function receivedWord(po: Pick<ZipPurchaseOrder, "received_pct">): string {
  const p = po.received_pct;
  if (p === null) return "";
  if (p <= 0) return "Nothing received yet";
  if (p >= 100) return "All received";
  return `${Math.round(p)} % received`;
}

/** The PO's invoices in one phrase: "Paid", "2 invoices: Pending approval, Paid", or "" for none. */
export function invoiceWord(po: Pick<ZipPurchaseOrder, "invoices">): string {
  const xs = po.invoices;
  if (!xs.length) return "";
  const labels = [...new Set(xs.map((i) => stateWord(i)))];
  return xs.length === 1 ? labels[0] : `${xs.length} invoices: ${labels.join(", ")}`;
}

/** "Waiting on you" or "Via <queue>": how the approval reached me. */
export const viaWord = (a: Pick<ZipApproval, "via" | "queue_name">) => (a.via === "queue" ? `Via ${a.queue_name || "a queue you're in"}` : "Assigned to you");

/** Zip's enum codes (PURCHASE_REQUEST) as words (Purchase request); anything else as given. */
export const typeWord = (t: string | null | undefined) =>
  t && /^[A-Z0-9_]+$/.test(t) ? t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, " ") : t ?? "";
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
