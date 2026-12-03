// Where this build runs. `npm run build:web` (vite --mode web) makes the production web app the
// Omegastar server serves at /app/ (same origin as /api/v1, signed in by its SSO cookie). It has
// no Rust and no site network: Commission scans through the site relay; Orb (a local CLI) is left out.
// The EMU pages stay: the site twin is framed from this computer (127.0.0.1), EMU Global shows its card.

import type { Catalog } from "./types";

/** The production web build (served at /app/), not the desktop app or `npm run dev:web`. */
export const isWebDeploy = import.meta.env.MODE === "web";

/** Running inside a Tauri webview (desktop or mobile). `isDesktop` in omega/index.ts means the same: the Rust bridge. */
export const isTauriApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The phone/tablet OS when this is the Tauri mobile app (iOS or Android), else null. */
export const mobileOS: "ios" | "android" | null = (() => {
  if (!isTauriApp || typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "android";
  // iPadOS reports a Mac UA; a Tauri webview with touch points on "Mac" is the iOS app.
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1)) return "ios";
  return null;
})();

/** The iOS/Android app (Tauri mobile): the Rust bridge is there, desktop-only surfaces are not. */
export const isMobileApp = mobileOS !== null;

/** What this build can do. Pages and settings branch on these, never on the OS directly. */
export const caps = {
  /** Web tabs as child webviews over the window (desktop Window::add_child). Mobile opens the system browser. */
  childWebviews: isTauriApp && !isMobileApp,
  /** The local MCP server agents connect to (127.0.0.1). */
  localMcp: isTauriApp && !isMobileApp,
  /** Saved logins (Settings › Passwords, crates/omega-vault). */
  vault: isTauriApp && !isMobileApp,
  /** In-app updates from the signed feed; the stores update the mobile app. */
  updater: isTauriApp && !isMobileApp,
  /** Direct calls to a site EMS on the local network (Commission, Sites). Mobile goes through the site relay. */
  directSiteEms: isTauriApp && !isMobileApp,
  /** Real filesystem paths and folders (open folder, watch a directory). */
  nativePaths: isTauriApp && !isMobileApp,
} as const;

/** Page kinds the mobile app leaves out: Orb (local OrbLang files and the local `orb` CLI). */
export const MOBILE_HIDDEN_KINDS: ReadonlySet<string> = new Set(["orb.studio"]);

/** Page kinds the web build leaves out: Orb (local OrbLang files and the local `orb` CLI). */
export const WEB_HIDDEN_KINDS: ReadonlySet<string> = new Set(["orb.studio"]);

/** True for a page kind this build doesn't have. */
export const isHiddenKind = (kind: string) =>
  (isWebDeploy && WEB_HIDDEN_KINDS.has(kind)) || (isMobileApp && MOBILE_HIDDEN_KINDS.has(kind));

/** The catalog without the hidden kinds: not offered, not pinned in a fresh space, not openable. */
export function webCatalog(c: Catalog, hidden: ReadonlySet<string> = WEB_HIDDEN_KINDS): Catalog {
  return {
    ...c,
    spaces: c.spaces.map((s) => ({ ...s, nav: s.nav.filter((e) => !hidden.has(e.kind)) })),
    global: c.global.filter((e) => !hidden.has(e.kind)),
    pages: c.pages.filter((p) => !hidden.has(p.kind)),
  };
}

const BASE = (import.meta.env.BASE_URL ?? "/").replace(/\/?$/, "/");

/** A file in public/ by its root path ("/brand/x.png"), under the build's base ("/app/" on the web). */
export const asset = (path: string) => BASE + path.replace(/^\/+/, "");
