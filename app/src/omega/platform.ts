// Where this build runs. `npm run build:web` (vite --mode web) makes the production web app the
// Omegastar server serves at /app/ (same origin as /api/v1, signed in by its SSO cookie). It has
// no Rust and no site network: Commission scans through the site relay; Orb (a local CLI) is left out.
// The EMU pages stay: the site twin is framed from this computer (127.0.0.1), EMU Global shows its card.

import type { Catalog } from "./types";

/** The production web build (served at /app/), not the desktop app or `npm run dev:web`. */
export const isWebDeploy = import.meta.env.MODE === "web";

/** Page kinds the web build leaves out: Orb (local OrbLang files and the local `orb` CLI). */
export const WEB_HIDDEN_KINDS: ReadonlySet<string> = new Set(["orb.studio"]);

/** True for a page kind this build doesn't have. */
export const isHiddenKind = (kind: string) => isWebDeploy && WEB_HIDDEN_KINDS.has(kind);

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
