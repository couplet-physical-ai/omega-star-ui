// A real website's icon in its own colours (./favicons.ts resolves it), or its monogram; and
// TabGlyph, a tab's icon wherever one is drawn: the site's icon for a web tab, the lucide icon
// for our own pages.
import { useState } from "react";
import type { Tab } from "../omega";
import { Icon } from "./Icon";
import { hasResolver, monogram, siteKey, useFavicon } from "./favicons";
import { iconForTab } from "./pageMeta";
import "./favicon.css";

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

/**
 * The icon of the site at `url`. `hint`: the icon URL a live web tab reported (used until the
 * resolved one is there). `label`: whose first letter the monogram shows (else the host's).
 * Always drawn at full opacity, unfiltered: the CSS keeps `.site-icon` out of the dimmed `.ti` rules.
 */
export function SiteIcon({
  url, hint, label, size = 15, className = "ti",
}: { url: string; hint?: string | null; label?: string; size?: number; className?: string }) {
  const data = useFavicon(url);
  const [failed, setFailed] = useState<string[]>([]);
  const browser = !hasResolver();
  const origin = originOf(url);
  const candidates = [data, hint, browser && origin && siteKey(url) ? `${origin}/favicon.ico` : null].filter(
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
  if (data === undefined && !browser && siteKey(url))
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

/** A tab's icon: its site's for a web tab (by its current address), else its page's lucide icon. */
export function TabGlyph({ tab, size = 15, className = "ti", icon }: { tab: Tab; size?: number; className?: string; icon?: string }) {
  const url = tab.page.kind === "web" ? tab.page.params?.url : undefined;
  if (url && siteKey(url)) return <SiteIcon url={url} hint={tab.page.params?.favicon} label={tab.title} size={size} className={className} />;
  return <Icon name={icon ?? iconForTab(tab)} size={size} className={className} />;
}
