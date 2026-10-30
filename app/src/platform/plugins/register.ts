// owned by T-09
// Wires the plugin runtime into the shell at import: the `plugin:` component resolver, plugin widgets and
// sections in the component palette, Cmd-K entries (plugin commands, "Install <plugin>"), the desktop
// cache kept in step with the inputs, this device's dev plugins, and `?plugin-dev=` links.
import { createElement } from "react";
import { isDesktop, omega } from "../../omega";
import { registerCommand, type ExtCommand } from "../../shell/extensions";
import { listPlugins } from "../api";
import type { PluginInput } from "../layout/types";
import { registerComponent, registerPrefix, type AnyComponent, type ComponentEntry, type ComponentKind } from "../registry";
import { pluginComponentRef, pluginPageKind } from "./contributions";
import { devPluginInput, devPlugins, offerDevUrl, restoreDevPlugins, subscribeDevPlugins } from "./dev";
import { pluginInputs, pluginName, rememberPluginNames, subscribePluginInputs } from "./inputs";
import { syncDesktop } from "./loader";
import { PluginMount } from "./PluginBoundary";
import { installPluginNow } from "./actions";
import { pluginProps } from "./adapt";

/** `plugin:<id>/<expose>` → its parts; the expose keeps its `./`. */
export function parsePluginRef(ref: string): { plugin: string; expose: string } | null {
  const m = /^plugin:([a-z0-9][a-z0-9.-]*)\/(.+)$/.exec(ref);
  if (!m) return null;
  return { plugin: m[1], expose: m[2].startsWith("./") ? m[2] : `./${m[2]}` };
}

function inputFor(id: string): PluginInput | undefined {
  return devPluginInput(id)?.input ?? pluginInputs().find((p) => p.id === id);
}

const entries = new Map<string, ComponentEntry>();

/** One stable entry per ref (so React.lazy never remounts it); its component mounts the plugin. */
export function pluginEntry(ref: string): ComponentEntry | null {
  const hit = entries.get(ref);
  if (hit) return hit;
  const parts = parsePluginRef(ref);
  if (!parts) return null;
  const kind = (inputFor(parts.plugin)?.exposes?.[parts.expose]?.kind ?? "section") as ComponentKind;
  const View: AnyComponent = (props: Record<string, unknown>) => createElement(PluginMount, { plugin: parts.plugin, expose: parts.expose, props: pluginProps(props) });
  const entry: ComponentEntry = { kind, load: async () => View };
  entries.set(ref, entry);
  return entry;
}

const PALETTE_KINDS = new Set(["section", "widget"]);
const palette = new Map<string, { off(): void; sig: string }>();

function paletteWants(list: readonly PluginInput[]): Map<string, { kind: ComponentKind; title: string }> {
  const want = new Map<string, { kind: ComponentKind; title: string }>();
  for (const p of list) {
    for (const w of p.contributes?.widgets ?? []) want.set(pluginComponentRef(p.id, w.component), { kind: "widget", title: w.title ?? w.id });
    for (const [expose, e] of Object.entries(p.exposes ?? {})) {
      const ref = pluginComponentRef(p.id, expose);
      if (PALETTE_KINDS.has(e.kind) && !want.has(ref)) want.set(ref, { kind: e.kind as ComponentKind, title: `${pluginName(p.id)} · ${expose.slice(2)}` });
    }
  }
  return want;
}

/** Installed (and dev) plugins' sections and widgets join the "+ Add section" palette (re-registered only on change). */
function syncPalette(list: readonly PluginInput[]) {
  const want = paletteWants(list);
  for (const [ref, r] of palette) if (!want.has(ref)) (r.off(), palette.delete(ref));
  for (const [ref, w] of want) {
    const sig = `${w.kind}|${w.title}`;
    const base = pluginEntry(ref);
    if (!base || palette.get(ref)?.sig === sig) continue;
    palette.get(ref)?.off();
    palette.set(ref, { off: registerComponent(ref, { ...base, kind: w.kind, title: w.title }), sig });
  }
}

