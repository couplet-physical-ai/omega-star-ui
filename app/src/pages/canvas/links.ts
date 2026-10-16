// Links clicked on a board: our own (omegastar://, the server's /c/ pages) open here as tabs;
// Copper's canvas links never launch Copper; anything else opens as before.

import { entityPage, offerJoin, parseDeepLink, type DeepLink } from "../../shell/deepLink";
import type { PageRef } from "../../omega/types";

const WEB_CANVAS = /^\/c\/(join\/)?([^/]+)\/?$/;
const COPPER_CANVAS = /^\s*copper:\/\/canvas(\/|$)/i;

function sameOrigin(u: URL, server: string): boolean {
  try {
    return u.origin === new URL(server).origin;
  } catch {
    return false;
  }
}

/** `<server>/c/<id>` and `<server>/c/join/<token>`, read as the omegastar:// link they redirect to. */
export function webCanvasLink(url: string, server: string | null | undefined): DeepLink | null {
  if (!server || !URL.canParse(url)) return null;
  const u = new URL(url);
  const m = sameOrigin(u, server) ? WEB_CANVAS.exec(u.pathname) : null;
  return m ? parseDeepLink(`omegastar://canvas/${m[1] ?? ""}${m[2]}`) : null;
}

export function pageFor(l: DeepLink): PageRef {
  if (l.kind === "entity") return entityPage(l);
  if (l.kind === "canvas") return { kind: "canvas", params: { canvas: l.id } };
  if (l.kind === "page") return l.page;
  return { kind: "canvas", params: { join: offerJoin(l.token) } };
}

export type LinkRoute = { page: PageRef } | { blocked: true } | { external: string };

/** Where a link clicked on a board goes. */
export function routeLink(url: string, server: string | null | undefined): LinkRoute {
  const ours = parseDeepLink(url) ?? webCanvasLink(url, server);
  if (ours) return { page: pageFor(ours) };
  if (COPPER_CANVAS.test(url) || /^\s*omegastar:/i.test(url)) return { blocked: true };
  if (/^https?:/i.test(url)) return { page: { kind: "app", params: { url } } };
  return { external: url };
}
