// Page tools for Purchase orders (procurement.orders): list, get, create and move Omegastar's
// purchase orders as the page does. Reads come from the mirror; writes go to Omegastar with an
// Idempotency-Key and the calling agent (X-Agent). Shared argument helpers are in toolKit.

import { data, type Part, type Person, type PurchaseOrder, type PurchaseOrderLine, type Vendor } from "../../omega/data";
import { hostOf } from "../../shell/osFormat";
import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import {
  ALL_STATUSES,
  STATUS_LABEL,
  allowedNext,
  displayId,
  lineTotal,
  matchesQuery,
  sortOrders,
  stageSummary,
  toOrders,
  validateRequest,
  type NewRequest,
  type Order,
  type Status as OrderStatus,
} from "./orders/model";
import { createOrder, procurementMirrored, setOrderStatus } from "./orders/omegastar";
import { errorLine } from "./inventory/omegastar";
import { liveMirror } from "./live/osTools";
import { limitOf, optNumber, optString, type Args } from "./toolKit";

const PO = "procurement.orders";
// A getter: pages/tools.ts imports this module before its `TAB_ARG` is set (an import cycle).
const tabArg = {
  get tab() {
    return TAB_ARG;
  },
};

async function live(ctx: ToolContext, args: Args) {
  const t = await ctx.findTab(PO, optString(args, "tab"));
  const m = await liveMirror("Purchase orders");
  if (!procurementMirrored()) throw new Error("This Omegastar server has no purchase orders yet (no procurement area); it needs a server update.");
  const rows = {
    orders: m.rows("purchase_orders") as readonly PurchaseOrder[],
    vendors: m.rows("vendors") as readonly Vendor[],
    lines: m.rows("purchase_order_lines") as readonly PurchaseOrderLine[],
    people: m.rows("people") as readonly Person[],
    parts: m.rows("parts") as readonly Part[],
  };
  const s = await data.status().catch(() => null);
  return { tab: t?.id ?? null, server: hostOf(s?.serverUrl ?? ""), orders: toOrders(rows), people: rows.people, raw: rows.orders };
}

function parseOrderStatus(v: unknown, name = "status"): OrderStatus {
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  const s = v.trim().toLowerCase();
  const hit = ALL_STATUSES.find((x) => x === s || STATUS_LABEL[x].toLowerCase() === s);
  if (hit) return hit;
  if (s === "canceled") return "cancelled";
  throw new Error(`${name} must be one of ${ALL_STATUSES.join(", ")}`);
}

function findOrder(orders: Order[], id: unknown): Order {
  if (typeof id !== "string" || !id.trim()) throw new Error("id (a PO number, Ramp PO id or Omegastar id) is required");
  const want = id.trim().toLowerCase();
  const o = orders.find((x) => [x.id, x.number, x.rampPoId, x.netsuitePo].some((k) => k?.toLowerCase() === want));
  if (!o) throw new Error(`No purchase order ${id.trim()} (orders_list shows them)`);
  return o;
}

function orderRow(o: Order) {
  return {
    id: displayId(o),
    uuid: o.id,
    title: o.title,
    vendor: o.vendor || null,
    requester: o.requester || null,
    project: o.project,
    status: o.status,
    total: o.total,
    currency: o.currency,
    needBy: o.needBy || null,
    source: o.source,
    created: o.createdAt,
    lines: o.lines.length,
  };
}

function orderFull(o: Order) {
  return {
    ...orderRow(o),
    number: o.number || null,
    category: o.category,
    netsuitePo: o.netsuitePo,
    rampPoId: o.rampPoId,
    orderedAt: o.orderedAt,
    url: o.externalUrl,
    notes: o.notes,
    lines: o.lines.map((l) => ({ part: l.part || null, desc: l.desc, qty: l.qty, unit: l.unit, received: l.received, total: lineTotal(l) })),
    editable: o.editable,
    next: o.editable ? allowedNext(o.status) : [],
  };
}

