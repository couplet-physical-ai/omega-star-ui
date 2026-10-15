// Page tools for canvases (kind "canvas"): read and change a board the way Copper's MCP
// canvas_read / canvas_apply do. A board is a Yjs document kept as an update log in the store
// (./canvasHost.ts); editing that headlessly isn't practical, so both go through the open
// canvas: CanvasPage.tsx exposes "canvas_read" / "canvas_apply" (once the board has
// initialised), which call `copperCanvas.read(opts)` / `copperCanvas.apply({ops, as})` in its
// frame. The page's own update path then saves the change to the store.

import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import { omega } from "../../omega";
import { canvasStorage, docOfTab } from "./storage";

/** copperCanvas answers JSON text (it's made for WKWebView's evaluateJavaScript). */
function json(v: unknown): unknown {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return { text: v };
  }
}

const KIND = "canvas";
const kinds = [KIND];

export const SHAPE_TYPES = ["sticky", "text", "frame", "arrow", "image", "link", "checklist"];
export const OPS = ["add", "update", "move", "resize", "delete", "connect", "clear"];
const MAX_OPS = 500;

/** Keys of an op that aren't shape props (the flat `{op:"add", type:"sticky", x, …}` shorthand). */
const OP_KEYS = new Set(["op", "id", "shape", "patch", "props", "dx", "dy", "confirm"]);

/**
 * Checks the ops and turns the flat shorthand into copperCanvas.apply's shape:
 * {op:"add", type, …} → {op:"add", shape:{type, …}}; {op:"update", id, text, …} → {op:"update", id, patch:{…}}.
 * Refuses `clear` without confirm:true (as Copper does).
 */
export function normalizeOps(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw) || !raw.length) throw new Error("ops must be a non-empty array of operations");
  if (raw.length > MAX_OPS) throw new Error(`at most ${MAX_OPS} ops per call (got ${raw.length})`);
  return raw.map((o, i) => {
    if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error(`ops[${i}] must be an object like {op: "add", …}`);
    const op = { ...(o as Record<string, unknown>) };
    if (!OPS.includes(op.op as string)) throw new Error(`ops[${i}].op must be one of ${OPS.join(", ")} (got ${JSON.stringify(op.op ?? null)})`);
    const rest = () => Object.fromEntries(Object.entries(op).filter(([k]) => !OP_KEYS.has(k)));
    if (op.op === "add" && op.shape === undefined && typeof op.type === "string") {
      const shape: Record<string, unknown> = rest();
      if (typeof op.id === "string") shape.id = op.id;
      return { op: "add", shape };
    }
    if (op.op === "update" && op.patch === undefined && op.props === undefined) {
      const patch = rest();
      if (Object.keys(patch).length) return { op: "update", id: op.id, patch };
    }
    if (op.op === "clear" && op.confirm !== true) throw new Error(`ops[${i}]: clear wipes the whole board; pass confirm:true only when the user asked for that`);
    return op;
  });
}

/** Who the board shows as the writer. */
export function actor(ctx: ToolContext) {
  const c = ctx.caller;
  return c?.id && c.name ? { id: c.id, name: c.name } : { id: "agent", name: "Agent" };
}

