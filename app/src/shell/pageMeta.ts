import { catalog, type Tab } from "../omega";

export const pageDef = (kind: string) => catalog.pages.find((p) => p.kind === kind);
export const appDef = (id: string | undefined) => (id ? catalog.apps.find((a) => a.id === id) : undefined);

export function iconForTab(tab: Tab): string {
  if (tab.page.kind === "app") return appDef(tab.page.params?.app)?.icon ?? "app-window";
  return pageDef(tab.page.kind)?.icon ?? "circle";
}
