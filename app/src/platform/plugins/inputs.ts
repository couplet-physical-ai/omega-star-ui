// owned by T-09
// The plugins in this person's layout inputs (CONTRACT §5.5): fed by the layout store (setPluginInputs);
// until it is, primed from its cache (read only) and fetched once on demand. Install and uninstall ask
// the store to refetch through requestLayoutRefresh.
import { useSyncExternalStore } from "react";
import { layoutInputs } from "../api";
import type { PluginInput } from "../layout/types";

/** The layout store's cache (T-08 owns it; never written here). */
export const INPUTS_CACHE_KEY = "omega-star.platform.inputs.v1";

let plugins: readonly PluginInput[] = [];
let fed = false;
let primed = false;
let selfFetch: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();
const refreshers = new Set<() => unknown>();

function apply(list: readonly PluginInput[]) {
  plugins = list.filter(isPluginInput);
  version++;
  listeners.forEach((l) => l());
}

function isPluginInput(p: unknown): p is PluginInput {
  const x = p as PluginInput | null;
  return !!x && typeof x.id === "string" && typeof x.digest === "string" && typeof x.remote?.name === "string" && typeof x.remote?.entry === "string";
}

/** The plugins of a cached `LayoutInputs` (or `{inputs}`) value; null when it isn't one. */
export function cachedPlugins(raw: string | null): PluginInput[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { plugins?: unknown; inputs?: { plugins?: unknown } };
    const list = v?.plugins ?? v?.inputs?.plugins;
    return Array.isArray(list) ? list.filter(isPluginInput) : null;
  } catch {
    return null;
  }
}

function prime() {
  if (primed || fed) return;
  primed = true;
  let raw: string | null = null;
  try {
    raw = typeof localStorage === "undefined" ? null : localStorage.getItem(INPUTS_CACHE_KEY);
  } catch {
    raw = null;
  }
  const cached = cachedPlugins(raw);
  if (cached) apply(cached);
}

/** The layout store hands over every inputs load or fetch here; from then on nothing here fetches. */
export function setPluginInputs(list: readonly PluginInput[]): void {
  fed = true;
  selfFetch = null;
  apply(list);
}

export function pluginInputs(): readonly PluginInput[] {
  prime();
  return plugins;
}

export const pluginInput = (id: string): PluginInput | undefined => pluginInputs().find((p) => p.id === id);

export function subscribePluginInputs(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function usePluginInputs(): readonly PluginInput[] {
  useSyncExternalStore(subscribePluginInputs, () => version);
  return pluginInputs();
}

/** Fetch the inputs once ourselves, only while the layout store isn't feeding us. */
export function ensurePluginInputs(): Promise<void> {
  prime();
  if (fed) return Promise.resolve();
  selfFetch ??= layoutInputs()
    .then((i) => void (fed || apply(i.plugins ?? [])))
    .catch(() => void (selfFetch = null));
  return selfFetch;
}

/** The layout store registers its refetch here; returns the unregister function. */
export function onLayoutRefreshRequest(fn: () => unknown): () => void {
  refreshers.add(fn);
  return () => void refreshers.delete(fn);
}

/** After an install, update or uninstall: the store refetches (or we do, until it is wired). */
export async function requestLayoutRefresh(): Promise<void> {
  if (refreshers.size > 0) {
    await Promise.all([...refreshers].map(async (f) => f()));
    return;
  }
  if (fed) return;
  selfFetch = null;
  await ensurePluginInputs();
}

const names = new Map<string, string>();

/** Names from `GET /platform/plugins` (inputs carry ids only), for cards and toasts. */
export function rememberPluginNames(list: readonly { id: string; name: string }[]) {
  for (const p of list) if (p.name) names.set(p.id, p.name);
}

export const pluginName = (id: string): string => names.get(id) ?? id;

/** Tests only: forget everything. */
export function resetPluginInputs() {
  plugins = [];
  fed = false;
  primed = false;
  selfFetch = null;
  refreshers.clear();
  version++;
}