const commands = new Map<string, string>();

/** Registers a Cmd-K entry only when it changed (each registration re-renders the shell). */
function command(c: ExtCommand, live: Set<string>) {
  live.add(c.id);
  const sig = `${c.title}|${c.icon}|${c.hidden ? 1 : 0}`;
  if (commands.get(c.id) === sig) return;
  commands.set(c.id, sig);
  registerCommand(c);
}

function pluginCommands(list: readonly PluginInput[], live: Set<string>) {
  for (const p of list)
    for (const c of p.contributes?.commands ?? [])
      command({ id: `plugin.${p.id}.${c.id}`, title: c.title, icon: "package", run: () => void omega.open({ kind: pluginPageKind(p.id, c.page), params: c.params ?? {} }) }, live);
}

function installCommands(list: readonly PluginInput[], live: Set<string>) {
  for (const p of list.filter((x) => x.status === "available" || x.status === "dismissed"))
    command({ id: `plugin.install.${p.id}`, title: `Install ${pluginName(p.id)}`, icon: "download", run: () => void installPluginNow(p.id) }, live);
}

/** Cmd-K: commands of installed plugins and "Install <plugin>"; gone ones are hidden (there is no unregister). */
function syncCommands(installed: readonly PluginInput[], all: readonly PluginInput[]) {
  const live = new Set<string>();
  pluginCommands(installed, live);
  installCommands(all, live);
  for (const id of [...commands.keys()]) if (!live.has(id)) command({ id, title: id, icon: "package", hidden: true, run: () => {} }, new Set());
}

let named = false;

/** Names for "Install <plugin>" (the inputs carry ids only): one plugins list when one is offered. */
function fetchNames(all: readonly PluginInput[]) {
  if (named || !all.some((p) => p.status === "available" || p.status === "dismissed")) return;
  named = true;
  listPlugins()
    .then((l) => (rememberPluginNames(l), sync()))
    .catch(() => void (named = false));
}

function sync() {
  const all = pluginInputs();
  const installed = [...all.filter((p) => p.status === "installed" || p.status === "update"), ...devPlugins().flatMap((d) => (d.manifest ? [devPluginInput(d.manifest.id)!.input] : []))];
  syncPalette(installed);
  syncCommands(installed, all);
  fetchNames(all);
  if (isDesktop) syncDesktop().catch((e) => console.warn("[plugins] sync", e));
}

/** `/app/?plugin-dev=<loopback manifest url>` (web) prefills Settings › Plugins › Developer. */
function takeWebDevLink() {
  if (typeof location === "undefined") return;
  const url = new URL(location.href);
  const dev = url.searchParams.get("plugin-dev");
  if (!dev) return;
  url.searchParams.delete("plugin-dev");
  history.replaceState(history.state, "", url.href);
  setTimeout(() => offerDevUrl(dev), 0);
}

/** `omegastar://plugin-dev?url=<manifest url>` (desktop) while the app runs. */
async function listenDesktopDevLinks() {
  const { listen } = await import("@tauri-apps/api/event");
  await listen<unknown>("deep_link", (e) => {
    for (const raw of Array.isArray(e.payload) ? e.payload : []) {
      const m = typeof raw === "string" ? /^omegastar:\/\/plugin-dev\/?\?(.*)$/i.exec(raw) : null;
      const url = m ? new URLSearchParams(m[1]).get("url") : null;
      if (url) offerDevUrl(url);
    }
  });
}

let started = false;

export function startPluginRuntime() {
  if (started) return;
  started = true;
  registerPrefix("plugin:", pluginEntry);
  subscribePluginInputs(sync);
  subscribeDevPlugins(sync);
  sync();
  if (import.meta.env?.MODE === "test") return;
  void restoreDevPlugins();
  takeWebDevLink();
  if (isDesktop) listenDesktopDevLinks().catch(() => {});
}

startPluginRuntime();
