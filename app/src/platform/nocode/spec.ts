// A config API's spec (`GET /platform/apis/{slug}`), fetched once per slug per window: it gives no-code
// components their field schemas (titles, types, required, enum values, refs).
import { useEffect, useState } from "react";
import { getApi } from "../api";
import type { ApiCollection, ApiEndpoint, ApiSpec, FieldSchema } from "../types";

const cache = new Map<string, Promise<ApiSpec>>();

export function loadSpec(slug: string): Promise<ApiSpec> {
  let p = cache.get(slug);
  if (!p) {
    p = getApi(slug).then((d) => d.spec);
    p.catch(() => cache.delete(slug));
    cache.set(slug, p);
  }
  return p;
}

/** Forgets cached specs (tests; after the caller saves a spec). */
export const forgetSpecs = (): void => cache.clear();

export interface SpecState {
  spec: ApiSpec | null;
  error: unknown;
  retry(): void;
}

export function useApiSpec(slug: string): SpecState {
  const [state, setState] = useState<{ slug: string; spec: ApiSpec | null; error: unknown }>({ slug, spec: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    if (!slug) return;
    loadSpec(slug).then(
      (spec) => live && setState({ slug, spec, error: null }),
      (error: unknown) => live && setState({ slug, spec: null, error }),
    );
    return () => void (live = false);
  }, [slug, attempt]);
  const current = state.slug === slug ? state : { spec: null, error: null };
  return { spec: current.spec, error: current.error, retry: () => setAttempt((a) => a + 1) };
}

export const collectionOf = (spec: ApiSpec | null, name?: string): ApiCollection | null => (spec && name ? (spec.collections?.[name] ?? null) : null);

export const endpointOf = (spec: ApiSpec | null, name?: string): ApiEndpoint | null => (spec && name ? (spec.endpoints?.[name] ?? null) : null);

/** The endpoint's output fields when it declares an object of them. */
export function outputFields(ep: ApiEndpoint | null): Record<string, FieldSchema> {
  const out = ep?.output;
  if (!out || typeof (out as FieldSchema).type === "string") return {};
  return out as Record<string, FieldSchema>;
}
