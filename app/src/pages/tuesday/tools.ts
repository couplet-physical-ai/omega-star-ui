// Page tools for Tuesday through Omegastar (My Tuesday, kind "tuesday.mine", and the Tuesday
// panel on record pages, kind "os.entity"): my items, my inbox, search, one item, a record's
// links; and the writes the page makes: status / owner / due, comments, marking a notification
// read, linking an item to a record, a new tracking item, unlinking. Writes are made as the
// signed-in person (Tuesday's "delegated" identity), as on the page. See docs/guides/tuesday.md.

import { data, uuidv7, type QueryParams } from "../../omega/data";
import { invalidateTuesday, isLinkable, LINK_SEGMENTS, linkPath, STATUSES, type LinkableKind } from "../../omega/tuesday";
import { optDay, oneOf, requireTuesdayWrites, send, tuesdayStatus } from "../ops/toolkit";
import type { PageTool, ToolContext } from "../toolTypes";

const kinds = ["tuesday.mine", "os.entity"];
const OBJECT_TYPES = ["node", "task"] as const;
const RELATIONS = ["tracks", "related", "blocks", "caused_by"] as const;
const LINKABLE = Object.keys(LINK_SEGMENTS) as LinkableKind[];

const ITEM_ID = { type: "integer", description: "The Tuesday item's id (object_id / id from tuesday_my_items or tuesday_search)." };
const OBJECT_TYPE = { type: "string", enum: [...OBJECT_TYPES], description: "node (an item or subitem, the default) or task." };
const RECORD_TYPE = { type: "string", enum: LINKABLE, description: "The Omegastar record's type (the ones Tuesday links to)." };
const RECORD_ID = { type: "string", description: "The record's id (record_search)." };

async function ready() {
  const st = await data.status();
  if (!st.signedIn) throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
  const t = await tuesdayStatus();
  if (!t?.enabled) throw new Error("Tuesday is not connected to this Omegastar server.");
  return t;
}

const get = <T = unknown>(path: string, q?: QueryParams) => data.query<T>(path, q, { maxAgeMs: 0 });

async function write<T = unknown>(ctx: ToolContext, method: "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  await ready();
  await requireTuesdayWrites();
  const out = await send<T>({ method, path, body }, ctx);
  invalidateTuesday(); // open pages read again
  return out;
}

function itemId(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0) throw new Error("id must be a Tuesday item id (a positive integer)");
  return n;
}

function record(args: Record<string, unknown>): { kind: LinkableKind; id: string } {
  const kind = args.type;
  if (typeof kind !== "string" || !isLinkable(kind)) throw new Error(`type must be one of ${LINKABLE.join(", ")}`);
  if (typeof args.id !== "string" || !args.id) throw new Error("id is required (the record's id)");
  return { kind, id: args.id };
}

const str = (v: unknown, name: string, required = false): string | undefined => {
  if (v === undefined || v === null || v === "") {
    if (required) throw new Error(`${name} is required`);
    return undefined;
  }
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v.trim();
};

