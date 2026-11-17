// Page tools for My Zip (procurement.zip): my Zip summary, requests, approvals waiting on me and purchase
// orders, read through Omegastar as the page reads them (./api.ts), a refresh from Zip, and showing the page
// on a record. Zip stays read-only: approving, commenting and changing requests happen in Zip (zip_url).

import { data, toOsError } from "../../omega/data";
import { omega } from "../../omega";
import { TAB_ARG, type PageTool, type ToolContext } from "../toolTypes";
import {
  fetchZipApprovals, fetchZipMatches, fetchZipPurchaseOrder, fetchZipPurchaseOrders, fetchZipRequest, fetchZipRequests, fetchZipSummary, syncZip, zipProblem,
} from "./api";
import { invalidateZip } from "./hooks";

const KIND = "procurement.zip";
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");
const WHY: Record<string, string> = {
  requires_person: "My Zip needs a person signed in (a service key can't read anyone's Zip records).",
  no_zip_user: "You don't have a Zip account; ask procurement.",
  not_configured: "Zip isn't connected to this Omegastar server.",
  unavailable: "This Omegastar server has no My Zip yet.",
};

async function signedIn() {
  const st = await data.status();
  if (!st.signedIn) throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
}

/** Run a read; a refusal the page explains in words throws those words. */
async function read<T>(fn: () => Promise<T>): Promise<T> {
  await signedIn();
  try {
    return await fn();
  } catch (e) {
    const err = toOsError(e);
    const why = WHY[zipProblem(err)];
    throw why ? new Error(why) : err;
  }
}

function limit(v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 200) throw new Error("limit must be an integer from 1 to 200");
  return v;
}

function id(v: unknown, what: string): string {
  const s = str(v);
  if (!s) throw new Error(`id is required (the ${what}'s id from ${what === "request" ? "zip_requests" : "zip_purchase_orders"})`);
  return s;
}

const CURSOR = { type: "string", description: "next_cursor from the previous page." };
const LIMIT = { type: "integer", description: "Rows per page (1-200, default the server's)." };

async function showPage(ctx: ToolContext, sel: string, tabArg: string, space: string) {
  const params = { sel };
  const t = await ctx.findTab(KIND, tabArg || undefined);
  if (t) {
    await omega.call("tab_update", { id: t.id, params });
    await omega.call("tab_select", { id: t.id });
    return { tab: t.id, created: false };
  }
  const tab = await ctx.open({ kind: KIND, params }, { space: space || "procurement", activate: true });
  return { tab: tab.id, created: true };
}