function optStr(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

const PROP = (type: string, description: string) => ({ type, description });

const SHAPE_PROPS = {
  type: { type: "string", enum: SHAPE_TYPES, description: "The kind of shape (add only)." },
  id: PROP("string", "Your own id for a new shape (1–64 of A–Z a–z 0–9 _ - : .), e.g. \"n1\", to connect it later in the same call."),
  x: PROP("number", "Left edge, board units. Omit x and y to place it in free space near the view."),
  y: PROP("number", "Top edge, board units (y grows down)."),
  w: PROP("number", "Width, board units."),
  h: PROP("number", "Height, board units."),
  color: PROP("string", "yellow, pink, blue, green, purple, gray, white or a #hex colour."),
  text: PROP("string", "A sticky's or text's words (markdown)."),
  title: PROP("string", "A frame's, link's or checklist's title."),
  label: PROP("string", "An arrow's label."),
  url: PROP("string", "A link's URL."),
  live: PROP("boolean", "A link shown as the live site (an http(s) url)."),
  src: PROP("string", "An image's https: or data:image URL."),
  fontSize: PROP("number", "Text size, 6–240."),
  align: { type: "string", enum: ["left", "center", "right"], description: "Text alignment." },
  from: { description: "An arrow's start: a shape id, {ref, side?} or {x, y}." },
  to: { description: "An arrow's end: a shape id, {ref, side?} or {x, y}." },
  columns: { type: "array", items: { type: "string" }, description: "A checklist's columns, e.g. [\"Yes\", \"No\"] (1–4)." },
  rows: { type: "array", items: { type: "string" }, description: "A checklist's rows (≤ 60)." },
  picks: { type: "object", description: "A checklist's picks by row label, e.g. {\"Ann\": \"Yes\"}; null clears one." },
};

const SIDE = { type: "string", enum: ["top", "right", "bottom", "left"] };

export const canvasTools: PageTool[] = [
  {
    name: "easel_list",
    description:
      "The easels (canvas documents) on this machine: {easels: [{id, name, createdAt, updatedAt, tabs: [tab ids showing it]}]}. Make one with omega_easel_new, rename with omega_easel_rename, draw with canvas_apply; easel_delete forgets one.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    acts: false,
    kinds,
    async run(_args, ctx) {
      const s = await ctx.session();
      const showing = new Map<string, string[]>();
      for (const t of Object.values(s.tabsById)) {
        if (t.page.kind !== KIND) continue;
        const d = docOfTab(t);
        showing.set(d, [...(showing.get(d) ?? []), t.id]);
      }
      const easels = (await canvasStorage().list()).map((e) => ({ ...e, tabs: showing.get(e.id) ?? [] }));
      return { easels };
    },
  },
  {
    name: "easel_delete",
    description: "Delete an easel: closes every tab showing it and forgets the document. Only when the user asked for that.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "The easel id (from easel_list; a canvas tab's params.doc)." } },
      required: ["id"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const id = optStr(args.id, "id");
      if (!id) throw new Error("pass id: the easel to delete (see easel_list)");
      const s = await ctx.session();
      const tabs = Object.values(s.tabsById).filter((t) => t.page.kind === KIND && docOfTab(t) === id);
      for (const t of tabs) await omega.call("tab_close", { id: t.id });
      await canvasStorage().remove(id);
      return { deleted: id, closedTabs: tabs.map((t) => t.id) };
    },
  },
  {
    name: "canvas_read",
    description:
      "Reads a canvas board: {tab, canvas, viewport, shapes: [{id, type, x, y, w, h, color, text|title|label|url, by}], agents, selection}. " +
      "Coordinates are board units: x grows right, y grows down, (0,0) is arbitrary; x, y is a shape's top-left. Texts are cut at 500 characters unless full is true. " +
      "Read before you write, and reuse the ids it gives.",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        full: { type: "boolean", description: "Whole texts instead of the first 500 characters." },
        inView: { type: "boolean", description: "Only the shapes in the visible part of the board." },
        ids: { type: "array", items: { type: "string" }, description: "Only these shapes." },
        types: { type: "array", items: { type: "string", enum: SHAPE_TYPES }, description: "Only shapes of these types." },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds,
    async run(args, ctx) {
      const tab = await ctx.ensureTab(KIND, optStr(args.tab, "tab"));
      const opts: Record<string, unknown> = {};
      for (const k of ["full", "inView", "ids", "types"]) if (args[k] !== undefined) opts[k] = args[k];
      const r = json(await ctx.call(tab.id, "canvas_read", opts)) as Record<string, unknown>;
      return { tab: tab.id, ...r };
    },
  },
  {
    name: "canvas_apply",
    description:
      "Changes a canvas board in one transaction (opens a canvas tab if none is open) and returns {tab, applied, ids, errors}. Ops: " +
      "{op:'add', shape:{type, id?, x?, y?, w?, h?, color?, text|title|url|label?, from?/to? (arrows)}} — omit x/y to place it in free space near the view; " +
      "{op:'update', id, patch:{…}}; {op:'move', id, dx, dy}; {op:'resize', id, w, h}; {op:'delete', id}; {op:'connect', from:id, to:id, label?} (an arrow); " +
      "{op:'clear', confirm:true} only when the user explicitly asked to wipe the board. Coordinates are board units (x right, y down). " +
      "canvas_read first: reuse its ids, place new shapes beside existing ones, and change a shape with update/move/resize instead of re-adding it.",
    inputSchema: {
      type: "object",
      properties: {
        tab: TAB_ARG,
        ops: {
          type: "array",
          description: "The operations, applied in order in one transaction (at most 500).",
          items: {
            type: "object",
            properties: {
              op: { type: "string", enum: OPS },
              id: PROP("string", "The shape to update, move, resize or delete; for connect, your own id for the new arrow."),
              shape: {
                type: "object",
                description: "add: the new shape.",
                properties: SHAPE_PROPS,
                required: ["type"],
              },
              patch: {
                type: "object",
                description: "update: the props to change (any shape prop but type and id).",
                properties: Object.fromEntries(Object.entries(SHAPE_PROPS).filter(([k]) => k !== "type" && k !== "id")),
              },
              dx: PROP("number", "move: how far right, board units."),
              dy: PROP("number", "move: how far down, board units."),
              w: PROP("number", "resize: the new width."),
              h: PROP("number", "resize: the new height."),
              from: PROP("string", "connect: the shape the arrow starts at."),
              to: PROP("string", "connect: the shape the arrow ends at."),
              fromSide: SIDE,
              toSide: SIDE,
              label: PROP("string", "connect: the arrow's label."),
              color: PROP("string", "connect: the arrow's colour."),
              confirm: PROP("boolean", "clear: must be true."),
            },
            required: ["op"],
          },
        },
      },
      required: ["ops"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const ops = normalizeOps(args.ops);
      const tab = await ctx.ensureTab(KIND, optStr(args.tab, "tab"));
      const r = json(await ctx.call(tab.id, "canvas_apply", { ops, as: actor(ctx) })) as { applied?: number; ids?: unknown[]; errors?: unknown[] };
      return { tab: tab.id, applied: r?.applied ?? 0, ids: r?.ids ?? [], errors: r?.errors ?? [] };
    },
  },
];
