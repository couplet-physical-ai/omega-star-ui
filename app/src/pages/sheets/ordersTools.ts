// Page tools for Purchase orders (procurement.orders): list, get, create and move local
// purchase requests / POs as the page does (each tab's stored data, with the page's sample
// fallback). Shared argument helpers are in toolKit.

import { store } from "../../omega/store";
import { TAB_ARG, type PageTool } from "../tools";
import {
  ALL_STATUSES,
  STATUS_LABEL,
  advance,
  canReject,
  createRequest,
  displayId,
  lineTotal,
  matchesQuery,
  nextStatus,
  orderTotal,
  reject,
  sortOrders,
  stageSummary,
  validateRequest,
  type NewRequest,
  type Order,
  type Status as OrderStatus,
} from "./orders/model";
import { sampleOrders } from "./orders/sample";
import {
  limitOf,
  locked,
  optNumber,
  optString,
  readTab,
  writeTab,
  type Args,
} from "./toolKit";

const PO = "procurement.orders";

async function loadOrders(key: string): Promise<Order[]> {
  const v = await store.get<Order[]>(key).catch(() => undefined);
  return Array.isArray(v) && v.length > 0 ? v : sampleOrders();
}

/** Local wall-clock time as yyyy-mm-ddThh:mm:00 (as OrdersPage stamps history). */
function nowIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
}

function parseOrderStatus(v: unknown, name = "status"): OrderStatus {
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  const s = v.trim().toLowerCase();
  const hit = ALL_STATUSES.find(
    (x) => x === s || STATUS_LABEL[x].toLowerCase() === s,
  );
  if (hit) return hit;
  if (s === "cancelled" || s === "canceled") return "rejected";
  throw new Error(name + " must be one of " + statusChoices());
}

const statusChoices = () => ALL_STATUSES.map((x) => x + " (" + STATUS_LABEL[x] + ")").join(", ");

const str = (args: Args, k: string) => optString(args, k) ?? "";

function newRequestOf(args: Args): NewRequest {
  const [vendor, title, requester, project, notes] = ["vendor", "title", "requester", "project", "notes"].map((k) => str(args, k));
  return { vendor, title, requester, needBy: str(args, "needBy").trim(), project, lines: parseLines(args.lines), notes };
}

function findOrder(orders: Order[], id: unknown): Order {
  if (typeof id !== "string" || !id.trim())
    throw new Error(
      "id (a PR or PO number, e.g. PR-2026-0012 or PO-2026-4405) is required",
    );
  const want = id.trim().toLowerCase();
  const o = orders.find((x) =>
    [x.key, x.prId, x.poId, x.netsuitePo].some(
      (k) => k?.toLowerCase() === want,
    ),
  );
  if (!o) throw new Error(`No request ${id.trim()} (orders_list shows them)`);
  return o;
}

function allowedNext(s: OrderStatus): OrderStatus[] {
  const next = nextStatus(s);
  return [
    ...(next ? [next] : []),
    ...(canReject(s) ? ["rejected" as const] : []),
  ];
}

function orderRow(o: Order) {
  return {
    id: displayId(o),
    pr: o.prId,
    ...(o.poId ? { po: o.poId } : {}),
    title: o.title,
    vendor: o.vendor,
    requester: o.requester,
    project: o.project,
    status: o.status,
    total: orderTotal(o.lines),
    needBy: o.needBy,
    created: o.history[0]?.at ?? "",
    updated: o.history[o.history.length - 1]?.at ?? "",
    lines: o.lines.length,
  };
}

function orderFull(o: Order) {
  return {
    id: displayId(o),
    ...o,
    lines: o.lines.map((l) => ({ ...l, total: lineTotal(l) })),
    total: orderTotal(o.lines),
    next: allowedNext(o.status),
  };
}

const ordersList: PageTool = {
  name: "orders_list",
  description:
    "Lists purchase requests / POs on the Purchase orders page, newest first: {id (PO number once issued, else PR), title, vendor, requester, project, status, total (USD), needBy, created, updated, lines (count)}, plus counts and totals per status. Statuses: pr, approved, po, received, closed, rejected.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: pages/tools.ts imports this module before TAB_ARG is set
      },
      status: {
        type: "string",
        enum: ALL_STATUSES,
        description: "Only this status.",
      },
      search: {
        type: "string",
        description:
          "Words that must all appear in the id, title, vendor, requester, project or line parts.",
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 500,
        description: "Rows to return (default 50, max 500).",
      },
    },
    additionalProperties: false,
  },
  acts: false,
  kinds: [PO],
  async run(args, ctx) {
    const t = await readTab(ctx, PO, "Purchase orders", args);
    const status =
      args.status === undefined || args.status === ""
        ? null
        : parseOrderStatus(args.status);
    const search = optString(args, "search") ?? "";
    const limit = limitOf(args, 50, 500);
    await store.sync();
    const orders = await loadOrders(`${PO}/${t.id}`);
    const rows = sortOrders(
      orders.filter(
        (o) => (!status || o.status === status) && matchesQuery(o, search),
      ),
      "id",
      -1,
    );
    return {
      tab: t.id,
      total: orders.length,
      matched: rows.length,
      shown: Math.min(limit, rows.length),
      stages: stageSummary(orders),
      rows: rows.slice(0, limit).map(orderRow),
    };
  },
};

