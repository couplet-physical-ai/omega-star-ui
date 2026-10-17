// The one link builder: the https address of exactly what a tab shows, and the web app's address
// bar for it. Records → /e/{type}/{id}, pages → /app/p/{kind}?view, server canvases → /c/{id},
// sites (web/app tabs) → their own address. Params pass deepLink.ts linkParams (no URLs, no files).
// A page link also names its tab's space (?space=), so an Overview opens as that space's.

import type { PageRef, Tab } from "../../omega/types";
import { OMEGASTAR_URL } from "../../omega/settings";
import { isWebDeploy } from "../../omega/platform";
import { appLink, MAX_LINK, pageToLink, webLink, type DeepLink } from "../deepLink";

/** The link with its last params dropped until `build(link)` fits in MAX_LINK. */
export function fitLink(l: DeepLink, build: (l: DeepLink) => string): DeepLink {
  const params = l.kind === "entity" ? l.params : l.kind === "page" ? l.page.params : undefined;
  if (!params || build(l).length <= MAX_LINK) return l;
  const keys = Object.keys(params);
  const cut = Object.fromEntries(keys.slice(0, -1).map((k) => [k, params[k]]));
  const next = keys.length > 1 ? cut : undefined;
  const shorter: DeepLink =
    l.kind === "entity" ? { ...l, params: next } : l.kind === "page" ? { ...l, page: next ? { kind: l.page.kind, params: next } : { kind: l.page.kind } } : l;
  if (l.kind === "entity" && !next) delete (shorter as { params?: unknown }).params;
  return fitLink(shorter, build);
}

const siteUrl = (page: PageRef): string | null => {
  const url = page.params?.url ?? "";
  return /^https?:\/\//i.test(url) ? url : null;
};

/** A tab as a link sees it: its page, and the id of the space it is in (records and canvases ignore it). */
export type LinkTab = Pick<Tab, "page"> & { space?: string | null };

/** The canonical https link for a tab (on `server`), or null when the view has none (a local board). */
export function linkFor(tab: LinkTab, server: string = OMEGASTAR_URL): string | null {
  if (tab.page.kind === "web" || tab.page.kind === "app") return siteUrl(tab.page);
  const l = pageToLink(tab.page, tab.space);
  return l ? webLink(fitLink(l, (x) => webLink(x, server)), server) : null;
}

/** The omegastar:// link for a tab, or null (a site or a local board). */
export function appLinkFor(tab: LinkTab): string | null {
  const l = pageToLink(tab.page, tab.space);
  return l ? appLink(fitLink(l, appLink)) : null;
}

/** The web app's address for a page in `space`, under its base ("/app/" deployed, "/" on a dev server). */
export function addressFor(page: PageRef, base: string, space?: string | null): string {
  const root = base.replace(/\/?$/, "/");
  const l = page.kind === "web" || page.kind === "app" ? null : pageToLink(page, space);
  if (!l) return root;
  const full = webLink(fitLink(l, (x) => webLink(x, "")), "");
  // /e/… and /c/… are the server's own pages: the app keeps them under its base.
  return l.kind === "page" ? `${root}${full.slice("/app/".length)}` : `${root}${full.slice(1)}`;
}

/** Where shared links point: the web app's own server, else Settings › Omegastar (production by default). */
export function linkServer(settingsUrl: string | null | undefined): string {
  if (isWebDeploy && typeof location !== "undefined") return location.origin;
  return (settingsUrl || OMEGASTAR_URL).replace(/\/+$/, "").replace(/\/api\/v1$/, "");
}
