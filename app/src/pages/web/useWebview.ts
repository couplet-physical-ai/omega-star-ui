// The native child webview behind a page's body (desktop only): placed over `host` while shown,
// hidden while not, navigated when `url` changes, closed when the page goes. Web tabs and remote
// internal-app tabs (EmbedPage) both use it; see ./webtab.ts for the Rust side.

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { isDesktop } from "../../omega";
import { startCoverWatch, webtabs, type Bounds, type NavAction } from "./webtab";

/** How often the pane's place is checked while shown, beyond resize events (a sidebar drag, a split). */
const WATCH_MS = 500;

const boundsOf = (el: HTMLElement): Bounds => {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
};
const sameBounds = (a: Bounds | null, b: Bounds) => !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

export interface Webview {
  /** The page is loading (Rust's load events). */
  loading: boolean;
  /** Where the page is now (after links and redirects), or null before the first event. */
  pageUrl: string | null;
  /** Bumped each time a load finishes: pages that look at the document wait for it. */
  loads: number;
  nav(action: NavAction): void;
}

/**
 * `on`: this page uses a native webview at all (desktop, an address). `show`: it is on screen now
 * (the tab is visible and the page isn't covering it with a card of its own).
 */
export function useWebview(id: string, url: string, on: boolean, show: boolean, host: RefObject<HTMLElement | null>): Webview {
  const live = isDesktop && on && !!url;
  const [loading, setLoading] = useState(false);
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
  const last = useRef<Bounds | null>(null);
  // The url the webview was placed with: Rust never navigates on place, so a changed param
  // (the address bar, a tool's tab_update) is sent as a navigation.
  const placedUrl = useRef<string | null>(null);
  const wasLoading = useRef(false);

  useEffect(() => {
    if (!live) return;
    startCoverWatch();
    if (!show) {
      last.current = null;
      void webtabs.hide(id).catch(() => {});
      return;
    }
    let dead = false;
    const sync = () => {
      const el = host.current;
      if (dead || !el) return;
      const b = boundsOf(el);
      if (sameBounds(last.current, b)) return;
      last.current = b;
      void webtabs
        .place(id, placedUrl.current ?? url, b)
        .then(() => {
          if (placedUrl.current === null) placedUrl.current = url;
        })
        .catch((e) => console.warn("[webtab] place", e));
    };
    sync();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    if (host.current) ro?.observe(host.current);
    window.addEventListener("resize", sync);
    const timer = setInterval(sync, WATCH_MS);
    return () => {
      dead = true;
      ro?.disconnect();
      window.removeEventListener("resize", sync);
      clearInterval(timer);
    };
  }, [id, live, show, url, host]);

  // A new url in the params (typed here, or set by a tool) navigates the live webview.
  useEffect(() => {
    if (!live || placedUrl.current === null || placedUrl.current === url) return;
    placedUrl.current = url;
    void webtabs.nav(id, "url", url).catch((e) => console.warn("[webtab] navigate", e));
  }, [id, url, live]);

  // Gone (the tab closed, or the page switched to a frame or a card for good): close it.
  useEffect(() => {
    if (!live) return;
    return () => {
      placedUrl.current = null;
      last.current = null;
      void webtabs.close(id).catch(() => {});
    };
  }, [id, live]);

  useEffect(
    () =>
      live
        ? webtabs.listen((e) => {
            if (e.id !== id) return;
            if (wasLoading.current && !e.loading) setLoads((n) => n + 1);
            wasLoading.current = e.loading;
            setLoading(e.loading);
            if (e.url) {
              placedUrl.current = e.url;
              setPageUrl(e.url);
            }
          })
        : undefined,
    [id, live],
  );

  const nav = useCallback((action: NavAction) => void webtabs.nav(id, action).catch(() => {}), [id]);
  return { loading, pageUrl, loads, nav };
}
