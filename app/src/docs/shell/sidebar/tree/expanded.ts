// Which pages are open in a space's tree, kept per space in localStorage so the tree looks the same after a restart.

import { useCallback, useEffect, useRef, useState } from "react";

const KEY = "omega-star.docs.tree-open.v1.";
/** Ids kept per space (the most recently opened win): a big space never fills the quota. */
const LIMIT = 4000;

export function loadExpanded(space: string): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(KEY + space) ?? "[]");
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveExpanded(space: string, open: ReadonlySet<string>) {
  try {
    localStorage.setItem(KEY + space, JSON.stringify([...open].slice(-LIMIT)));
  } catch {
    /* memory only */
  }
}

const without = (s: ReadonlySet<string>, id: string) => {
  const next = new Set(s);
  next.delete(id);
  return next;
};

export interface Expanded {
  open: ReadonlySet<string>;
  expand(ids: readonly string[]): void;
  collapse(id: string): void;
  toggle(id: string): void;
}

/** The open set for one space (the tree remounts per space); unchanged calls keep the same set, so nothing redraws. */
export function useExpanded(space: string): Expanded {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => loadExpanded(space));
  const loaded = useRef(open);
  useEffect(() => {
    if (open !== loaded.current) saveExpanded(space, open);
  }, [space, open]);
  const expand = useCallback((ids: readonly string[]) => setOpen((s) => (ids.every((id) => s.has(id)) ? s : new Set([...s, ...ids]))), []);
  const collapse = useCallback((id: string) => setOpen((s) => (s.has(id) ? without(s, id) : s)), []);
  const toggle = useCallback((id: string) => setOpen((s) => (s.has(id) ? without(s, id) : new Set([...s, id]))), []);
  return { open, expand, collapse, toggle };
}