export const zipTools: PageTool[] = [
  {
    name: "zip_summary",
    description:
      "My Zip's summary: {enabled, status (ok, never_synced, no_zip_user, error, not_configured, requires_person), message, zip_user {email, name}, synced_at, syncing, counts {requests, open_requests, approvals_waiting, purchase_orders, receipts}, zip_web_url}. Only the signed-in person's own Zip records. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    acts: false,
    kinds: [KIND],
    run: () => read(fetchZipSummary),
  },
  {
    name: "zip_requests",
    description:
      "My Zip requests (I'm the requester or created them): {items [{id, number, title, vendor, amount, currency, status_label, state, relation, requester, creator, purchase_order, zip_url, os_match}], next_cursor}. Filters: state (pending, approved, rejected, canceled, closed, draft…), q (text). Read-only; act on them in Zip (zip_url).",
    inputSchema: {
      type: "object",
      properties: { state: { type: "string", description: "Only this state." }, q: { type: "string", description: "Search number, title or vendor." }, limit: LIMIT, cursor: CURSOR },
      additionalProperties: false,
    },
    acts: false,
    kinds: [KIND],
    run: (a) => read(() => fetchZipRequests({ state: str(a.state), q: str(a.q), limit: limit(a.limit), cursor: str(a.cursor) })),
  },
  {
    name: "zip_request",
    description: "One of my Zip requests in full: the record plus its approval chain, comments, line items and purchase orders (with receipts and invoice status). Read-only.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "The request's id (zip_requests › id)." } }, required: ["id"], additionalProperties: false },
    acts: false,
    kinds: [KIND],
    run: (a) => read(() => fetchZipRequest(id(a.id, "request"))),
  },
  {
    name: "zip_approvals",
    description:
      "Zip approvals waiting on me, assigned directly (via: direct) or through a queue I'm in (via: queue, queue_name): {items [{id, request {zip_id, number, name, requester, request_type}, amount, currency, due_date, started_at, zip_url}], next_cursor}. Read-only: approve or reject in Zip (zip_url).",
    inputSchema: { type: "object", properties: { limit: LIMIT, cursor: CURSOR }, additionalProperties: false },
    acts: false,
    kinds: [KIND],
    run: (a) => read(() => fetchZipApprovals({ limit: limit(a.limit), cursor: str(a.cursor) })),
  },
  {
    name: "zip_purchase_orders",
    description:
      "My Zip purchase orders (from my requests): {items [{id, po_number, vendor, amount, currency, state, status_label, received_pct, billed_amount, receipts, invoices, request_number, zip_url, os_match}], next_cursor}. Filter state (open, partially_received, received, billed, paid, closed…). Read-only.",
    inputSchema: { type: "object", properties: { state: { type: "string", description: "Only this state." }, limit: LIMIT, cursor: CURSOR }, additionalProperties: false },
    acts: false,
    kinds: [KIND],
    run: (a) => read(() => fetchZipPurchaseOrders({ state: str(a.state), limit: limit(a.limit), cursor: str(a.cursor) })),
  },
  {
    name: "zip_purchase_order",
    description: "One of my Zip purchase orders with its line items, item receipts and invoice status (refreshed from Zip on read). Read-only.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "The PO's id (zip_purchase_orders › id)." } }, required: ["id"], additionalProperties: false },
    acts: false,
    kinds: [KIND],
    run: (a) => read(() => fetchZipPurchaseOrder(id(a.id, "purchase order"))),
  },
  {
    name: "zip_matches",
    description: "My Zip records linked to an Omegastar purchase order (Purchase orders page): [{kind, number, state, status_label, zip_url…}], empty when none. Read-only.",
    inputSchema: { type: "object", properties: { order: { type: "string", description: "The Omegastar purchase order's id (orders_list)." } }, required: ["order"], additionalProperties: false },
    acts: false,
    kinds: [KIND, "procurement.orders"],
    async run(a) {
      const order = str(a.order);
      if (!order) throw new Error("order is required (an Omegastar purchase order id)");
      return read(() => fetchZipMatches(order));
    },
  },
  {
    name: "zip_sync",
    description: "Refresh my Zip records from Zip now (at most once per 30 s; sooner answers the current summary with syncing). Returns the summary after it. Changes nothing in Zip.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    acts: true,
    kinds: [KIND],
    async run(_a, ctx) {
      const out = await read(() => syncZip({ agent: ctx.caller?.name }));
      invalidateZip();
      return out;
    },
  },
  {
    name: "zip_open",
    description: "Show My Zip on one record: kind request, purchase_order or approval with its id (from zip_requests, zip_purchase_orders, zip_approvals). The My Zip tab given (or one in the space) switches, else a new one opens. Returns {tab}.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["request", "purchase_order", "approval"] },
        id: { type: "string", description: "The record's id; omit both for the lists." },
        tab: TAB_ARG,
        space: { type: "string", description: "The space for a new tab (default procurement)." },
      },
      additionalProperties: false,
    },
    acts: true,
    kinds: [KIND],
    async run(a, ctx) {
      const kind = str(a.kind);
      const prefix = { request: "rq", purchase_order: "po", approval: "ap" }[kind];
      if (kind && !prefix) throw new Error("kind must be one of request, purchase_order, approval");
      const rid = str(a.id);
      if (!!prefix !== !!rid) throw new Error("pass kind and id together (or neither, for the lists)");
      return showPage(ctx, prefix ? `${prefix}:${rid}` : "", str(a.tab), str(a.space));
    },
  },
];
