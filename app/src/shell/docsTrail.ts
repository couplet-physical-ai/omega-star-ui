// The stage bar's trail for Docs views: a Docs page says where it is (Docs › Space › parents › page) by setting its
// crumbs here, keyed by its tab; the bar reads them. Tiny on purpose: it ships in the shell, the rest of Docs doesn't.

import { useSyncExternalStore } from "react";
import type { PageRef } from "../omega";

export interface DocsCrumb {
  label: string;
  /** Where the crumb goes; none for the page in front. */
  to?: PageRef;
  /** A glyph before the label (an emoji or "lock" for a restricted page). */
  icon?: string | null;
}

const trails = new Map<string, DocsCrumb[]>();
const subs = new Set<() => void>();
let version = 0;

export function setDocsTrail(tabId: string, crumbs: DocsCrumb[] | null) {
  const cur = trails.get(tabId);
  if (crumbs && cur && JSON.stringify(cur) === JSON.stringify(crumbs)) return;
  if (crumbs) trails.set(tabId, crumbs);
  else if (!trails.delete(tabId)) return;
  version++;
  for (const f of subs) f();
}

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

/** The crumbs a Docs tab set (after "Docs"), or null. */
export function useDocsTrail(tabId: string | null): DocsCrumb[] | null {
  useSyncExternalStore(subscribe, () => version);
  return tabId ? (trails.get(tabId) ?? null) : null;
}

// ---------- Back and Forward across Docs' views (one history per space; the address bar never grows one) ----------

interface History {
  stack: PageRef[];
  at: number;
}

const histories = new Map<string, History>();
let moving: PageRef | null = null;
const MAX_HISTORY = 50;

const sameRef = (a: PageRef | undefined, b: PageRef) =>
  !!a && a.kind === b.kind && (a.params?.pg ?? a.params?.ds ?? a.params?.q ?? "") === (b.params?.pg ?? b.params?.ds ?? b.params?.q ?? "") && a.params?.ds === b.params?.ds;

/** The Docs view now in front of `space` (Stage calls it): a new step unless it is where Back/Forward just went. */
export function noteDocsView(space: string, ref: PageRef) {
  const h = histories.get(space) ?? { stack: [], at: -1 };
  histories.set(space, h);
  if (moving && sameRef(moving, ref)) {
    moving = null;
    return bump();
  }
  moving = null;
  if (sameRef(h.stack[h.at], ref)) {
    h.stack[h.at] = ref;
    return;
  }
  h.stack = [...h.stack.slice(0, h.at + 1), ref].slice(-MAX_HISTORY);
  h.at = h.stack.length - 1;
  bump();
}

function bump() {
  version++;
  for (const f of subs) f();
}

/** Where Back (-1) or Forward (+1) goes from `space`, or null. */
export function docsStep(space: string, dir: -1 | 1): PageRef | null {
  const h = histories.get(space);
  const ref = h?.stack[h.at + dir];
  return ref ?? null;
}

/** Take the step: returns the view to open (the caller opens it), or null. */
export function takeDocsStep(space: string, dir: -1 | 1): PageRef | null {
  const h = histories.get(space);
  const ref = docsStep(space, dir);
  if (!h || !ref) return null;
  h.at += dir;
  moving = ref;
  bump();
  return ref;
}

/** Re-render on history changes. */
export function useDocsHistory(space: string): { back: boolean; forward: boolean } {
  useSyncExternalStore(subscribe, () => version);
  return { back: !!docsStep(space, -1), forward: !!docsStep(space, 1) };
}

/** Tests. */
export const resetDocsHistory = () => histories.clear();
