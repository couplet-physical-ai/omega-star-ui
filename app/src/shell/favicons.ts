// Site icons for every real website row (pinned sites, site bookmarks, web tabs, the palette, the
// web toolbar), in their own colours, before the site has ever been opened.
//
// On the desktop Rust resolves them (`favicon_for`, app/src-tauri/src/favicons.rs: the page's
// <link rel=icon>, else /favicon.ico, cached on disk for a week) and answers a data: URL, or null
// when the site gave none we can trust (an SSO-gated internal app before its tab has loaded once):
// the row draws a monogram then. A web tab that loads tells Rust its own icon, which arrives here
// as the `favicon` event and replaces the monogram everywhere. Asked once per site per run.
//
// In a plain browser (npm run dev:web, no Rust) there is no resolver: rows use the site's
// /favicon.ico directly, with the monogram if that fails. Never a third-party favicon service.

import { useEffect, useSyncExternalStore } from "react";
import { isDesktop, type Session } from "../omega";
import { activeSpace } from "./session";

/** Resolves a page URL to its site's icon (a data: URL), or null. */
export type Resolver = (url: string) => Promise<string | null>;

const desktopResolver: Resolver = async (url) =>
  (await import("@tauri-apps/api/core")).invoke<string | null>("favicon_for", { args: { url } });

let resolver: Resolver | null = isDesktop ? desktopResolver : null;
/** Site key → its icon (a data: URL), or null: the site gave none (draw a monogram). */
const icons = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

/**
 * A URL's site: `scheme://host[:port]` with a leading `www.` dropped (github.com and
 * www.github.com share one icon). The same key as Rust's `site_key`. Null for non-http(s).
 */
export function siteKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    return `${u.protocol}//${host}${u.port ? `:${u.port}` : ""}`;
  } catch {
    return null;
  }
}

/** Whether icons come from Rust (else rows load the site's /favicon.ico themselves). */
export const hasResolver = () => resolver !== null;

/** Set a site's icon (a web tab reported it). */
export function setFavicon(key: string, data: string | null) {
  if (!data?.startsWith("data:")) return;
  if (icons.get(key) === data) return;
  icons.set(key, data);
  notify();
}

/** Ask for a site's icon, once per site: a later call joins the first. */
export function requestFavicon(url: string): Promise<string | null> | null {
  const key = siteKey(url);
  if (!key || !resolver) return null;
  if (icons.has(key)) return Promise.resolve(icons.get(key) ?? null);
  let p = inflight.get(key);
  if (!p) {
    p = resolver(url)
      .catch(() => null)
      .then((d) => {
        inflight.delete(key);
        const v = typeof d === "string" && d.startsWith("data:") ? d : null;
        // A tab's report that came in meanwhile beats "none".
        if (v || !icons.has(key)) {
          icons.set(key, v);
          notify();
        }
        return icons.get(key) ?? null;
      });
    inflight.set(key, p);
  }
  return p;
}

let listening = false;
/** Rust's `favicon` event (`{ key, data }`): a web tab taught us a site's own icon. */
function listenOnce() {
  if (listening || !isDesktop) return;
  listening = true;
  void import("@tauri-apps/api/event")
    .then((e) => e.listen<{ key: string; data: string }>("favicon", (ev) => setFavicon(ev.payload.key, ev.payload.data)))
    .catch(() => {
      listening = false;
    });
}

/**
 * The icon for `url`'s site: a data: URL, null when the site has none (draw a monogram), or
 * undefined while it is being asked for (or there is no resolver: a plain browser).
 */
export function useFavicon(url: string | null | undefined): string | null | undefined {
  const key = siteKey(url);
  const value = useSyncExternalStore(subscribe, () => (key ? icons.get(key) : undefined));
  useEffect(() => {
    listenOnce();
    if (url && key && !icons.has(key)) void requestFavicon(url);
  }, [url, key]);
  return value;
}

/** At most this many sites are asked at once while prefetching. */
const PREFETCH_AT_ONCE = 4;

/**
 * Ask for these sites' icons when the window is idle (the active space's site bookmarks and
 * pinned sites), a few at a time, skipping ones already known. Returns a cancel.
 */
export function prefetchFavicons(urls: string[]): () => void {
  if (!resolver) return () => {};
  const seen = new Set<string>();
  const todo = urls.filter((u) => {
    const k = siteKey(u);
    if (!k || seen.has(k) || icons.has(k) || inflight.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (!todo.length) return () => {};
  let dead = false;
  const run = () => {
    const next = (): Promise<void> | void => {
      const u = todo.shift();
      if (dead || !u) return;
      return Promise.resolve(requestFavicon(u)).then(next, next);
    };
    for (let i = 0; i < PREFETCH_AT_ONCE; i++) void next();
  };
  const w = typeof window !== "undefined" ? (window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void }) : null;
  if (w?.requestIdleCallback) {
    const h = w.requestIdleCallback(run, { timeout: 2000 });
    return () => {
      dead = true;
      w.cancelIdleCallback?.(h);
    };
  }
  const t = setTimeout(run, 200);
  return () => {
    dead = true;
    clearTimeout(t);
  };
}

/**
 * Every real website the session keeps, the active space's first: each space's pinned sites,
 * site bookmarks and open web tabs.
 */
export function sessionSiteUrls(session: Session): string[] {
  const first = activeSpace(session);
  const spaces = [first, ...session.spaces.filter((s) => s !== first)];
  const out: (string | undefined)[] = [];
  for (const sp of spaces) {
    const tabs = [...sp.pinned, ...sp.tabs].map((id) => session.tabsById[id]).filter((t) => t?.page.kind === "web");
    out.push(...tabs.slice(0, sp.pinned.length).map((t) => t.page.params?.url));
    out.push(...sp.bookmarks.filter((b) => b.page.kind === "web").map((b) => b.page.params?.url));
    out.push(...tabs.slice(sp.pinned.length).map((t) => t.page.params?.url));
  }
  return out.filter((u): u is string => !!siteKey(u));
}

/** Prefetch every site's icon at idle after launch (again when the sites change), active space first. */
export function usePrefetchFavicons(session: Session | null | undefined) {
  const urls = session ? [...new Set(sessionSiteUrls(session).map((u) => siteKey(u)!))].join("\n") : "";
  useEffect(() => (urls ? prefetchFavicons(urls.split("\n")) : undefined), [urls]);
}

/** A monogram for a site with no icon (the last resort, until its tab loads once): a letter (the label's, else the host's) on a colour hashed from the host. */
export function monogram(url: string | null | undefined, label?: string): { letter: string; color: string } {
  const key = siteKey(url) ?? "";
  const host = key.replace(/^https?:\/\//, "");
  const from = (label && /[\p{L}\p{N}]/u.test(label) ? label : host) || "?";
  const letter = (from.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();
  let h = 0;
  for (const ch of host) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { letter, color: `hsl(${h % 360} 78% 46%)` }; // saturated: never a grey tile
}

/** For tests: use `r` as the resolver (null: a plain browser) and forget every icon. */
export function __setFaviconResolverForTest(r: Resolver | null) {
  resolver = r;
  icons.clear();
  inflight.clear();
  notify();
}
