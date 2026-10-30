// owned by T-08
// The layout hooks pages and the shell use (CONTRACT §6.1). Base-only for now: T-08 swaps in the store.
import { useMemo } from "react";
import type { PlatformMe } from "../types";
import { parseAddress } from "./address";
import { builtinBase } from "./base";
import type { Layout, LayoutNode, NavNode, PageNode, SpaceNode } from "./types";

/** The resolved layout this window renders, outside React (page tools, the palette). */
export function currentLayout(): Layout {
  return builtinBase();
}

export function useLayout(): Layout {
  return currentLayout();
}

export interface VisibleNav {
  global: NavNode[];
  /** Visible spaces, each with only its visible nav entries. */
  spaces: SpaceNode[];
}

export function visibleNav(layout: Layout): VisibleNav {
  const shown = (n: NavNode[]) => n.filter((e) => !e.hidden);
  return {
    global: shown(layout.global),
    spaces: layout.spaces.filter((s) => !s.hidden).map((s) => ({ ...s, nav: shown(s.nav) })),
  };
}

export function useNav(): VisibleNav {
  const layout = useLayout();
  return useMemo(() => visibleNav(layout), [layout]);
}

export function usePageNode(kind: string): PageNode | null {
  return useLayout().pages[kind] ?? null;
}

/** The children of the node at a `page:…` address (a page's sections, a section's tabs or columns). */
export function childrenAt(layout: Layout, address: string): LayoutNode[] | null {
  const addr = parseAddress(address);
  if (!addr || addr.root !== "page" || addr.path.length === 0) return null;
  const [page, ...rest] = addr.path;
  let nodes: LayoutNode[] | undefined = layout.pages[page.id]?.sections;
  for (const seg of rest) nodes = nodes?.find((n) => n.id === seg.id)?.children;
  return nodes ?? null;
}

/** The visible children at `address`, in layout order. */
export function useSections(address: string): LayoutNode[] {
  const layout = useLayout();
  return useMemo(() => (childrenAt(layout, address) ?? []).filter((n) => !n.hidden), [layout, address]);
}

/** A page's own list (tabs, columns) arranged by the layout: its order, hidden ones dropped, titles
 *  overridden; entries the layout doesn't mention follow in their own order. */
export function arrange<T extends { id: string; title?: string }>(defaults: readonly T[], nodes: readonly LayoutNode[] | null): T[] {
  if (!nodes || nodes.length === 0) return [...defaults];
  const byId = new Map(defaults.map((d) => [d.id, d]));
  const out: T[] = [];
  for (const n of nodes) {
    const d = byId.get(n.id);
    if (!d) continue;
    byId.delete(n.id);
    if (!n.hidden) out.push(n.title === undefined ? d : { ...d, title: n.title });
  }
  return [...out, ...defaults.filter((d) => byId.has(d.id))];
}

export function useTabs<T extends { id: string; title?: string }>(address: string, defaults: readonly T[]): T[] {
  const layout = useLayout();
  return useMemo(() => arrange(defaults, childrenAt(layout, address)), [layout, address, defaults]);
}

export function useColumns<T extends { id: string; title?: string }>(address: string, defaults: readonly T[]): T[] {
  const layout = useLayout();
  return useMemo(() => arrange(defaults, childrenAt(layout, address)), [layout, address, defaults]);
}

/** Who the caller is to the platform (`GET /platform/me`); null until known or when signed out. */
export function useMe(): PlatformMe | null {
  return null;
}
