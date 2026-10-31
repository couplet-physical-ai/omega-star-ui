// The SDK's functions: thin wrappers over the host (./host.ts), which owns transport, caches and identity.
import { useCallback, useMemo, useRef, useState } from "react";
import { toOmegastarError, toRequestError } from "./errors";
import { getHost } from "./host";
import { queryString } from "./kit";
import type {
  Actor,
  ApiClient,
  CollectionState,
  DataState,
  HttpMethod,
  MutationState,
  Navigator,
  OmegastarError,
  PluginStorage,
  RecordState,
  ToastOptions,
  UntypedApi,
} from "./types";

const seg = encodeURIComponent;

/** An `ApiClient` over config API `slug`, for code outside React (`useApi` memoizes the same thing). */
export function apiClient<A = UntypedApi>(slug: string): ApiClient<A> {
  const req = <T>(method: HttpMethod, path: string, body?: unknown) => getHost().apiRequest<T>(slug, method, path, body);
  const client = {
    list: (c: string, q?: Record<string, unknown>) => req("GET", `${seg(c)}${queryString(q)}`),
    get: (c: string, id: string) => req("GET", `${seg(c)}/${seg(id)}`),
    create: (c: string, body: unknown) => req("POST", seg(c), body),
    update: (c: string, id: string, patch: unknown) => req("PATCH", `${seg(c)}/${seg(id)}`, patch),
    remove: async (c: string, id: string) => void (await req("DELETE", `${seg(c)}/${seg(id)}`)),
    call: (name: string, args?: Record<string, unknown>) => getHost().apiCall(slug, name, args),
    batch: (ops: readonly unknown[], opts?: { note?: string }) => req("POST", "_batch", opts?.note === undefined ? { ops } : { ops, note: opts.note }),
  };
  return client as unknown as ApiClient<A>;
}

/** The signed-in person (`null` while unknown or signed out). */
export function useActor(): Actor | null {
  return getHost().useActor();
}

/** A client for config API `slug`; pass the generated `Api` type for typed names and bodies. */
export function useApi<A = UntypedApi>(slug: string): ApiClient<A> {
  return useMemo(() => apiClient<A>(slug), [slug]);
}

/** A collection's records, newest first, a page at a time (`next()` appends the next page). */
export function useCollection<T>(slug: string, collection: string, query?: Record<string, string | number>): CollectionState<T> {
  return getHost().useCollection<T>(slug, collection, query);
}

/** One record by id (`id = null` loads nothing). */
export function useRecord<T>(slug: string, collection: string, id: string | null): RecordState<T> {
  return getHost().useRecord<T>(slug, collection, id);
}

/** An endpoint's answer for `params` (re-fetched when `params` change); `{skip: true}` waits. */
export function useEndpoint<T>(slug: string, name: string, params?: Record<string, unknown>, opts?: { skip?: boolean }): DataState<T> {
  return getHost().useEndpoint<T>(slug, name, params, opts);
}

/**
 * Wraps an async action with `pending` and `error` state. `run` resolves with `fn`'s result or rejects
 * with an `OmegastarRequestError` after setting `error` (a plain `OmegastarError`).
 */
export function useMutation<A extends unknown[], R>(fn: (...a: A) => Promise<R>): MutationState<A, R> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<OmegastarError | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const run = useCallback(async (...a: A) => {
    setPending(true);
    setError(null);
    try {
      return await fnRef.current(...a);
    } catch (e) {
      setError(toOmegastarError(e));
      throw toRequestError(e);
    } finally {
      setPending(false);
    }
  }, []);
  return { run, pending, error };
}

/** Every row of a core mirror table (`parts`, or the entity kind `part`); read-only, live. */
export function useTable<T = Record<string, unknown>>(kind: string): readonly T[] {
  return getHost().useTable<T>(kind);
}

/** One mirror row by id, or null. */
export function useRow<T = Record<string, unknown>>(kind: string, id: string | null): T | null {
  return getHost().useRow<T>(kind, id);
}

/** A GET of a core Omegastar route (`path` relative to `/api/v1`, e.g. `/serials`). */
export function useCoreQuery<T>(path: string, query?: Record<string, string | number | boolean>): DataState<T> {
  return getHost().useCoreQuery<T>(path, query);
}

/** One core Omegastar call (`path` relative to `/api/v1`); every route's own checks apply. */
export function coreRequest<T>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  return getHost().coreRequest<T>(method, path, body);
}

/** Opens pages, records and this plugin's own pages in Omega Star's tabs. */
export function useNavigate(): Navigator {
  return getHost().useNavigate();
}

/** This plugin's settings (set by its owner or an admin); `{}` until known. */
export function usePluginSettings<T = Record<string, unknown>>(): T {
  return getHost().usePluginSettings<T>();
}

/** Device-local storage namespaced to this plugin (JSON values). */
export function usePluginStorage(): PluginStorage {
  return getHost().usePluginStorage();
}

/** The window's theme; re-renders when it changes. */
export function useTheme(): { theme: "light" | "dark" } {
  return getHost().useTheme();
}

/** A short note at the bottom of the window, optionally with one action button. */
export function toast(text: string, opts?: ToastOptions): void {
  getHost().toast(text, opts);
}