const ordersGet: PageTool = {
  name: "orders_get",
  description:
    "One purchase request / PO with everything: vendor, requester, project, needBy, status and its history, lines [{part, desc, qty, unit, total}], total, notes, and `next` (the statuses orders_set_status accepts from here). `id` is its PR or PO number.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: pages/tools.ts imports this module before TAB_ARG is set
      },
      id: {
        type: "string",
        description: "PR or PO number, e.g. PR-2026-0012 or PO-2026-4405.",
      },
    },
    required: ["id"],
    additionalProperties: false,
  },
  acts: false,
  kinds: [PO],
  async run(args, ctx) {
    const t = await readTab(ctx, PO, "Purchase orders", args);
    await store.sync();
    const o = findOrder(await loadOrders(`${PO}/${t.id}`), args.id);
    return { tab: t.id, order: orderFull(o) };
  },
};

function parseLines(v: unknown): NewRequest["lines"] {
  if (!Array.isArray(v) || !v.length)
    throw new Error(
      "lines must be a non-empty array of {part, desc?, qty, unit?}",
    );
  return v.map((l, i) => {
    if (!l || typeof l !== "object")
      throw new Error(`lines[${i}] must be {part, desc?, qty, unit?}`);
    const o = l as Record<string, unknown>;
    const text = (k: string) => {
      const x = o[k];
      if (x === undefined || x === null) return "";
      if (typeof x !== "string")
        throw new Error(`lines[${i}].${k} must be a string`);
      return x;
    };
    return {
      part: text("part"),
      desc: text("desc"),
      qty: optNumber(o.qty, `lines[${i}].qty`) ?? 0,
      unit: optNumber(o.unit ?? o.unitCost, `lines[${i}].unit`) ?? 0,
    };
  });
}

const ordersCreate: PageTool = {
  name: "orders_create",
  description:
    "Creates a purchase request (status pr) on the Purchase orders page, as its New request form does: vendor, title, requester and needBy (yyyy-mm-dd) are required, and at least one line {part and/or desc, qty > 0, unit (USD each, default 0)}. Returns the new request with its PR number.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: pages/tools.ts imports this module before TAB_ARG is set
      },
      vendor: { type: "string", description: "Vendor name." },
      title: {
        type: "string",
        description: 'Short title, e.g. "HV11 lens panels for Hondo phase 2".',
      },
      requester: {
        type: "string",
        description: "Who is asking (a person's name).",
      },
      needBy: { type: "string", description: "Need-by date, yyyy-mm-dd." },
      project: { type: "string", description: "Cost center / project." },
      lines: {
        type: "array",
        items: {
          type: "object",
          properties: {
            part: { type: "string", description: "Part number." },
            desc: { type: "string", description: "Description." },
            qty: { type: "number", exclusiveMinimum: 0 },
            unit: {
              type: "number",
              minimum: 0,
              description: "Unit price, USD.",
            },
            unitCost: {
              type: "number",
              minimum: 0,
              description: "Same as unit.",
            },
          },
          required: ["qty"],
          additionalProperties: false,
        },
      },
      notes: { type: "string" },
    },
    required: ["vendor", "title", "requester", "needBy", "lines"],
    additionalProperties: false,
  },
  acts: true,
  kinds: [PO],
  async run(args, ctx) {
    const req = newRequestOf(args);
    const errs = validateRequest(req);
    if (Object.keys(errs).length)
      throw new Error(Object.values(errs).join("; "));
    const t = await writeTab(ctx, PO, args);
    const key = `${PO}/${t.id}`;
    return locked(key, async () => {
      await store.sync();
      const orders = await loadOrders(key);
      const created = createRequest(orders, req, nowIso());
      await store.set(key, [...orders, created], { origin: "tool" });
      return { tab: t.id, order: orderFull(created) };
    });
  },
};

const ordersSetStatus: PageTool = {
  name: "orders_set_status",
  description:
    "Moves a purchase request one step along pr → approved → po (issues a PO number) → received → closed, or rejects/cancels it (from pr, approved or po), as the page's buttons do. `id` is its PR or PO number; orders_get's `next` lists what's allowed. Returns the order.",
  inputSchema: {
    type: "object",
    properties: {
      get tab() {
        return TAB_ARG; // lazy: pages/tools.ts imports this module before TAB_ARG is set
      },
      id: { type: "string", description: "PR or PO number." },
      status: {
        type: "string",
        enum: ALL_STATUSES,
        description: "The new status.",
      },
    },
    required: ["id", "status"],
    additionalProperties: false,
  },
  acts: true,
  kinds: [PO],
  async run(args, ctx) {
    const status = parseOrderStatus(args.status);
    if (typeof args.id !== "string" || !args.id.trim())
      throw new Error("id (a PR or PO number) is required");
    const t = await writeTab(ctx, PO, args);
    const key = `${PO}/${t.id}`;
    return locked(key, async () => {
      await store.sync();
      const orders = await loadOrders(key);
      const o = findOrder(orders, args.id);
      if (o.status === status)
        return { tab: t.id, unchanged: true, order: orderFull(o) };
      const allowed = allowedNext(o.status);
      if (!allowed.includes(status))
        throw new Error(
          `${displayId(o)} is ${STATUS_LABEL[o.status]}; it can go to ${allowed.length ? allowed.map((s) => `${s} (${STATUS_LABEL[s]})`).join(" or ") : "nothing further"}, not ${status}.`,
        );
      const next =
        status === "rejected"
          ? reject(orders, o.key, nowIso())
          : advance(orders, o.key, nowIso());
      await store.set(key, next, { origin: "tool" });
      return {
        tab: t.id,
        order: orderFull(next.find((x) => x.key === o.key)!),
      };
    });
  },
};

export const ordersTools: PageTool[] = [
  ordersList,
  ordersGet,
  ordersCreate,
  ordersSetStatus,
];
