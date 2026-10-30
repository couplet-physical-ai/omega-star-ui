// Which sections are on screen under each parent while customizing. A page skips children whose `when` doesn't
// match, so "move up" and "+ Add section here" count only the siblings a person can see.
import { useEffect } from "react";
import { formatAddress, parseAddress } from "../layout/address";
import type { Layout } from "../layout/types";
import { childList } from "./tree";

/** One spelling per parent (pages may percent-encode ids differently). */
const key = (parent: string) => {
  const a = parseAddress(parent);
  return a ? formatAddress(a) : parent;
};

const mounted = new Map<string, Map<string, number>>();

/** Marks `id` as shown under `parent` until the returned function runs (a split view may show it twice). */
export function markMounted(parent: string, id: string): () => void {
  const k = key(parent);
  const ids = mounted.get(k) ?? new Map<string, number>();
  mounted.set(k, ids);
  ids.set(id, (ids.get(id) ?? 0) + 1);
  return () => {
    const n = (ids.get(id) ?? 1) - 1;
    if (n > 0) ids.set(id, n);
    else ids.delete(id);
    if (!ids.size && mounted.get(k) === ids) mounted.delete(k);
  };
}

export function useMounted(parent: string | null, id: string, on: boolean): void {
  useEffect(() => (on && parent !== null ? markMounted(parent, id) : undefined), [parent, id, on]);
}

/** The sibling ids under `parent` in layout order: the ones on screen when any are, else every child. */
export function shownSiblingIds(layout: Layout, parent: string): string[] {
  const all = (childList(layout, parent) ?? []).map((n) => n.id);
  const on = mounted.get(key(parent));
  return on?.size ? all.filter((id) => on.has(id)) : all;
}
