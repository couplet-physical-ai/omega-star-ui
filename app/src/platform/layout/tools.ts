// owned by T-08
// The layout's page tools (CONTRACT §6.6). layout_get and layout_apply_ops are T-08's; layout_customize is T-19's.
import type { PageTool } from "../../pages/toolTypes";
import { finish, sessionView } from "../customize/session";
import { customizeState, customizeTargetOf, layoutTargetOf, startCustomize } from "../customize/state";
import { currentLayout } from "./hooks";
import { layoutStore, saveOps, type LayoutTarget } from "./store";
import type { LayoutOp } from "./types";

const OPS: ReadonlySet<string> = new Set(["hide", "show", "set", "move", "add", "remove"]);
const SLUG = /^[a-z0-9][a-z0-9-]{1,63}$/;
/** One call's ops at most (the server compacts a person overlay past 200). */
export const MAX_TOOL_OPS = 200;

/** The tool's `target`: "me" (default), "org", or an overlay slug. */
export function toolTarget(v: unknown): LayoutTarget {
  if (v === undefined || v === null || v === "" || v === "me") return "me";
  if (typeof v === "string" && (v === "org" || SLUG.test(v))) return v;
  throw new Error(`target must be "me", "org" or an overlay slug (lowercase letters, digits and dashes), not ${JSON.stringify(v)}`);
}

/** The tool's `ops`, checked for shape only (the server checks the rest, as for any write). */
export function toolOps(v: unknown): LayoutOp[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error("ops must be a non-empty array of layout ops");
  if (v.length > MAX_TOOL_OPS) throw new Error(`at most ${MAX_TOOL_OPS} ops per call`);
  v.forEach((op, i) => {
    const name = typeof op === "object" && op !== null ? (op as { op?: unknown }).op : undefined;
    if (typeof name !== "string" || !OPS.has(name)) throw new Error(`ops[${i}]: op must be one of ${[...OPS].join(", ")}`);
  });
  return v as LayoutOp[];
}

/** Saves the ops to the target, then answers with the new layout and the warnings that target's ops raised. */
async function applyOps(args: Record<string, unknown>) {
  const target = toolTarget(args.target);
  const ops = toolOps(args.ops);
  const result = await saveOps(target, ops, typeof args.note === "string" ? args.note : undefined);
  const snap = layoutStore.snapshot();
  const slug = target === "me" ? (snap.inputs?.overlays.find((o) => o.scope === "person")?.slug ?? result.overlay.slug) : target;
  return { target, overlay: result.overlay.slug, revision: result.revision, layout: currentLayout(), warnings: snap.warnings.filter((w) => w.overlay === slug) };
}

/** layout_customize: on starts (or retargets) Customize; off saves what waits, then leaves it, unless the save fails. */
async function customize(args: Record<string, unknown>) {
  if (typeof args.on !== "boolean") throw new Error("on must be true (start Customize) or false (finish it)");
  if (args.on) startCustomize(customizeTargetOf(toolTarget(args.target)));
  else if (customizeState().active && !(await finish())) {
    const e = sessionView().error;
    throw new Error(`Customize stayed on: the last changes weren't saved (${e?.message ?? "unknown error"}).${e?.hint ? ` ${e.hint}` : ""}`);
  }
  const s = customizeState();
  return { on: s.active, target: layoutTargetOf(s.target) };
}

export const layoutTools: PageTool[] = [
  {
    name: "layout_get",
    description:
      "The layout Omega Star is showing (omegastar-layout/1): spaces with their nav entries, global entries, and each page's sections, with ids, titles and hidden flags. Addresses for layout ops are built from these ids (space:<id>/nav:<id>, page:<kind>/section:<id>).",
    inputSchema: { type: "object", properties: {} },
    acts: false,
    kinds: ["settings"],
    run: async () => {
      const snap = layoutStore.snapshot();
      return { layout: currentLayout(), warnings: snap.warnings, source: snap.source, pending: snap.pending };
    },
  },
  {
    name: "layout_apply_ops",
    description:
      "Apply layout ops (omegastar-layout-ops/1: hide, show, set (rename: title/label, icon, color), move, add, remove) to your own layout (target \"me\", the default), the org layout (\"org\", admins) or an overlay you own (its slug). Saves them, then returns the new layout and the warnings those ops raised (a skipped op names its missing target). Read layout_get first for addresses.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "\"me\" (default), \"org\", or an overlay slug" },
        ops: { type: "array", items: { type: "object" }, description: "Layout ops in order" },
        note: { type: "string", description: "Why, for the overlay's history (optional)" },
      },
      required: ["ops"],
    },
    acts: true,
    kinds: ["settings"],
    run: applyOps,
  },
  {
    name: "layout_customize",
    description:
      "Turn Customize mode on or off in this window, editing your own layout (default), the org layout (admins) or an overlay you own. The person then drags, hides and renames in place.",
    inputSchema: {
      type: "object",
      properties: {
        on: { type: "boolean", description: "true to start, false to finish" },
        target: { type: "string", description: "\"me\" (default), \"org\", or an overlay slug" },
      },
      required: ["on"],
    },
    acts: true,
    kinds: ["settings"],
    run: customize,
  },
];
