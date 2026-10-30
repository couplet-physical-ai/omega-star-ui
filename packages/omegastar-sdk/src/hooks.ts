// owned by T-10
// The SDK's functions: thin wrappers over the host (./host.ts), which owns transport, caches and identity.
import { useCallback, useMemo, useState } from "react";
import { getHost } from "./host";
import type {
  Actor,
  ApiClient,
  CollectionState,
  DataState,
  HttpMethod,
  Navigator,
  OmegastarError,
  PluginStorage,
  RecordState,
  ToastOptions,
  UntypedApi,
} from "./types";

const seg = encodeURIComponent;

function queryString(q?: Record<string, unknown>): string {
  const entries = Object.entries(q ?? {}).filter(([, v]) => v !== undefined && v !== null);
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()}` : "";
}

/** An `ApiClient` over one config API, for code outside React (the hook below memoizes it). */
export function apiClient<A = UntypedApi>(slug: string): ApiClient<A> {
  const req = <T>(method: HttpMethod, path: string, body?: unknown) => getHost().apiRequest<T>(slug, method, path, body);
  const client = {
    list: (c: string, q?: Record<string, unknown>) => req("GET", `${seg(c)}${queryString(q)}`),
    get: (c: string, id: string) => req("GET", `${seg(c)}/${seg(id)}`),
    create: (c: string, body: unknown) => req("POST", seg(c), body),
    update: (c: string, id: string, patch: unknown) => req("PATCH", `${seg(c)}/${seg(id)}`, patch),
    remove: async (c: string, id: string) => void (await req("DELETE", `${seg(c)}/${seg(id)}`)),
    call: (name: string, args?: Record<string, unknown>) => getHost().apiCall(slug, name, args),
  };
  return client as unknown as ApiClient<A>;
}

export function useActor(): Actor | null {
  return getHost().useActor();
}

export function useApi<A = UntypedApi>(slug: string): ApiClient<A> {
  return useMemo(() => apiClient<A>(slug), [slug]);
}

export function useCollection<T>(slug: string, collection: string, query?: Record<string, string | number>): CollectionState<T> {
  return getHost().useCollection<T>(slug, collection, query);
}

export function useRecord<T>(slug: string, collection: string, id: string | null): RecordState<T> {
  return getHost().useRecord<T>(slug, collection, id);
}

export function useEndpoint<T>(slug: string, name: string, params?: Record<string, unknown>, opts?: { skip?: boolean }): DataState<T> {
  return getHost().useEndpoint<T>(slug, name, params, opts);
}

const asError = (e: unknown): OmegastarError =>
  e && typeof e === "object" && "code" in e && "message" in e
    ? (e as OmegastarError)
    : { status: 0, code: "error", message: e instanceof Error ? e.message : String(e) };

export function useMutation<A extends unknown[], R>(fn: (...a: A) => Promise<R>): { run(...a: A): Promise<R>; pending: boolean; error: OmegastarError | null } {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<OmegastarError | null>(null);
  const run = useCallback(
    async (...a: A) => {
      setPending(true);
      setError(null);
      try {
        return await fn(...a);
      } catch (e) {
        setError(asError(e));
        throw e;
      } finally {
        setPending(false);
      }
    },
    [fn],
  );
  return { run, pending, error };
}

export function useTable<T = Record<string, unknown>>(kind: string): readonly T[] {
  return getHost().useTable<T>(kind);
}

export function useRow<T = Record<string, unknown>>(kind: string, id: string | null): T | null {
  return getHost().useRow<T>(kind, id);
}

export function useCoreQuery<T>(path: string, query?: Record<string, string | number | boolean>): DataState<T> {
  return getHost().useCoreQuery<T>(path, query);
}

export function coreRequest<T>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  return getHost().coreRequest<T>(method, path, body);
}

export function useNavigate(): Navigator {
  return getHost().useNavigate();
}

export function usePluginSettings<T = Record<string, unknown>>(): T {
  return getHost().usePluginSettings<T>();
}

export function usePluginStorage(): PluginStorage {
  return getHost().usePluginStorage();
}

export function useTheme(): { theme: "light" | "dark" } {
  return getHost().useTheme();
}

export function toast(text: string, opts?: ToastOptions): void {
  getHost().toast(text, opts);
}