const ordersList: PageTool = {
  name: "orders_list",
  description:
    "Lists Omegastar's purchase orders as the Purchase orders page shows them, newest first: {id (PO number, else Ramp PO id), uuid, title, vendor, requester, project, status, total (null = unknown), currency, needBy, source (omegastar, ramp or inventree), created, lines (count)}, plus counts and USD totals per status. Statuses: requested, approved, ordered, received, closed, rejected, cancelled.",
  inputSchema: {
    type: "object",
    properties: {
      ...tabArg,
      status: { type: "string", enum: ALL_STATUSES, description: "Only this status." },
      search: { type: "string", description: "Words that must all appear in the number, title, vendor, requester, project or line parts." },
      limit: { type: "integer", minimum: 1, maximum: 500, description: "Rows to return (default 50, max 500)." },
    },
    additionalProperties: false,
  },
  acts: false,
  kinds: [PO],
  async run(args, ctx) {
    const status = args.status === undefined || args.status === "" ? null : parseOrderStatus(args.status);
    const search = optString(args, "search") ?? "";
    const limit = limitOf(args, 50, 500);
    const d = await live(ctx, args);
    const rows = sortOrders(d.orders.filter((o) => (!status || o.status === status) && matchesQuery(o, search)), "id", -1);
    return {
      tab: d.tab,
      source: "omegastar",
      server: d.server,
      total: d.orders.length,
      matched: rows.length,
      shown: Math.min(limit, rows.length),
      stages: stageSummary(d.orders),
      rows: rows.slice(0, limit).map(orderRow),
    };
  },
};

const ordersGet: PageTool = {
  name: "orders_get",
  description:
    "One purchase order with everything: vendor, requester, project, category, needBy, status, source and its link, lines [{part, desc, qty, unit, received, total}] (null = the source does not say), total, notes, and `next` (the statuses orders_set_status accepts; empty for orders imported from Ramp or InvenTree, which change at their source). `id` is its PO number, Ramp PO id or uuid.",
  inputSchema: {
    type: "object",
    properties: {
      ...tabArg,
      id: { type: "string", description: "PO number (e.g. PO-000042-X), Ramp PO id or uuid." },
    },
    required: ["id"],
    additionalProperties: false,
  },
  acts: false,
  kinds: [PO],
  async run(args, ctx) {
    const d = await live(ctx, args);
    return { tab: d.tab, order: orderFull(findOrder(d.orders, args.id)) };
  },
};

function parseLines(v: unknown): NewRequest["lines"] {
  if (!Array.isArray(v) || !v.length) throw new Error("lines must be a non-empty array of {part, desc?, qty, unit?}");
  return v.map((l, i) => {
    if (!l || typeof l !== "object") throw new Error(`lines[${i}] must be {part, desc?, qty, unit?}`);
    const o = l as Record<string, unknown>;
    const text = (k: string) => {
      const x = o[k];
      if (x === undefined || x === null) return "";
      if (typeof x !== "string") throw new Error(`lines[${i}].${k} must be a string`);
      return x;
    };
    return { part: text("part"), desc: text("desc"), qty: optNumber(o.qty, `lines[${i}].qty`) ?? 0, unit: optNumber(o.unit ?? o.unitCost, `lines[${i}].unit`) ?? null };
  });
}

const str = (args: Args, k: string) => optString(args, k) ?? "";

