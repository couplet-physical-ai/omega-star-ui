// A real website's icon in its own colours (./favicons.ts: the bundled one, else resolved), or its
// monogram; and TabGlyph, a tab's icon wherever one is drawn: the site's icon for a web or app tab,
// the lucide icon for our own pages.
import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { catalog, type Tab } from "../omega";
import { kindIcon } from "../ui/human";
import { Icon } from "./Icon";
import { bundledFavicon, hasResolver, hasSharedIcon, monogram, siteKey, useFavicon } from "./favicons";
import { appDef, iconForTab } from "./pageMeta";
import "./favicon.css";

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

/** Whether the window is drawn dark (appearance.ts sets data-theme on <html>, then fires omega:theme). */
const subscribeTheme = (f: () => void) => {
  window.addEventListener("omega:theme", f);
  return () => window.removeEventListener("omega:theme", f);
};
const isDark = () => typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";
/** The dark sidebar (chrome "galaxy", opt-in) stays dark in the light theme too. */
const isDarkChrome = () => isDark() || (typeof document !== "undefined" && document.documentElement.dataset.chrome === "galaxy");
const Chrome = createContext(false);
/** Icons inside are drawn on the window chrome (sidebar, top bar, narrow bar): dark whenever the chrome is. */
export function OnChrome({ children }: { children: ReactNode }) {
  return <Chrome.Provider value>{children}</Chrome.Provider>;
}
const useDark = () => {
  const chrome = useContext(Chrome);
  return useSyncExternalStore(subscribeTheme, chrome ? isDarkChrome : isDark, () => false);
};

/**
 * The icon of the site at `url`, in this order: a path-specific bundled icon; the icon a web tab
 * taught (or Rust resolved, for a site with nothing bundled); the live tab's reported icon; the
 * bundled icon; in a plain browser the site's /favicon.ico; else a monogram. `hint`: the icon URL a live web tab reported (used until the
 * resolved one is there). `label`: whose first letter the monogram shows (else the host's).
 * Always drawn at full opacity, unfiltered: the CSS keeps `.site-icon` out of the dimmed `.ti` rules.
 */
/** The catalog app at `url`'s site, for its lucide icon. */
const appIconAt = (url: string) => {
  const k = siteKey(url);
  return k ? catalog.apps.find((a) => !a.page && siteKey(a.url) === k)?.icon : undefined;
};

export function SiteIcon({
  url, hint, label, size = 15, className = "ti",
}: { url: string; hint?: string | null; label?: string; size?: number; className?: string }) {
  const shared = hasSharedIcon(url) ? appIconAt(url) : undefined;
  if (shared) return <Icon name={shared} size={size} className={`${className} app-glyph`} />;
  return <OwnSiteIcon url={url} hint={hint} label={label} size={size} className={className} />;
}

function OwnSiteIcon({
  url, hint, label, size, className,
}: { url: string; hint?: string | null; label?: string; size: number; className: string }) {
  const data = useFavicon(url);
  const own = bundledFavicon(url, useDark());
  const [failed, setFailed] = useState<string[]>([]);
  const browser = !hasResolver();
  const origin = originOf(url);
  // What the live site said (a tab taught it, Rust resolved it, the tab reported it) is newer than
  // what shipped, except that a path-specific bundled icon beats a site-wide one.
  const ordered = own?.specific ? [own.src, data, hint] : [data, hint, own?.src];
  const candidates = [...ordered, browser && origin && siteKey(url) ? `${origin}/favicon.ico` : null].filter(
    (c, i, all): c is string => !!c && all.indexOf(c) === i,
  );
  const src = candidates.find((c) => !failed.includes(c));
  if (src)
    return (
      <img
        className={`${className} favicon site-icon`}
        src={src}
        alt=""
        width={size}
        height={size}
        draggable={false}
        data-site={siteKey(url) ?? undefined}
        onError={() => setFailed((f) => [...f, src])}
      />
    );
  // Still asking Rust: hold the space (no monogram flash before a cached icon arrives).
  if (data === undefined && !own && !browser && siteKey(url))
    return <span className={`${className} favicon-wait site-icon`} style={{ width: size, height: size }} aria-hidden />;
  const m = monogram(url, label);
  return (
    <span
      className={`${className} monogram site-icon`}
      style={{ width: size, height: size, background: m.color, color: "#fff", fontSize: Math.round(size * 0.62) }}
      data-site={siteKey(url) ?? undefined}
      aria-hidden
    >
      {m.letter}
    </span>
  );
}

/** The live site a tab shows: a web tab's current address, an app tab's app; else undefined. */
export function siteOfTab(tab: Pick<Tab, "page">): string | undefined {
  if (tab.page.kind === "web") return tab.page.params?.url;
  if (tab.page.kind === "app") return tab.page.params?.url || appDef(tab.page.params?.app)?.url;
  return undefined;
}

/** A tab's icon: its site's for a web or app tab (by its current address), the record kind's for a
 * record tab (a lot shows the lot icon, as in ⌘K and the record's header), else its page's lucide icon. */
export function TabGlyph({ tab, size = 15, className = "ti", icon }: { tab: Pick<Tab, "page" | "title">; size?: number; className?: string; icon?: string }) {
  const url = siteOfTab(tab);
  if (url && siteKey(url)) return <SiteIcon url={url} hint={tab.page.params?.favicon} label={tab.title} size={size} className={className} />;
  if (!icon && tab.page.kind === "os.entity" && tab.page.params?.type) {
    const K = kindIcon(tab.page.params.type);
    return <K size={size} strokeWidth={1.75} className={className} aria-hidden />;
  }
  return <Icon name={icon ?? iconForTab(tab as Tab)} size={size} className={className} />;
}
