// Every Customize gesture as layout ops (CONTRACT §3.3): pure builders, plus the ops that undo a saved gesture.
import { pageAddress } from "../layout/address";
import type { AddedNode, Layout, LayoutNode, LayoutOp, NavNode, SettableValues } from "../layout/types";
import { childAddress, childList, findNode, humanize, nameOf, parentOf, type AnyNode } from "./tree";

export type Dir = -1 | 1;

/** What a node of this kind lets Customize do (§6.3): fields hide only, and required ones nothing. */
export interface Gestures {
  hide: boolean;
  rename: boolean;
  move: boolean;
}

export const isRequired = (node: { props?: Record<string, unknown> }): boolean => node.props?.required === true;

export function gesturesFor(kind: string, node: { props?: Record<string, unknown> }): Gestures {
  if (kind !== "field") return { hide: true, rename: true, move: true };
  return { hide: !isRequired(node), rename: false, move: false };
}

export const visibilityOp = (target: string, hide: boolean): LayoutOp => ({ op: hide ? "hide" : "show", target });

/** Nav rows are renamed by `label`, everything else by `title`; blank text renames nothing. */
export function renameOp(target: string, kind: string, text: string): LayoutOp | null {
  const t = text.trim();
  if (!t) return null;
  const values: SettableValues = kind === "nav" ? { label: t } : { title: t };
  return { op: "set", target, values };
}

/** One step up (before the previous sibling) or down (after the next) among `ids`, the siblings as shown. */
export function moveOp(target: string, ids: readonly string[], id: string, dir: Dir): LayoutOp | null {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  return dir < 0 ? { op: "move", target, before: ids[j] } : { op: "move", target, after: ids[j] };
}

/** A drop of `id` onto sibling `over` (its lower half = after it); null when nothing would change. */
export function dropOp(target: string, ids: readonly string[], id: string, over: string, after: boolean): LayoutOp | null {
  const i = ids.indexOf(id);
  const j = ids.indexOf(over);
  if (i < 0 || j < 0 || i === j || (after ? j === i - 1 : j === i + 1)) return null;
  return after ? { op: "move", target, after: over } : { op: "move", target, before: over };
}

/** "+ Add section": a new node under `parent`, before `before` (a sibling id) or last. Its kind is always explicit. */
export function addSectionOp(parent: string, node: LayoutNode, before?: string | null): LayoutOp {
  const added = { ...node, kind: node.kind ?? "section" } as AddedNode;
  return before ? { op: "add", parent, node: added, before } : { op: "add", parent, node: added };
}

/** "+ Add page": a nav row (id `id`) for page `page` in a space (`space:<id>`) or the global list (`global`), last. */
export function addNavOp(parent: string, page: string, id = page): LayoutOp {
  const node: NavNode = { id, page, hidden: false };
  return { op: "add", parent, node };
}

/** A fresh sibling id from `base` ("os-table", "os-table-2"…), valid as a node id. */
export function freshId(base: string, taken: readonly string[]): string {
  const stem = base.toLowerCase().replace(/[^a-z0-9._~-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 100) || "section";
  if (!taken.includes(stem)) return stem;
  let n = 2;
  while (taken.includes(`${stem}-${n}`)) n++;
  return `${stem}-${n}`;
}

// ---------- undo after a save: the inverse ops, worked out on the layout before the gesture ----------

/** Where an `add` put its node: a page under `page`, a nav row under a space or `global`, else a child of its kind. */
export function addedAddress(op: Extract<LayoutOp, { op: "add" }>): string {
  if (op.parent === "page") return pageAddress(op.node.id);
  if (op.parent === "space") return childAddress("space", "space", op.node.id);
  if (op.parent === "global" || !op.parent.startsWith("page:")) return childAddress(op.parent, "nav", op.node.id);
  return childAddress(op.parent, (op.node as LayoutNode).kind ?? "section", op.node.id);
}

/** A renamed value's previous word: its own, else what Customize showed (a nav row's page title, the id in words). */
function previous(layout: Layout, node: AnyNode | null, key: keyof SettableValues): unknown {
  const own = node ? (node as unknown as Record<string, unknown>)[key] : undefined;
  if (own !== undefined || !node) return own;
  if (key === "label" && "page" in node) return layout.pages[node.page]?.title ?? humanize(node.page);
  return key === "title" ? nameOf({ id: node.id }) : undefined;
}

function inverseSet(layout: Layout, op: Extract<LayoutOp, { op: "set" }>): LayoutOp | null {
  const node = findNode(layout, op.target);
  const values: Record<string, unknown> = {};
  for (const key of Object.keys(op.values) as (keyof SettableValues)[]) {
    const was = previous(layout, node, key);
    if (was !== undefined) values[key] = was;
  }
  return Object.keys(values).length ? { op: "set", target: op.target, values: values as SettableValues } : null;
}

function inverseMove(layout: Layout, target: string): LayoutOp | null {
  const parent = parentOf(target);
  const list = parent === null ? null : childList(layout, parent);
  const node = findNode(layout, target);
  if (!list || !node) return null;
  const i = list.indexOf(node);
  return i + 1 < list.length ? { op: "move", target, before: list[i + 1].id } : { op: "move", target, after: list[i - 1]?.id ?? node.id };
}

function inverseOf(layout: Layout, op: LayoutOp): LayoutOp | null {
  if (op.op === "hide" || op.op === "show") return visibilityOp(op.target, !!findNode(layout, op.target)?.hidden);
  if (op.op === "set") return inverseSet(layout, op);
  if (op.op === "move") return inverseMove(layout, op.target);
  if (op.op === "add") return { op: "remove", target: addedAddress(op) };
  return null;
}

/** The ops that put `layout` back after `ops` were applied to it, in reverse order. */
export function inverseOps(layout: Layout, ops: readonly LayoutOp[]): LayoutOp[] {
  return ops
    .map((op) => inverseOf(layout, op))
    .filter((op): op is LayoutOp => op !== null)
    .reverse();
}
