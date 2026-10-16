// Plain REST reads of Omegastar for the pages that page through whole lists (At a glance, Wiring &
// cables, Unit): one call through connect.ts (Rust in the app, same origin in the web build, the
// dev proxy on the dev server), `next_cursor` paging, and whether this window can read live at all.

import { isDesktop } from ".";
import { devProxy, request, type Method, type Reply } from "./connect";
import { isWebDeploy } from "./platform";
import { hasOmegastarKey, type Settings } from "./settings";

/** One Omegastar call (the real one, or a fake in tests). Rejects with a ConnectError. */
export type Call = (method: Method, path: string, body?: unknown) => Promise<Reply>;

export const omegastarCall: Call = (method, path, body) => request("omegastar", method, path, body);

/** What live reads still need (empty = ready): the desktop app with a URL and a key, the web build, or the dev proxy. */
export function omegastarGaps(s: Settings | null): string[] {
  if (devProxy()?.omegastar || (!isDesktop && isWebDeploy)) return [];
  if (!s) return ["settings"];
  const gaps: string[] = [];
  if (!isDesktop) gaps.push("the desktop app");
  if (!s.omegastar.url) gaps.push("Omegastar URL");
  if (!hasOmegastarKey(s)) gaps.push("Omegastar key");
  return gaps;
}

/** Whether this window can read Omegastar now. Pages without it show a sign-in state, never bundled data. */
export const omegastarReady = (s: Settings | null): boolean => omegastarGaps(s).length === 0;

/** The page's line when it can't read: "Sign in to Omegastar (needs Omegastar key)." */
export function signInLine(s: Settings | null): string {
  const gaps = omegastarGaps(s);
  if (gaps.includes("the desktop app")) return "This page reads Omegastar live: open it in the desktop app or on omegastar.exowatt.com/app.";
  return `Sign in to Omegastar to read it live${gaps.length ? ` (needs ${gaps.join(", ")})` : ""}.`;
}

/** The Omegastar host the pages name in their Live pill. */
export function omegastarHost(s: Settings | null): string {
  const d = devProxy();
  if (d?.omegastar) return `${d.omegastar} (dev proxy)`;
  if (!isDesktop && isWebDeploy) return location.host;
  const url = s?.omegastar.url ?? "";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** `{items: [...]}` or a bare array. */
function listItems(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const d = (raw && typeof raw === "object" ? raw : {}) as { items?: unknown; data?: unknown };
  return Array.isArray(d.items) ? d.items : Array.isArray(d.data) ? d.data : [];
}

const nextCursor = (raw: unknown): string | null => {
  const c = (raw as { next_cursor?: unknown } | null)?.next_cursor;
  return typeof c === "string" && c ? c : null;
};

/** Pages of 200 followed per list at most. */
export const MAX_PAGES = 25;

/** Every item of an Omegastar list, following `next_cursor` up to `maxPages`. */
export async function listPages<T>(
  call: Call,
  path: string,
  query: Record<string, string> = {},
  maxPages = MAX_PAGES,
): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({ limit: "200", ...query });
    if (cursor) q.set("cursor", cursor);
    const r = await call("GET", `${path}?${q}`);
    items.push(...(listItems(r.body) as T[]));
    cursor = nextCursor(r.body);
    if (!cursor) return { items, truncated: false };
  }
  return { items, truncated: true };
}
