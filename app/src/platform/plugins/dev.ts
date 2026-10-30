// owned by T-09
// Developer plugins (CONTRACT §5.6): Settings › Plugins › Developer loads `omegastar-plugin.json` from a
// loopback dev server, on this device only (localStorage, never synced). Its contributions sit on top of
// the person overlay (devPluginOverlays) and everything it adds is badged DEV.
import { useSyncExternalStore } from "react";
import type { OverlayOps, PluginInput } from "../layout/types";
import type { PluginManifest } from "../types";
import type { HostNeeds } from "./compat";
import { contributionOps } from "./contributions";

const KEY = "omega-star.plugins.dev.v1";

export interface DevPlugin {
  url: string;
  manifest: PluginManifest | null;
  error: string | null;
}

let list: DevPlugin[] = [];
let version = 0;
const listeners = new Set<() => void>();

function notify() {
  version++;
  listeners.forEach((l) => l());
}

function changed() {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.map((d) => d.url)));
  } catch {
    /* storage full or off: this run still has them */
  }
  notify();
}

/** `http://localhost:<port>/…` or `http://127.0.0.1:<port>/…` only. */
export function isLoopbackUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1") && !u.username && !u.password;
  } catch {
    return false;
  }
}

function checkManifest(m: unknown): PluginManifest {
  const x = m as PluginManifest;
  const ok = x?.schema === "omegastar-plugin/1" && typeof x.id === "string" && typeof x.remote?.name === "string" && typeof x.remote?.entry === "string";
  if (!ok) throw new Error("That isn't an omegastar-plugin.json (schema omegastar-plugin/1 with id and remote).");
  return x;
}

async function fetchManifest(url: string): Promise<PluginManifest> {
  const r = await fetch(url, { cache: "no-store" }).catch(() => {
    throw new Error(`Nothing answered at ${url}. Is \`omegastar-plugin dev\` running?`);
  });
  if (!r.ok) throw new Error(`${url} answered ${r.status}.`);
  return checkManifest(await r.json().catch(() => null));
}

async function refresh(url: string): Promise<DevPlugin> {
  const d: DevPlugin = { url, manifest: null, error: null };
  try {
    d.manifest = await fetchManifest(url);
  } catch (e) {
    d.error = e instanceof Error ? e.message : String(e);
  }
  return d;
}

function put(d: DevPlugin) {
  const i = list.findIndex((x) => x.url === d.url);
  list = i >= 0 ? list.map((x, j) => (j === i ? d : x)) : [...list, d];
  changed();
}

/** Load (or reload) a dev plugin's manifest; throws for a URL that isn't loopback. */
export async function loadDevPlugin(url: string): Promise<DevPlugin> {
  const clean = url.trim();
  if (!isLoopbackUrl(clean)) throw new Error("Only http://localhost or http://127.0.0.1 addresses can load a dev plugin.");
  const d = await refresh(clean);
  put(d);
  return d;
}

export function removeDevPlugin(url: string) {
  list = list.filter((d) => d.url !== url);
  changed();
}

export const devPlugins = (): readonly DevPlugin[] => list;

export function subscribeDevPlugins(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function useDevPlugins(): readonly DevPlugin[] {
  useSyncExternalStore(subscribeDevPlugins, () => version);
  return list;
}

/** A loaded dev plugin as a layout input (its entry sits beside the manifest), with its `host` needs. */
export function devPluginInput(id: string): { input: PluginInput; host: HostNeeds | null } | null {
  const d = list.find((x) => x.manifest?.id === id);
  if (!d?.manifest) return null;
  const m = d.manifest;
  const input: PluginInput = {
    id: m.id,
    version: m.version,
    digest: "dev",
    remote: { name: m.remote.name, entry: new URL(m.remote.entry, d.url).href },
    exposes: m.exposes ?? {},
    contributes: m.contributes ?? {},
    settings: {},
    status: "installed",
  };
  return { input, host: m.host ?? null };
}

/** The dev plugins' contributions, for the layout store to apply after the person overlay. */
export function devPluginOverlays(): OverlayOps[] {
  return list.flatMap((d) => (d.manifest ? [{ overlay: `plugin-dev:${d.manifest.id}`, ops: contributionOps(d.manifest, { dev: true }) }] : []));
}

/** Put back this device's dev plugins (startup). */
export async function restoreDevPlugins(): Promise<void> {
  let urls: unknown = [];
  try {
    urls = JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    urls = [];
  }
  const ok = Array.isArray(urls) ? urls.filter((u): u is string => typeof u === "string" && isLoopbackUrl(u)) : [];
  if (ok.length === 0) return;
  list = await Promise.all(ok.map(refresh));
  changed();
}

const prepared = new Set<string>();
type Win = Window & { $RefreshReg$?: unknown; $RefreshSig$?: unknown; __vite_plugin_react_preamble_installed__?: boolean };

/** Before a dev remote loads: hook its React Refresh into our renderer (dev host), or reload on its
 *  updates (production host, whose react-dom has no Fast Refresh). The spike's recipe. */
export async function prepareDevRemote(entry: string): Promise<void> {
  const origin = new URL(entry).origin;
  if (prepared.has(origin) || typeof window === "undefined") return;
  const w = window as Win;
  w.$RefreshReg$ ??= () => {};
  w.$RefreshSig$ ??= () => (t: unknown) => t;
  w.__vite_plugin_react_preamble_installed__ ??= true;
  try {
    if (import.meta.env.DEV) {
      const rt = await import(/* @vite-ignore */ `${origin}/@react-refresh`);
      rt.injectIntoGlobalHook(window);
    } else {
      const { createHotContext } = await import(/* @vite-ignore */ `${origin}/@vite/client`);
      createHotContext("/@omegastar-host").on("vite:afterUpdate", () => location.reload());
    }
  } catch (e) {
    console.warn("[plugins] dev server has no Vite client; no hot reload", e);
  }
  prepared.add(origin);
}

/** A dev manifest URL handed to this window (`?plugin-dev=` on the web, a deep link on desktop). */
let prefill: string | null = null;
export const takeDevPrefill = () => {
  const p = prefill;
  prefill = null;
  return p;
};
export const peekDevPrefill = () => prefill;

/** Open Settings › Plugins with the URL filled in (never loaded without a click). */
export function offerDevUrl(url: string) {
  if (!isLoopbackUrl(url)) return;
  prefill = url;
  notify();
  dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "plugins" }, cancelable: true }));
}
