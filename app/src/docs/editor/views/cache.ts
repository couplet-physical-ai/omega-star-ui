// Shared async lookups (page titles, previews, entities): static paint and the live editor read the same entries,
// so a title resolved during first paint is there synchronously at takeover (no layout shift).
import { useEffect, useSyncExternalStore } from "react";

type Entry<T> = { state: "pending" } | { state: "done"; value: T } | { state: "error" };

const MAX = 2000;
const entries = new Map<string, Entry<unknown>>();
const listeners = new Map<string, Set<() => void>>();
const PENDING: Entry<never> = { state: "pending" };

function notify(key: string): void {
  for (const fn of listeners.get(key) ?? []) fn();
}

function set(key: string, e: Entry<unknown>): void {
  entries.delete(key);
  entries.set(key, e);
  if (entries.size > MAX) entries.delete(entries.keys().next().value as string);
  notify(key);
}

/** Starts `load` once per key; later callers share the result. */
export function prime<T>(key: string, load: () => Promise<T>): void {
  if (entries.has(key)) return;
  entries.set(key, PENDING);
  load().then(
    (value) => set(key, { state: "done", value }),
    () => set(key, { state: "error" }),
  );
}

export function peek<T>(key: string): Entry<T> | undefined {
  return entries.get(key) as Entry<T> | undefined;
}

export function invalidate(prefix: string): void {
  for (const key of [...entries.keys()]) if (key.startsWith(prefix)) {
    entries.delete(key);
    notify(key);
  }
}

function subscribe(key: string, fn: () => void): () => void {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(fn);
  return () => {
    set.delete(fn);
    if (!set.size) listeners.delete(key);
  };
}

/** The cached value for `key`, loading it with `load` when absent. `key` null = nothing to load. */
export function useLookup<T>(key: string | null, load: (() => Promise<T>) | null): Entry<T> | undefined {
  const read = () => (key ? (entries.get(key) as Entry<T> | undefined) : undefined);
  // Server rendering (golden HTML, exports) reads the same cache, so static markup matches a cold client.
  const entry = useSyncExternalStore((fn) => (key ? subscribe(key, fn) : () => {}), read, read);
  useEffect(() => {
    if (key && load && !entries.has(key)) prime(key, load);
  }, [key, load]);
  return entry;
}