const ordersCreate: PageTool = {
  name: "orders_create",
  description:
    "Creates a purchase request (status requested) in Omegastar, as the page's New request form does: vendor (matched by name, created when new) and title are required, plus at least one line {part and/or desc, qty > 0, unit (price each, optional)}. requester defaults to the signed-in person; needBy is yyyy-mm-dd. Returns the order with the PO number Omegastar assigned.",
  inputSchema: {
    type: "object",
    properties: {
      ...tabArg,
      vendor: { type: "string", description: "Vendor name." },
      title: { type: "string", description: "Short title of what is being bought." },
      requester: { type: "string", description: "Who is asking (email or name); default the signed-in person." },
      needBy: { type: "string", description: "Need-by date, yyyy-mm-dd." },
      project: { type: "string", description: "Cost center / project." },
      lines: {
        type: "array",
        items: {
          type: "object",
          properties: {
            part: { type: "string", description: "Part number (links the catalog part when it exists)." },
            desc: { type: "string", description: "Description." },
            qty: { type: "number", exclusiveMinimum: 0 },
            unit: { type: "number", minimum: 0, description: "Unit price." },
            unitCost: { type: "number", minimum: 0, description: "Same as unit." },
          },
          required: ["qty"],
          additionalProperties: false,
        },
      },
      notes: { type: "string" },
    },
    required: ["vendor", "title", "lines"],
    additionalProperties: false,
  },
  acts: true,
  kinds: [PO],
  async run(args, ctx) {
    const req: NewRequest = {
      vendor: str(args, "vendor"),
      title: str(args, "title"),
      requester: str(args, "requester"),
      needBy: str(args, "needBy").trim(),
      project: str(args, "project"),
      notes: str(args, "notes"),
      lines: parseLines(args.lines),
    };
    const errs = validateRequest(req);
    if (Object.keys(errs).length) throw new Error(Object.values(errs).join("; "));
    const d = await live(ctx, args);
    let row: PurchaseOrder;
    try {
      row = await createOrder(req, d.people, { agent: ctx.caller?.name });
    } catch (e) {
      throw new Error(`Couldn't create the request: ${errorLine(e)}`);
    }
    const after = await live(ctx, args);
    const o = after.orders.find((x) => x.id === row.id);
    return { tab: after.tab, order: o ? orderFull(o) : { id: row.po_number, uuid: row.id, status: row.status } };
  },
};

const ordersSetStatus: PageTool = {
  name: "orders_set_status",
  description:
    "Moves an Omegastar purchase order along requested → approved → ordered → received → closed (or ordered → closed), or rejects it (requested / approved) or cancels it (requested, approved or ordered), as the page's buttons do. Orders imported from Ramp or InvenTree change at their source. `id` is its PO number or uuid; orders_get's `next` lists what's allowed. Returns the order.",
  inputSchema: {
    type: "object",
    properties: {
      ...tabArg,
      id: { type: "string", description: "PO number or uuid." },
      status: { type: "string", enum: ALL_STATUSES, description: "The new status." },
      note: { type: "string", description: "Why (kept in the order's history)." },
    },
    required: ["id", "status"],
    additionalProperties: false,
  },
  acts: true,
  kinds: [PO],
  async run(args, ctx) {
    const status = parseOrderStatus(args.status);
    const d = await live(ctx, args);
    const o = findOrder(d.orders, args.id);
    if (o.status === status) return { tab: d.tab, unchanged: true, order: orderFull(o) };
    if (!o.editable) throw new Error(`${displayId(o)} is imported from ${o.source}; change it there.`);
    const allowed = allowedNext(o.status);
    if (!allowed.includes(status))
      throw new Error(`${displayId(o)} is ${o.status}; it can go to ${allowed.length ? allowed.join(" or ") : "nothing further"}, not ${status}.`);
    const raw = d.raw.find((r) => r.id === o.id)!;
    try {
      await setOrderStatus(raw, status, optString(args, "note"), { agent: ctx.caller?.name });
    } catch (e) {
      throw new Error(`Couldn't move ${displayId(o)} to ${status}: ${errorLine(e)}`);
    }
    const after = await live(ctx, args);
    return { tab: after.tab, order: orderFull(findOrder(after.orders, o.id)) };
  },
};

export const ordersTools: PageTool[] = [ordersList, ordersGet, ordersCreate, ordersSetStatus];
