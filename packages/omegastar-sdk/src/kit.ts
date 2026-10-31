// The data half of a host, shared by Omega Star and the fake test host: given three transport calls it
// implements `apiRequest`, `apiCall`, `coreRequest` and the data hooks, with refresh-after-write built in.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toOmegastarError, toRequestError } from "./errors";
import { checkBlobId, uploadInput } from "./files";
import type { HostV1 } from "./host";
import type { CollectionState, CoreBlob, DataState, HttpMethod, OmegastarError, Page, RecordState, UploadMeta } from "./types";

/** What a host must provide; everything else in `HostData` is built on it. */
export interface HostTransport {
  /** One call under `/api/v1/x/<slug>/`; `path` is relative (`requests/<id>?limit=5`). Resolves with the JSON body. */
  api<T>(slug: string, method: HttpMethod, path: string, body?: unknown): Promise<T>;
  /** The method endpoint `name` of API `slug` takes: `GET` for queries and collections, else its spec's (default `POST`). */
  methodOf(slug: string, name: string): Promise<HttpMethod>;
  /** One core Omegastar call; `path` is relative to `/api/v1` and starts with `/`. */
  core<T>(method: HttpMethod, path: string, body?: unknown): Promise<T>;
  /** `POST /api/v1/blobs` with the raw bytes (`content-type`, `x-filename`, `x-blob-kind` from `meta`); 201 and 200 both resolve the row. */
  upload(bytes: Uint8Array, meta: UploadMeta): Promise<CoreBlob>;
  /** `GET /api/v1/blobs/<id>/content?stream=true` as a `Blob` typed with the file's content type; `id` is a checked UUID. */
  blob(id: string): Promise<Blob>;
}

export type HostData = Pick<HostV1, "apiRequest" | "apiCall" | "coreRequest" | "coreUpload" | "coreBlob" | "useCollection" | "useRecord" | "useEndpoint" | "useCoreQuery"> & {
  /** Re-fetch every mounted hook of API `slug` (or of the core when omitted). Writes do this by themselves. */
  invalidate(slug?: string): void;
};

const CORE = "\u0000core";
const enc = encodeURIComponent;

