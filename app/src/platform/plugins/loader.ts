// owned by T-09
// Loads a plugin's expose (CONTRACT §5.6): its entry (web: same origin; desktop: the verified cache that
// plugins_sync fills; dev: the author's loopback server) → registerRemotes once per digest → loadRemote.
import type { ComponentType } from "react";
import { version as REACT_VERSION } from "react";
import { getInstance, init, loadRemote, registerRemotes } from "@module-federation/runtime";
import * as runtimeCore from "@module-federation/runtime/core";
import { SDK_VERSION } from "@exowatt/omegastar-sdk";
import { version as UI_VERSION } from "../../../../packages/omegastar-ui/package.json";
import { isDesktop } from "../../omega";
import { devBrowserReads, devProxy } from "../../omega/connect";
import { pluginBundle } from "../api";
import type { PluginInput } from "../layout/types";
import { PluginLoadError, blockedReason, type HostNeeds } from "./compat";
import { devPluginInput, prepareDevRemote } from "./dev";
import { ensurePluginInputs, inputsKnown, isLoadable, pluginInput, pluginInputs } from "./inputs";

export const HOST_NAME = "omegastar_host";

/** What `plugins_sync` answers per plugin (src-tauri/src/plugins.rs). */
export interface SyncResult {
  id: string;
  digest: string;
  ready: boolean;
  entry_url?: string;
  error?: string;
  host?: HostNeeds | null;
}

type Shared = Parameters<typeof init>[0]["shared"];
const share = (version: string, get: () => Promise<unknown>) => ({
  version,
  scope: "default",
  get: () => get().then((m) => () => m),
  shareConfig: { singleton: true, requiredVersion: `^${version}` },
});

/** Only when the Vite host plugin didn't start one (tests): the same singletons it provides. */
function fallbackShared(): Shared {
  return {
    react: share(REACT_VERSION, () => import("react")),
    "react/jsx-runtime": share(REACT_VERSION, () => import("react/jsx-runtime")),
    "react-dom": share(REACT_VERSION, () => import("react-dom")),
    "react-dom/client": share(REACT_VERSION, () => import("react-dom/client")),
    "@exowatt/omegastar-sdk": share(SDK_VERSION, () => import("@exowatt/omegastar-sdk")),
    "@exowatt/omegastar-ui": share(UI_VERSION, () => import("@exowatt/omegastar-ui")),
  } as Shared;
}

export function federation() {
  const running = getInstance();
  if (running) return running;
  const g = runtimeCore.Global as { _FEDERATION_RUNTIME_CORE?: unknown };
  g._FEDERATION_RUNTIME_CORE ??= runtimeCore;
  return init({ name: HOST_NAME, remotes: [], shared: fallbackShared() });
}

const registered = new Map<string, string>();
const loaded = new Set<string>();

/** Registers a remote's entry; a changed entry (a new digest) replaces the old one. */
export function registerRemote(name: string, entry: string) {
  const prev = registered.get(name);
  if (prev === entry) return;
  federation();
  registerRemotes([{ name, entry, type: "module" }], { force: prev !== undefined });
  registered.set(name, entry);
}

/** True once a plugin's code ran in this window (unloading it then takes a reload). */
export const isPluginLoaded = (id: string) => loaded.has(id);

/** The web entry as this page reaches the server: same origin, or the dev server's proxies. */
export function webEntry(entry: string): string {
  if (!entry.startsWith("/api/v1/")) return entry;
  const rest = entry.slice("/api/v1".length);
  if (devProxy()) return `/__dev/omegastar${rest}`;
  return devBrowserReads() ? `/os-api${rest}` : entry;
}

const SYNCED = isLoadable;
let sync: { key: string; done: Promise<Map<string, SyncResult>> } | null = null;

/** Desktop: verify and cache every installed bundle, dropping the rest once the inputs are known; single flight per set. */
export function syncDesktop(extra?: PluginInput): Promise<Map<string, SyncResult>> {
  const list = pluginInputs().filter(SYNCED);
  if (extra && !list.some((p) => p.id === extra.id)) list.push(extra);
  const gc = inputsKnown();
  const key = `${gc}|${list.map((p) => `${p.id}@${p.digest}`).sort().join(",")}`;
  if (sync?.key === key) return sync.done;
  const done = (async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    const out = await invoke<SyncResult[]>("plugins_sync", { plugins: list.map((p) => ({ id: p.id, digest: p.digest })), gc });
    return new Map(out.map((r) => [r.id, r]));
  })();
  done.catch(() => void (sync?.done === done && (sync = null)));
  sync = { key, done };
  return done;
}

const needs = new Map<string, Promise<HostNeeds | null>>();

/** The manifest's `host` from the bundle index (immutable per digest); null when unreachable. */
export function pluginNeeds(id: string, digest: string): Promise<HostNeeds | null> {
  let n = needs.get(digest);
  if (!n) needs.set(digest, (n = pluginBundle(id, digest).then((i) => i.manifest?.host ?? null, () => null)));
  return n;
}

async function desktopTarget(p: PluginInput): Promise<{ entry: string; host: HostNeeds | null }> {
  const r = (await syncDesktop(p)).get(p.id);
  if (!r?.ready || !r.entry_url) throw new PluginLoadError("not_ready", r?.error ?? "This plugin's files couldn't be downloaded and checked.");
  return { entry: r.entry_url, host: r.host ?? null };
}

async function target(id: string): Promise<{ input: PluginInput; entry: string; host: HostNeeds | null }> {
  const dev = devPluginInput(id);
  if (dev) {
    await prepareDevRemote(dev.input.remote.entry);
    return { input: dev.input, entry: dev.input.remote.entry, host: dev.host };
  }
  if (!pluginInput(id)) await ensurePluginInputs();
  const input = pluginInput(id);
  if (!input || !isLoadable(input)) throw new PluginLoadError("not_installed", `The plugin ${id} isn't installed for you.`);
  if (isDesktop) return { input, ...(await desktopTarget(input)) };
  return { input, entry: webEntry(input.remote.entry), host: await pluginNeeds(input.id, input.digest) };
}

/** `./RequestsPage` and `RequestsPage` name the same expose. */
export const exposeKey = (expose: string) => expose.replace(/^\.\//, "");

export async function loadPluginComponent(pluginId: string, expose: string): Promise<ComponentType<any>> {
  const { input, entry, host } = await target(pluginId);
  const key = exposeKey(expose);
  if (!input.exposes?.[`./${key}`]) throw new PluginLoadError("no_expose", `${pluginId} has no ./${key}.`);
  const why = blockedReason(host);
  if (why) throw new PluginLoadError("needs_newer", why);
  registerRemote(input.remote.name, entry);
  const mod = await loadRemote<{ default?: unknown }>(`${input.remote.name}/${key}`);
  loaded.add(pluginId);
  const C = mod?.default;
  if (typeof C !== "function" && !(C && typeof C === "object")) throw new PluginLoadError("bad_export", `${pluginId}'s ./${key} has no default export to render.`);
  return C as ComponentType<any>;
}
