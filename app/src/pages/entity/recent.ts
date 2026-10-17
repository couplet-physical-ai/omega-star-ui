// Records this person opened lately (newest first), for the finder's "Recently opened". Kept in
// localStorage on this machine only; ids and the words shown, nothing else.

import { useSyncExternalStore } from "react";
import type { EntityType } from "./kinds";

export interface RecentRecord {
  type: EntityType;
  id: string;
  title: string;
  code: string | null;
}

const KEY = "os.entity.recent";
const MAX = 8;
const subs = new Set<() => void>();
let cache: RecentRecord[] | null = null;

function read(): RecentRecord[] {
  if (cache) return cache;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    cache = Array.isArray(v) ? v.filter((r) => r && typeof r.id === "string" && typeof r.type === "string").slice(0, MAX) : [];
  } catch {
    cache = [];
  }
  return cache;
}

/** Remember an opened record (moves it to the front). */
export function noteRecent(r: RecentRecord) {
  const cur = read();
  if (cur[0]?.id === r.id && cur[0]?.title === r.title) return;
  cache = [r, ...cur.filter((x) => !(x.id === r.id && x.type === r.type))].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* storage full or blocked: the list just stays in memory */
  }
  for (const f of subs) f();
}

export const resetRecent = () => void ((cache = null), subs.forEach((f) => f()));

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

export const useRecent = () => useSyncExternalStore(subscribe, read);