/** `?a=1&b=x` from the defined entries of `q` (empty string when none). */
export function queryString(q?: Record<string, unknown>): string {
  const entries = Object.entries(q ?? {}).filter(([, v]) => v !== undefined && v !== null);
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()}` : "";
}

/** JSON with sorted keys, so `{a,b}` and `{b,a}` key the same cache entry. */
export function stableKey(v: unknown): string {
  if (!v || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableKey).join(",")}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableKey(o[k])}`).join(",")}}`;
}

class Versions {
  private v = new Map<string, number>();
  private subs = new Set<() => void>();
  get = (k: string) => this.v.get(k) ?? 0;
  bump = (k: string) => {
    this.v.set(k, this.get(k) + 1);
    this.subs.forEach((f) => f());
  };
  subscribe = (f: () => void) => (this.subs.add(f), () => void this.subs.delete(f));
}

function useVersion(store: Versions, key: string): number {
  return useSyncExternalStore(store.subscribe, () => store.get(key), () => store.get(key));
}

interface LoadState<T> {
  key: string | null;
  data: T | null;
  loading: boolean;
  error: OmegastarError | null;
}

/** Loads `load()` whenever `key`, `version` or a refresh changes; a null key loads nothing. */
function useLoad<T>(key: string | null, version: number, load: () => Promise<T>): DataState<T> {
  const [nonce, setNonce] = useState(0);
  const [s, setS] = useState<LoadState<T>>({ key: null, data: null, loading: false, error: null });
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (key === null) return setS({ key, data: null, loading: false, error: null });
    let live = true;
    setS((p) => ({ key, data: p.key === key ? p.data : null, loading: true, error: null }));
    attempt(loadRef.current).then(
      (data) => live && setS({ key, data, loading: false, error: null }),
      (e) => live && setS((p) => ({ ...p, loading: false, error: toOmegastarError(e) })),
    );
    return () => void (live = false);
  }, [key, version, nonce]);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  if (s.key !== key) return { data: null, loading: key !== null, error: null, refresh };
  return { data: s.data, loading: s.loading, error: s.error, refresh };
}

interface ListState<T> {
  key: string;
  items: T[];
  cursor: string | null;
  loading: boolean;
  error: OmegastarError | null;
}

const asPage = <T>(p: unknown): Page<T> =>
  Array.isArray(p) ? { items: p as T[], next_cursor: null } : { items: ((p as Page<T>)?.items ?? []) as T[], next_cursor: (p as Page<T>)?.next_cursor ?? null };

function makeUseCollection(t: HostTransport, versions: Versions): HostV1["useCollection"] {
  return function useCollection<T>(slug: string, collection: string, query?: Record<string, string | number>): CollectionState<T> {
    const key = `${slug}\u0000${collection}\u0000${stableKey(query)}`;
    const version = useVersion(versions, slug);
    const [nonce, setNonce] = useState(0);
    const [s, setS] = useState<ListState<T>>({ key: "", items: [], cursor: null, loading: false, error: null });
    const gen = useRef(0);
    const cur = useRef(s);
    cur.current = s;
    const queryRef = useRef(query);
    queryRef.current = query;
    const page = useCallback(
      (cursor?: string) => attempt(() => t.api<unknown>(slug, "GET", `${enc(collection)}${queryString({ ...queryRef.current, cursor })}`)).then(asPage<T>),
      [slug, collection],
    );
    const settle = (g: number, append: boolean) => [
      (p: Page<T>) => g === gen.current && setS((o) => ({ key, items: append ? [...o.items, ...p.items] : p.items, cursor: p.next_cursor, loading: false, error: null })),
      (e: unknown) => g === gen.current && setS((o) => ({ ...o, loading: false, error: toOmegastarError(e) })),
    ] as const;
    useEffect(() => {
      const g = ++gen.current;
      setS((o) => ({ key, items: o.key === key ? o.items : [], cursor: null, loading: true, error: null }));
      void page().then(...settle(g, false));
      // `key` covers `query`, and `page` is stable per slug + collection.
    }, [key, version, nonce]);
    const next = useCallback(() => {
      const o = cur.current;
      if (o.key !== key || o.loading || !o.cursor) return;
      setS({ ...o, loading: true });
      cur.current = { ...o, loading: true };
      void page(o.cursor).then(...settle(gen.current, true));
    }, [key, page]);
    const refresh = useCallback(() => setNonce((n) => n + 1), []);
    if (s.key !== key) return { items: [], loading: true, error: null, more: false, next, refresh };
    return { items: s.items, loading: s.loading, error: s.error, more: s.cursor !== null, next, refresh };
  };
}

/** `apiCall` over the transport: GET takes `args` as the query string, other methods as the JSON body. */
async function callEndpoint<T>(t: HostTransport, slug: string, name: string, args?: Record<string, unknown>): Promise<{ method: HttpMethod; out: T }> {
  const method = await t.methodOf(slug, name);
  const out = method === "GET" ? await t.api<T>(slug, method, `${enc(name)}${queryString(args)}`) : await t.api<T>(slug, method, enc(name), args ?? {});
  return { method, out };
}

const rethrow = (e: unknown): never => {
  throw toRequestError(e);
};

/** `fn()` as a promise, even when it throws before returning one. */
function attempt<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return fn();
  } catch (e) {
    return Promise.reject(e);
  }
}

/** Builds `HostData` over `t`. Non-GET calls re-fetch the mounted hooks of the same API (or of the core). */
export function createHostData(t: HostTransport): HostData {
  const versions = new Versions();
  const after = <T>(key: string, method: HttpMethod, run: () => Promise<T>) =>
    attempt(run).then((v) => (method !== "GET" && versions.bump(key), v), rethrow);
  return {
    apiRequest: <T>(slug: string, method: HttpMethod, path: string, body?: unknown) => after(slug, method, () => t.api<T>(slug, method, path, body)),
    apiCall: <T>(slug: string, name: string, args?: Record<string, unknown>) =>
      callEndpoint<T>(t, slug, name, args).then(({ method, out }) => (method !== "GET" && versions.bump(slug), out), rethrow),
    coreRequest: <T>(method: HttpMethod, path: string, body?: unknown) => after(CORE, method, () => t.core<T>(method, path, body)),
    coreUpload: (data, opts) => after(CORE, "POST", () => uploadInput(data, opts).then(({ bytes, meta }) => t.upload(bytes, meta))),
    coreBlob: (id) => attempt(() => t.blob(checkBlobId(id))).catch(rethrow),
    useCollection: makeUseCollection(t, versions),
    useRecord<T>(slug: string, collection: string, id: string | null): RecordState<T> {
      const key = id === null ? null : `${slug}\u0000${collection}\u0000${id}`;
      const s = useLoad<T>(key, useVersion(versions, slug), () => t.api<T>(slug, "GET", `${enc(collection)}/${enc(id ?? "")}`));
      return { record: s.data, loading: s.loading, error: s.error, refresh: s.refresh };
    },
    useEndpoint<T>(slug: string, name: string, params?: Record<string, unknown>, opts?: { skip?: boolean }): DataState<T> {
      const key = opts?.skip ? null : `${slug}\u0000${name}\u0000${stableKey(params)}`;
      return useLoad<T>(key, useVersion(versions, slug), () => callEndpoint<T>(t, slug, name, params).then((r) => r.out));
    },
    useCoreQuery<T>(path: string, query?: Record<string, string | number | boolean>): DataState<T> {
      const key = `${path}${queryString(query)}`;
      return useLoad<T>(key, useVersion(versions, CORE), () => t.core<T>("GET", key));
    },
    invalidate: (slug?: string) => versions.bump(slug ?? CORE),
  };
}
