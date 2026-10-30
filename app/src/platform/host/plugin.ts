// Plugin settings (owner/admin-set values, CONTRACT §5.1) and device-local plugin storage
// (localStorage, namespaced by plugin id so two plugins never see each other's keys).
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { PluginStorage } from "@exowatt/omegastar-sdk";
import { usePluginScope } from "./scope";

const EMPTY: Record<string, unknown> = Object.freeze({}) as Record<string, unknown>;
/** Storage namespace for components rendered outside any plugin. */
export const UNSCOPED = "_unscoped";
export const storagePrefix = (id: string) => `omega-star.plugin.${id}.`;

export type LoadSettings = (id: string) => Promise<{ settings?: Record<string, unknown> }>;

/** Known settings per plugin: pushed by the runtime (`set`), else fetched once from `/platform/plugins/{id}`. */
export function createSettingsStore(load: LoadSettings) {
  const known = new Map<string, Record<string, unknown>>();
  const asked = new Set<string>();
  const subs = new Set<() => void>();
  const set = (id: string, settings: Record<string, unknown>) => {
    known.set(id, settings);
    subs.forEach((f) => f());
  };
  const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
  const ask = (id: string) => {
    if (asked.has(id) || known.has(id)) return;
    asked.add(id);
    load(id).then(
      (d) => !known.has(id) && set(id, d.settings ?? EMPTY),
      () => asked.delete(id),
    );
  };
  function use<T>(): T {
    const scope = usePluginScope();
    const id = scope?.id ?? null;
    const stored = useSyncExternalStore(subscribe, () => (id ? known.get(id) : undefined));
    const own = scope?.settings;
    useEffect(() => void (id && !own && ask(id)), [id, own]);
    return (own ?? stored ?? EMPTY) as T;
  }
  return { set, use, get: (id: string) => known.get(id) ?? null };
}

function local(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** JSON values under `omega-star.plugin.<id>.<key>`; unreadable values read as null. */
export function pluginStorage(id: string): PluginStorage {
  const prefix = storagePrefix(id);
  return {
    get<T>(k: string): T | null {
      try {
        const raw = local()?.getItem(prefix + k);
        return raw == null ? null : (JSON.parse(raw) as T);
      } catch {
        return null;
      }
    },
    set(k, v) {
      try {
        local()?.setItem(prefix + k, JSON.stringify(v));
      } catch (e) {
        console.warn(`[plugin ${id}] storage is full or off`, e);
      }
    },
    remove: (k) => local()?.removeItem(prefix + k),
  };
}

export function usePluginStorageHook(): PluginStorage {
  const id = usePluginScope()?.id ?? UNSCOPED;
  return useMemo(() => pluginStorage(id), [id]);
}
