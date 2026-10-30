import { catalog, type Tab } from "../omega";
import { isLayoutPageKind } from "../platform/plugins/kinds";
import { currentLayout } from "../platform/layout/hooks";

export const pageDef = (kind: string) => catalog.pages.find((p) => p.kind === kind);
export const appDef = (id: string | undefined) => (id ? catalog.apps.find((a) => a.id === id) : undefined);

export function iconForTab(tab: Pick<Tab, "page">): string {
  if (tab.page.kind === "app") return appDef(tab.page.params?.app)?.icon ?? "app-window";
  if (tab.page.kind === "web") return tab.page.params?.icon || "globe";
  return pageDef(tab.page.kind)?.icon ?? layoutIcon(tab.page.kind) ?? "circle";
}

/** A `cfg:`/`plugin:` page's icon from the layout now, else its kind's; undefined for other kinds. */
function layoutIcon(kind: string): string | undefined {
  if (!isLayoutPageKind(kind)) return undefined;
  return currentLayout().pages[kind]?.icon || (kind.startsWith("plugin:") ? "package" : "layout-dashboard");
}

/** A web tab's favicon (Rust reads it from the page), when the tab has one. */
export const faviconForTab = (tab: Pick<Tab, "page">): string | null => (tab.page.kind === "web" && tab.page.params?.favicon) || null;

/**
 * A page's or app's hint for people (catalog `blurb`, six words at most); `description` is for agents.
 * Without a blurb, an app's description only when it says more than its name ("ExoLoop." doesn't).
 */
export function blurbOf(entry: { title: string; description: string; blurb?: string } | undefined): string {
  if (!entry) return "";
  if (entry.blurb) return entry.blurb;
  const d = entry.description.replace(/\.$/, "").trim();
  return d && d.toLowerCase() !== entry.title.toLowerCase() && d.length <= 48 ? d : "";
}
