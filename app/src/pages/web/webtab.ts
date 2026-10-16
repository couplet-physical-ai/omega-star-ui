// Web tabs, window side: the native child webview Rust keeps over the page area
// (app/src-tauri/src/webtabs.rs). The page component tells Rust where its pane is (place), when
// it is hidden, and when it is gone; Rust owns the webview, its sleep (at most four live), its
// data store, and sends the page's title, url and favicon back into the tab through the session.
//
// Agents reach a web tab through the same page ops as any page: the bridge (omega/bridge) forwards
// snapshot/click/… for a web tab to `op`, which runs the page-side script Rust injected into the
// child (app/src/webtab/entry.ts, built to public/webtab.js and handed to Rust once, here).

import { isDesktop } from "../../omega";

type Args = Record<string, unknown>;

const invoke = async <T>(cmd: string, args: Args): Promise<T> => (await import("@tauri-apps/api/core")).invoke<T>(cmd, { args });

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WebTabEvent {
  id: string;
  url: string | null;
  title: string | null;
  loading: boolean;
}

export type NavAction = "back" | "forward" | "reload" | "stop" | "url";

let script: Promise<void> | null = null;

/** Hand Rust the page-side script once (every child webview created afterwards gets it). */
export function ensureScript(): Promise<void> {
  if (!isDesktop) return Promise.resolve();
  script ??= fetch("/webtab.js")
    .then((r) => {
      if (!r.ok) throw new Error(`webtab.js: ${r.status}`);
      return r.text();
    })
    .then((js) => invoke<null>("webtab_script_set", { js }))
    .then(() => undefined)
    .catch((e) => {
      console.warn("[webtab] the page-side script isn't available; agents can't read web tabs", e);
      script = null;
    });
  return script;
}

export const webtabs = {
  async place(id: string, url: string, b: Bounds): Promise<{ created: boolean }> {
    await ensureScript();
    return invoke("webtab_place", { id, url, x: b.x, y: b.y, w: Math.max(1, b.w), h: Math.max(1, b.h) });
  },
  hide: (id: string) => invoke<null>("webtab_hide", { id }),
  close: (id: string) => invoke<null>("webtab_close", { id }),
  nav: (id: string, action: NavAction, url?: string) => invoke<null>("webtab_nav", { id, action, url }),
  status: (id: string) => invoke<{ live: boolean; url?: string; title?: string; loading: boolean }>("webtab_status", { id }),
  /** Run a page op (snapshot, click, jev_observe, …) inside the tab's webview. */
  op: (id: string, op: string, args: Args, title?: string) => invoke<unknown>("webtab_op", { id, op, args, title }),
  cover: (covered: boolean) => invoke<null>("webtab_cover", { covered }),
  /** Rust's `webtab` event: the page's url/title/loading as it changes. */
  listen(fn: (e: WebTabEvent) => void): () => void {
    if (!isDesktop) return () => {};
    let off: (() => void) | null = null;
    let dead = false;
    import("@tauri-apps/api/event").then((e) => e.listen<WebTabEvent>("webtab", (ev) => fn(ev.payload)).then((u) => (dead ? u() : (off = u))));
    return () => {
      dead = true;
      off?.();
    };
  },
};

/** What covers the page area: the palette and dialogs (`.pal-scrim`) and context menus (`.menu`). */
export const COVER_SELECTOR = ".pal-scrim, .menu";

let watching = false;
let covered = false;

/**
 * A native webview draws over everything, so while a dialog, the palette or a menu is open the
 * child webviews are hidden (Rust re-shows the ones that were shown). Watches the body for the
 * overlays' elements; started by the first web tab.
 */
export function startCoverWatch() {
  if (watching || !isDesktop || typeof MutationObserver === "undefined") return;
  watching = true;
  const check = () => {
    const now = !!document.querySelector(COVER_SELECTOR);
    if (now !== covered) {
      covered = now;
      void webtabs.cover(now).catch(() => {});
    }
  };
  new MutationObserver(check).observe(document.body, { childList: true, subtree: true });
  check();
}

export const isCovered = () => covered;

/** For tests: whether `root` currently holds something that covers the page area. */
export const coveredIn = (root: ParentNode) => !!root.querySelector(COVER_SELECTOR);
