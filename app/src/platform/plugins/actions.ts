// owned by T-09
// Install, update, "Not now" and uninstall (CONTRACT §5.4, §6.6), shared by Settings › Plugins, Cmd-K and
// the page tools: the server call, then a layout refetch, then what the person sees (a toast, a reload).
import { useSyncExternalStore } from "react";
import { showLinkToast } from "../../shell/share/toast";
import { dismissPlugin, installPlugin, uninstallPlugin, updatePlugin } from "../api";
import { currentLayout } from "../layout/hooks";
import type { PluginSummary } from "../types";
import { pluginPageKind } from "./contributions";
import { rememberPluginNames, requestLayoutRefresh } from "./inputs";
import { isPluginLoaded } from "./loader";

const FRESH_KEY = "omega-star.plugins.fresh.v1";
let fresh: string[] = readFresh();
let version = 0;
const listeners = new Set<() => void>();

function readFresh(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(FRESH_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function setFresh(next: string[]) {
  fresh = next;
  version++;
  try {
    localStorage.setItem(FRESH_KEY, JSON.stringify(next));
  } catch {
    /* this run still knows */
  }
  listeners.forEach((l) => l());
}

/** Page kinds a plugin just added: the sidebar shows a dot on their nav entry until first opened. */
export function useFreshPluginPages(): readonly string[] {
  useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => version);
  return fresh;
}

export function markPluginPageOpened(kind: string) {
  if (fresh.includes(kind)) setFresh(fresh.filter((k) => k !== kind));
}

function spaceTitle(id: string | undefined): string | null {
  if (!id) return null;
  return currentLayout().spaces.find((s) => s.id === id)?.title ?? id;
}

/** "Added Purchase requests to Procurement" (or "Installed …" when it adds no nav entry). */
export function installedLine(p: Pick<PluginSummary, "name" | "contributes">): string {
  const space = spaceTitle(p.contributes?.nav?.[0]?.space);
  return space ? `Added ${p.name} to ${space}` : `Installed ${p.name}`;
}

async function afterInstall(p: PluginSummary, verb: "install" | "update") {
  rememberPluginNames([p]);
  await requestLayoutRefresh();
  if (verb === "install") {
    const kinds = (p.contributes?.nav ?? []).map((n) => pluginPageKind(p.id, n.page));
    setFresh([...new Set([...fresh, ...kinds])]);
    showLinkToast(installedLine(p));
  } else {
    showLinkToast(`Updated ${p.name}`, isPluginLoaded(p.id) ? "Reload the window to use the new version everywhere." : undefined);
  }
}

/** Settings › Plugins (the shell's settings dialog listens for this). */
export const openPluginSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "plugins" }, cancelable: true }));

export async function installPluginNow(id: string): Promise<PluginSummary> {
  const p = await installPlugin(id);
  await afterInstall(p, "install");
  return p;
}

export async function updatePluginNow(id: string): Promise<PluginSummary> {
  const p = await updatePlugin(id);
  await afterInstall(p, "update");
  return p;
}

export async function dismissPluginNow(id: string): Promise<PluginSummary> {
  const p = await dismissPlugin(id);
  await requestLayoutRefresh();
  return p;
}

/** Uninstall; when its code ran in this window, reload (after `delayMs`, so a tool call can answer first). */
export async function uninstallPluginNow(id: string, delayMs = 0): Promise<{ reload: boolean }> {
  await uninstallPlugin(id);
  await requestLayoutRefresh();
  setFresh(fresh.filter((k) => !k.startsWith(`plugin:${id}/`)));
  const reload = isPluginLoaded(id);
  if (reload) setTimeout(() => location.reload(), delayMs);
  return { reload };
}
