// owned by T-08
// The layout hooks pages and the shell use (CONTRACT §6.1), over the layout store (./store.ts).
import { useMemo, useSyncExternalStore } from "react";
import { customizeState, useCustomizing } from "../customize/state";
import type { PlatformMe } from "../types";
import { parseAddress } from "./address";
import { currentMe, layoutStore, subscribeLayout, subscribeMe, type LayoutSnapshot, type StagedChange } from "./store";
import type { Layout, LayoutNode, NavNode, PageNode, SpaceNode } from "./types";

/** The resolved layout this window renders, outside React (page tools, the palette). */
export function currentLayout(): Layout {
  return layoutStore.snapshot().layout;
}

export function useLayout(): Layout {
  return useSyncExternalStore(subscribeLayout, currentLayout, currentLayout);
}

const snapshot = () => layoutStore.snapshot();
const stagedNow = () => layoutStore.snapshot().staged;

/** Someone else's layout changes waiting for Update (the update prompt), or null. */
export function useStagedLayout(): StagedChange | null {
  return useSyncExternalStore(subscribeLayout, stagedNow, stagedNow);
}

/** Whether Customize may list a hidden node: not one an admin's overlay locked while I edit my own layout (CONTRACT §2). */
export const listedWhenHidden = (node: { locked?: boolean }): boolean => !node.locked || customizeState().target.kind !== "me";

/** The layout with where it came from (server, cache, base), its warnings and unsaved local ops (Settings › Layout). */
export function useLayoutSnapshot(): LayoutSnapshot {
  return useSyncExternalStore(subscribeLayout, snapshot, snapshot);
}

export interface VisibleNav {
  global: NavNode[];
  /** Visible spaces, each with only its visible nav entries. */
  spaces: SpaceNode[];
}

/** A row shows when its page is in the layout and neither it nor that page is hidden. */
export const navShown = (layout: Layout, e: NavNode): boolean => !e.hidden && !!layout.pages[e.page] && !layout.pages[e.page].hidden;

export function visibleNav(layout: Layout): VisibleNav {
  const shown = (n: NavNode[]) => n.filter((e) => navShown(layout, e));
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

/** A page's own list (tabs, columns) arranged by the layout: its order, hidden ones dropped (kept with
 *  `hidden: true` when `keepHidden`, i.e. while customizing), titles overridden; unmentioned entries follow. */
export function arrange<T extends { id: string; title?: string }>(defaults: readonly T[], nodes: readonly LayoutNode[] | null, keepHidden = false): T[] {
  if (!nodes || nodes.length === 0) return [...defaults];
  const byId = new Map(defaults.map((d) => [d.id, d]));
  const out: T[] = [];
  for (const n of nodes) {
    const d = byId.get(n.id);
    if (!d) continue;
    byId.delete(n.id);
    const item = n.title === undefined ? d : { ...d, title: n.title };
    if (!n.hidden) out.push(item);
    else if (keepHidden && listedWhenHidden(n)) out.push({ ...item, hidden: true });
  }
  return [...out, ...defaults.filter((d) => byId.has(d.id))];
}

export function useTabs<T extends { id: string; title?: string }>(address: string, defaults: readonly T[]): T[] {
  const layout = useLayout();
  const customizing = useCustomizing();
  return useMemo(() => arrange(defaults, childrenAt(layout, address), customizing), [layout, address, defaults, customizing]);
}

export function useColumns<T extends { id: string; title?: string }>(address: string, defaults: readonly T[]): T[] {
  const layout = useLayout();
  const customizing = useCustomizing();
  return useMemo(() => arrange(defaults, childrenAt(layout, address), customizing), [layout, address, defaults, customizing]);
}

/** Who the caller is to the platform (`GET /platform/me`); null until known or when signed out. */
export function useMe(): PlatformMe | null {
  return useSyncExternalStore(subscribeMe, currentMe, currentMe);
}
