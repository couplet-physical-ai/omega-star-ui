// Reading the resolved layout by address for Customize: the node a chrome stands for, its siblings, its parent.
import { formatAddress, parentAddress, parseAddress } from "../layout/address";
import type { Layout, LayoutNode, NavNode, SpaceNode } from "../layout/types";

/** What a layout node looks like to Customize: any node with an id (spaces and nav rows included). */
export type AnyNode = (LayoutNode | NavNode | SpaceNode) & { id: string; hidden?: boolean };

/** The children of the node at `address` (a page's sections, a section's tabs, a space's nav), or null. */
export function childList(layout: Layout, address: string): AnyNode[] | null {
  if (address === "global") return layout.global;
  if (address === "space") return layout.spaces;
  const a = parseAddress(address);
  if (!a || a.path.length === 0) return null;
  const [head, ...rest] = a.path;
  if (a.root === "space") {
    const sp = layout.spaces.find((s) => s.id === head.id);
    return rest.length === 0 ? (sp?.nav ?? null) : null;
  }
  if (a.root !== "page") return null;
  let nodes: LayoutNode[] | undefined = layout.pages[head.id]?.sections;
  for (const seg of rest) nodes = nodes?.find((n) => n.id === seg.id)?.children;
  return nodes ?? null;
}

/** The address of the list a node sits in: `page:x/section:y` → `page:x`; `space:a` → `space`; `global/nav:b` → `global`. */
export function parentOf(address: string): string | null {
  const a = parseAddress(address);
  if (!a || a.path.length === 0) return null;
  if (a.root === "space" && a.path.length === 1) return "space";
  const up = parentAddress(a);
  return up ? formatAddress(up) : null;
}

/** The node at `address`, or null when the layout has none there. */
export function findNode(layout: Layout, address: string): AnyNode | null {
  const parent = parentOf(address);
  const id = parseAddress(address)?.path.at(-1)?.id;
  if (parent === null || id === undefined) return null;
  return childList(layout, parent)?.find((n) => n.id === id) ?? null;
}

/** A child's address under `parent`: `page:x` + section `y` → `page:x/section:y`. */
export function childAddress(parent: string, kind: string, id: string): string {
  const seg = `${kind}:${encodeURIComponent(id)}`;
  return parent === "space" ? seg : `${parent}/${seg}`;
}

/** `type-part-revision` → "Type part revision": a readable name for a node with no title of its own. */
export function humanize(id: string): string {
  const tail = id.split(/[/:]/).filter(Boolean).at(-1) ?? id;
  const words = tail.replace(/^\.\//, "").replace(/[._~-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : id;
}

/** What Customize calls a node: its title (or nav label), else its id in words. */
export function nameOf(node: Partial<AnyNode> & { id: string }): string {
  const own = ("title" in node && node.title) || ("label" in node && node.label);
  return typeof own === "string" && own ? own : humanize(node.id);
}

/** The kind a node's chrome edits: a section child's own `kind`, else `section`. */
export const kindOf = (node: LayoutNode): string => node.kind ?? "section";

/** The page an address is on (`page:x/section:y` → `x`), or "" off a page. */
export const pageIdOf = (address: string): string => {
  const a = parseAddress(address);
  return a?.root === "page" ? (a.path[0]?.id ?? "") : "";
};
