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
