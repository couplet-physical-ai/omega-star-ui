import { catalog, type Tab } from "../omega";

export const pageDef = (kind: string) => catalog.pages.find((p) => p.kind === kind);
export const appDef = (id: string | undefined) => (id ? catalog.apps.find((a) => a.id === id) : undefined);

export function iconForTab(tab: Tab): string {
  if (tab.page.kind === "app") return appDef(tab.page.params?.app)?.icon ?? "app-window";
  if (tab.page.kind === "web") return tab.page.params?.icon || "globe";
  return pageDef(tab.page.kind)?.icon ?? "circle";
}

/** A web tab's favicon (Rust reads it from the page), when the tab has one. */
export const faviconForTab = (tab: Tab): string | null => (tab.page.kind === "web" && tab.page.params?.favicon) || null;
