// useQuery: on-demand server data (serials, genealogy, history, search…) with
// stale-while-revalidate. Answers are cached per URL for the window's life, so a page shows
// its last answer at once and refreshes when a delta touches a type the answer depends on.

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { normPath, queryString, toOsError, type OsError } from "./backend";
import { data } from "./client";
import { mirror } from "./mirror";
import type { QueryParams } from "./types";

export interface QueryState<T> {
  data: T | undefined;
  /** Fetching (first time or revalidating). */
  loading: boolean;
  error: OsError | null;
  /** Showing an older answer while a newer one is fetched (or after its types changed). */
  stale: boolean;
}

export interface UseQueryOpts {
  /** Types whose changes invalidate this answer (default: the path's first segment, e.g. serials). */
  types?: string[];
  /** Re-fetch on mount when the cached answer is older than this (default 60 s). */
  maxAgeMs?: number;
  /** false: do nothing (e.g. until an id is known). */
  enabled?: boolean;
  /** Re-fetch every this many ms while mounted (a live read no delta follows); 0 or unset: never. */
  refreshMs?: number;
}

type Fn = () => void;
const IDLE: QueryState<never> = Object.freeze({ data: undefined, loading: false, error: null, stale: false });
const MAX_ENTRIES = 300;
const DEFAULT_MAX_AGE = 60_000;

class Entry {
  state: QueryState<unknown> = { ...IDLE, loading: true };
  at = 0;
  /** The type versions the cached answer was fetched at. */
  token = "";
  inflight: { token: string; p: Promise<void> } | null = null;
  subs = new Set<Fn>();
  set(patch: Partial<QueryState<unknown>>) {
    this.state = { ...this.state, ...patch };
    this.subs.forEach((f) => f());
  }
  subscribe = (fn: Fn) => {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  };
}

const entries = new Map<string, Entry>();

function entryFor(key: string): Entry {
  let e = entries.get(key);
  if (e) {
    entries.delete(key); // re-insert: Map order doubles as LRU order
    entries.set(key, e);
    return e;
  }
  entries.set(key, (e = new Entry()));
  if (entries.size > MAX_ENTRIES) evict();
  return e;
}

function evict() {
  for (const [k, e] of entries) {
    if (entries.size <= MAX_ENTRIES) return;
    if (!e.subs.size && !e.inflight) entries.delete(k);
  }
}

/** "/serials/abc/history" → "serials". */
export const typeOfPath = (path: string) => (normPath(path).split(/[/?]/)[1] ?? "").replace(/-/g, "_");

const tokenOf = (types: string[]) => types.map((t) => mirror.version(t)).join(".");

function revalidate(e: Entry, path: string, q: QueryParams | undefined, token: string) {
  if (e.inflight?.token === token) return;
  e.set({ loading: true, stale: e.state.data !== undefined });
  const p = data.query(path, q).then(
    (d) => void (e.inflight?.p === p && ((e.token = token), (e.at = Date.now()), e.set({ data: d, error: null, loading: false, stale: false }))),
    (err) => void (e.inflight?.p === p && e.set({ error: toOsError(err), loading: false })),
  );
  const done = () => void (e.inflight?.p === p && (e.inflight = null));
  e.inflight = { token, p };
  void p.then(done);
}

/** Whether a cached answer needs fetching: never fetched, its types moved on, or too old. */
const needsFetch = (e: Entry, token: string, maxAge: number) => !e.at || e.token !== token || Date.now() - e.at > maxAge;

/**
 * GET `path` (relative to /api/v1) and keep it fresh. Returns the cached answer at once
 * ({stale: true} while revalidating) and re-fetches when a delta touches `types`.
 */
export function useQuery<T = unknown>(path: string | null, q?: QueryParams, opts: UseQueryOpts = {}): QueryState<T> {
  const enabled = opts.enabled !== false && path !== null;
  const qs = queryString(q);
  const key = enabled ? normPath(path!) + qs : null;
  const types = opts.types ?? (path ? [typeOfPath(path)] : []);
  const typesKey = types.join(",");
  const entry = useMemo(() => (key ? entryFor(key) : null), [key]);

  const subTypes = useMemo(() => (fn: Fn) => {
    mirror.start();
    const offs = typesKey.split(",").filter(Boolean).map((t) => mirror.subscribe(t, fn));
    return () => offs.forEach((o) => o());
  }, [typesKey]);
  const token = useSyncExternalStore(subTypes, () => tokenOf(typesKey ? typesKey.split(",") : []));
  const state = useSyncExternalStore(entry?.subscribe ?? noSub, () => entry?.state ?? IDLE);

  useEffect(() => {
    if (entry && needsFetch(entry, token, opts.maxAgeMs ?? DEFAULT_MAX_AGE)) revalidate(entry, path!, q, token);
    // q is captured by its string form (qs).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry, token, qs]);

  const every = opts.refreshMs ?? 0;
  useEffect(() => {
    if (!entry || !every) return;
    // Turning on again (a tab shown again) fetches at once when the answer is older than one period.
    if (needsFetch(entry, token, every)) revalidate(entry, path!, q, token);
    const t = setInterval(() => revalidate(entry, path!, q, token), every);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry, token, qs, every]);

  if (entry && entry.at && entry.token !== token && !state.stale) return { ...(state as QueryState<T>), stale: true };
  return state as QueryState<T>;
}

const noSub = () => () => {};

/** Drop every cached answer (Settings › Account › Clear cache, sign-out). */
export function clearQueries() {
  for (const [k, e] of entries) if (!e.subs.size) entries.delete(k);
  for (const e of entries.values()) e.at = 0;
}