export const tuesdayTools: PageTool[] = [
  {
    name: "tuesday_my_items",
    description:
      "My Tuesday (the page): the Tuesday items I own, with due dates and the Omegastar records each is linked to, plus Tuesday's status for this server (identity: delegated = writes allowed, service = read-only). Filters as the server takes them.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", description: "Only items with this status (not_started, in_progress, blocked, done)." },
        dueBefore: { type: "string", description: "Only items due before this day (YYYY-MM-DD)." },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds,
    async run(args) {
      const t = await ready();
      const q: QueryParams = {};
      if (typeof args.status === "string" && args.status) q.status = args.status;
      const due = optDay(args.dueBefore, "dueBefore");
      if (due) q.due_before = due;
      return { tuesday: t, ...(await get<Record<string, unknown>>("/tuesday/my-items", q)) };
    },
  },
  {
    name: "tuesday_inbox",
    description: "My Tuesday inbox (the page's Inbox): notifications with ids, read or not. Mark one read with tuesday_mark_read.",
    inputSchema: { type: "object", properties: { unreadOnly: { type: "boolean", description: "Only unread ones." } }, additionalProperties: false },
    acts: false,
    kinds,
    async run(args) {
      await ready();
      return get("/tuesday/notifications", args.unreadOnly === true ? { unread_only: true } : undefined);
    },
  },
  {
    name: "tuesday_search",
    description: "Search Tuesday as me (the Link existing picker): items, subitems and tasks by title. Returns their ids and kinds for tuesday_link / tuesday_item.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "2+ characters." },
        kinds: { type: "string", description: "Comma-separated: item, subitem, task (default all three)." },
      },
      required: ["q"],
      additionalProperties: false,
    },
    acts: false,
    kinds,
    async run(args) {
      const q = str(args.q, "q", true)!;
      if (q.length < 2) throw new Error("q needs 2+ characters");
      await ready();
      return get("/tuesday/search", { q, kinds: str(args.kinds, "kinds") || "item,subitem,task" });
    },
  },
  {
    name: "tuesday_item",
    description: "One Tuesday item: title, status, owner, due, description, the last comments and its links to Omegastar records.",
    inputSchema: { type: "object", properties: { objectType: OBJECT_TYPE, id: ITEM_ID }, required: ["id"], additionalProperties: false },
    acts: false,
    kinds,
    async run(args) {
      await ready();
      const kind = oneOf(args.objectType, "objectType", OBJECT_TYPES) ?? "node";
      return get(`/tuesday/items/${kind}/${itemId(args.id)}`);
    },
  },
  {
    name: "tuesday_links",
    description: "The Tuesday items linked to an Omegastar record (a record page's Tuesday panel; a site rolls up its assets, serials, commissionings, faults and NCRs), with each link's id and relation.",
    inputSchema: { type: "object", properties: { type: RECORD_TYPE, id: RECORD_ID }, required: ["type", "id"], additionalProperties: false },
    acts: false,
    kinds,
    async run(args) {
      await ready();
      const r = record(args);
      return get(linkPath(r.kind, r.id));
    },
  },
  {
    name: "tuesday_update",
    description: "Change a Tuesday item's status, owner or due date, as the page's controls do (as me; needs Tuesday's delegated identity). Pass only what changes.",
    inputSchema: {
      type: "object",
      properties: {
        id: ITEM_ID,
        status: { type: "string", enum: STATUSES, description: "not_started | in_progress | blocked | done" },
        owner: { type: "string", description: "The new owner's email." },
        due: { type: "string", description: "The due day, YYYY-MM-DD." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const patch: Record<string, string> = {};
      const status = oneOf(args.status, "status", STATUSES);
      if (status) patch.status = status;
      const owner = str(args.owner, "owner");
      if (owner) patch.owner_email = owner;
      const due = optDay(args.due, "due");
      if (due) patch.end_date = due;
      if (!Object.keys(patch).length) throw new Error("nothing to change: pass status, owner or due");
      return write(ctx, "PATCH", `/tuesday/items/node/${itemId(args.id)}`, patch);
    },
  },
  {
    name: "tuesday_comment",
    description: "Comment on a Tuesday item as me (the item panel's comment box). mentions: emails to notify.",
    inputSchema: {
      type: "object",
      properties: {
        objectType: OBJECT_TYPE,
        id: ITEM_ID,
        body: { type: "string", description: "The comment (markdown)." },
        mentions: { type: "array", items: { type: "string" }, description: "Emails to @mention." },
      },
      required: ["id", "body"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const body = str(args.body, "body", true)!;
      const kind = oneOf(args.objectType, "objectType", OBJECT_TYPES) ?? "node";
      const mentions = Array.isArray(args.mentions) ? args.mentions.filter((m): m is string => typeof m === "string") : [];
      return write(ctx, "POST", `/tuesday/items/${kind}/${itemId(args.id)}/comments`, { body, mentions });
    },
  },
  {
    name: "tuesday_mark_read",
    description: "Mark a notification in my Tuesday inbox read (id from tuesday_inbox).",
    inputSchema: { type: "object", properties: { id: { type: "integer", description: "The notification's id." } }, required: ["id"], additionalProperties: false },
    acts: true,
    kinds,
    async run(args, ctx) {
      return write(ctx, "POST", `/tuesday/notifications/${itemId(args.id)}/read`);
    },
  },
  {
    name: "tuesday_link",
    description: "Link an existing Tuesday item to an Omegastar record (a record page's Link existing). relation: tracks, related (default), blocks or caused_by.",
    inputSchema: {
      type: "object",
      properties: { type: RECORD_TYPE, id: RECORD_ID, item: ITEM_ID, objectType: OBJECT_TYPE, relation: { type: "string", enum: [...RELATIONS] } },
      required: ["type", "id", "item"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const r = record(args);
      const body = {
        id: uuidv7(),
        object_type: oneOf(args.objectType, "objectType", OBJECT_TYPES) ?? "node",
        object_id: itemId(args.item),
        relation: oneOf(args.relation, "relation", RELATIONS) ?? "related",
      };
      return write(ctx, "POST", linkPath(r.kind, r.id), body);
    },
  },
  {
    name: "tuesday_create_item",
    description:
      "Make a new Tuesday item that tracks an Omegastar record (a record page's Create item), linked with relation tracks. group: a Tuesday group id from GET /tuesday/boards (omegastar_query) or the server's default.",
    inputSchema: {
      type: "object",
      properties: {
        type: RECORD_TYPE,
        id: RECORD_ID,
        title: { type: "string" },
        description: { type: "string" },
        owner: { type: "string", description: "The owner's email." },
        status: { type: "string", enum: STATUSES },
        due: { type: "string", description: "YYYY-MM-DD." },
        group: { type: "integer", description: "The Tuesday group to put it in." },
      },
      required: ["type", "id", "title"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const r = record(args);
      const body: Record<string, unknown> = { id: uuidv7(), title: str(args.title, "title", true) };
      const description = str(args.description, "description");
      if (description) body.description = description;
      const owner = str(args.owner, "owner");
      if (owner) body.owner_email = owner;
      const status = oneOf(args.status, "status", STATUSES);
      if (status) body.status = status;
      const due = optDay(args.due, "due");
      if (due) body.end_date = due;
      if (args.group !== undefined) body.group_id = itemId(args.group);
      return write(ctx, "POST", linkPath(r.kind, r.id, "tuesday-item"), body);
    },
  },
  {
    name: "tuesday_unlink",
    description: "Remove a link between a Tuesday item and a record (the link's id from tuesday_links). The Tuesday item itself stays.",
    inputSchema: { type: "object", properties: { link: { type: "string", description: "The link's id." } }, required: ["link"], additionalProperties: false },
    acts: true,
    kinds,
    async run(args, ctx) {
      const link = str(args.link, "link", true)!;
      return write(ctx, "PATCH", `/tuesday-links/${encodeURIComponent(link)}`, { active: false });
    },
  },
];
