// Pure helpers for web tabs: what a typed line means, and what to call a site.

import { catalog } from "../../omega";
import { normalizeUrl } from "../embed/embed";

const URLISH = /^[a-z][a-z0-9+.-]*:\/\//i;
const HOSTISH = /^[^\s]+\.[a-z]{2,}(\/|$|:)/i;
const LOCALISH = /^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i;

/** A typed line as a web address: the URL it names, else a Google search for it (as the palette does). Null when empty. */
export function addressOrSearch(input: string): string | null {
  const q = input.trim();
  if (!q) return null;
  const looksLikeUrl = URLISH.test(q) || (HOSTISH.test(q) && !/\s/.test(q)) || LOCALISH.test(q);
  const url = looksLikeUrl ? normalizeUrl(q) : null;
  return url ?? `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}

/**
 * What's wrong with a typed address that starts like one ("http://exa mple .com/"), in a sentence; null
 * when it is fine or isn't an address at all (plain words are a search).
 */
export function addressProblem(input: string): string | null {
  const q = input.trim();
  if (!URLISH.test(q)) return null;
  if (/\s/.test(q)) return "That address has spaces in it. Take them out, or type words without http:// to search.";
  return normalizeUrl(q) ? null : "That isn't a web address. Try something like exowatt.com.";
}

/** The words of a Google search address ("p3 lens"), else null. */
export function searchOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/(^|\.)google\.[a-z.]+$/i.test(u.hostname) || u.pathname !== "/search") return null;
    return u.searchParams.get("q")?.trim() || null;
  } catch {
    return null;
  }
}

/** The site's host without "www.": "exowatt.zip.com". */
export function siteHost(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** What to call a site: the tab's own title (a bookmark's "Zip") unless it is just the address; an Exowatt app by its name (as the sidebar does). */
export function siteName(title: string | null | undefined, url: string): string {
  const host = siteHost(url);
  const t = (title ?? "").trim();
  if (!t || t === url || t.replace(/^www\./, "") === host || /^https?:\/\//i.test(t)) return appName(url) || host || "this site";
  return t;
}

/** "Gate" for https://gate.apps.exowatt.com/…: the catalog's name for an Exowatt app's host. */
function appName(url: string): string {
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    return "";
  }
  return catalog.apps.find((a) => !a.page && a.url.includes(`//${host}/`))?.title ?? "";
}
