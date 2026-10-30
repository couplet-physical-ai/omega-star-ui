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
let known = false;
let selfFetch: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();
const refreshers = new Set<() => unknown>();

type SettingsSink = { setPluginSettings?(id: string, settings: Record<string, unknown>): void };

/** Hands each plugin's settings to the installed host (platform/host), for hooks outside a PluginMount. */
function pushSettings(list: readonly PluginInput[]) {
  const host = globalThis.__OMEGASTAR_HOST__ as SettingsSink | undefined;
  if (typeof host?.setPluginSettings !== "function") return;
  for (const p of list) host.setPluginSettings(p.id, p.settings ?? {});
}

function apply(list: readonly PluginInput[]) {
  plugins = list.filter(isPluginInput);
  known = true;
  version++;
  pushSettings(plugins);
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

/** True once a real list arrived (fed, fetched or the store's cache): only then may the desktop drop bundles. */
export const inputsKnown = () => known;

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
const latest = new Map<string, string>();

/** Names and current versions from `GET /platform/plugins` (inputs carry ids only), for cards, toasts and the Update banner. */
export function rememberPluginNames(list: readonly { id: string; name: string; current_version?: string | null }[]) {
  const before = namesVersion;
  for (const p of list) {
    if (p.name && names.get(p.id) !== p.name) (names.set(p.id, p.name), namesVersion++);
    if (p.current_version && latest.get(p.id) !== p.current_version) (latest.set(p.id, p.current_version), namesVersion++);
  }
  if (namesVersion !== before) nameSubs.forEach((l) => l());
}

let namesVersion = 0;
const nameSubs = new Set<() => void>();
const subscribeNames = (fn: () => void) => (nameSubs.add(fn), () => void nameSubs.delete(fn));
/** Re-renders when names or current versions arrive (kept apart from the inputs, whose listeners refetch the list). */
export const usePluginNames = () => useSyncExternalStore(subscribeNames, () => namesVersion);

export const pluginName = (id: string): string => names.get(id) ?? id;
/** The version an "update" plugin would move to, once the plugins list was read. */
export const pluginLatest = (id: string): string | null => latest.get(id) ?? null;

/** Loads only for installed plugins: "update" runs its installed digest; available and dismissed never load. */
export const isLoadable = (p: Pick<PluginInput, "status">) => p.status === "installed" || p.status === "update";

/** Tests only: forget everything. */
export function resetPluginInputs() {
  plugins = [];
  fed = false;
  primed = false;
  known = false;
  selfFetch = null;
  refreshers.clear();
  version++;
}
