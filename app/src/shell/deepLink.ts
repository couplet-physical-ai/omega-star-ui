// omegastar:// links: open/{type}/{id} (an Omegastar entity card), canvas/{id} and canvas/join/{token}.
// Rust (src-tauri deep_link.rs) focuses the window and emits `deep_link`; this opens the tab. Never Copper.
// The web app takes /app/e/{type}/{id}. A fragment (#timeline) is accepted and ignored: a link lands at the top.
// It also takes /app/?open={kind} for a few pages (page/{kind}): a paired iPad lands on Commission, camera on.
// Links wait here (memory + sessionStorage) until the shell is up and signed in, then App opens them.

import type { Op, OpArgs, PageRef, Session } from "../omega/types";
import { askTop } from "../pages/entity/pinTop";

/** Entity kinds the `os.entity` page shows (singular, as the server's `/e/{type}/{id}` cards). */
export const ENTITY_TYPES = [
  "part", "part_revision", "serial", "lot", "site", "installed_asset",
  "ncr", "fault", "work_order", "commissioning", "location", "person", "connection", "document",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];
export interface EntityLink {
  type: EntityType;
  id: string;
}

/** What a link names: an entity, a canvas, a canvas share link to join, or one of the WEB_PAGES. */
export type DeepLink =
  | ({ kind: "entity" } & EntityLink)
  | { kind: "canvas"; id: string }
  | { kind: "canvasJoin"; token: string }
  | { kind: "page"; page: PageRef };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const TAIL = "\\/?(?:[?#].*)?$";
const LINK = new RegExp(`^omegastar:\\/\\/open\\/([a-z_]+)\\/(${UUID})${TAIL}`, "i");
const CANVAS = new RegExp(`^omegastar:\\/\\/canvas\\/(${UUID})${TAIL}`, "i");
// A share-link token is 43 base64url characters (the server's 32 random bytes); its case matters.
const JOIN = new RegExp(`^omegastar:\\/\\/canvas\\/join\\/([A-Za-z0-9_-]{43})${TAIL}`, "i");
const PAGE = new RegExp(`^omegastar:\\/\\/page\\/([a-z]+\\.[a-z]+)(?:\\?([a-z=&0-9]*))?$`);
const TYPES = new Set<string>(ENTITY_TYPES);
/** Longer than this can't be one of our links (deep_link.rs drops them too). */
export const MAX_LINK = 256;

function parseEntity(raw: string): DeepLink | null {
  const m = LINK.exec(raw);
  if (!m || !TYPES.has(m[1])) return null;
  return { kind: "entity", type: m[1] as EntityType, id: m[2].toLowerCase() };
}

function parseCanvas(raw: string): DeepLink | null {
  const join = JOIN.exec(raw);
  if (join) return { kind: "canvasJoin", token: join[1] };
  const m = CANVAS.exec(raw);
  return m ? { kind: "canvas", id: m[1].toLowerCase() } : null;
}

/** Pages a link may open by kind (`omegastar://page/{kind}`, `/app/?open={kind}`), with the switches each takes. */
const WEB_PAGES: Record<string, readonly string[]> = { "deploy.commission": ["camera"], "deploy.sites": [], "deploy.transit": [], "exodyne.glance": [] };

/** One of WEB_PAGES with only its own switches (each "1"), or null. */
function pageLink(kind: string, q: URLSearchParams): DeepLink | null {
  if (!Object.hasOwn(WEB_PAGES, kind)) return null;
  const on = WEB_PAGES[kind].filter((k) => q.get(k) === "1");
  return { kind: "page", page: on.length ? { kind, params: Object.fromEntries(on.map((k) => [k, "1"])) } : { kind } };
}

function parsePage(raw: string): DeepLink | null {
  const m = PAGE.exec(raw);
  return m ? pageLink(m[1], new URLSearchParams(m[2] ?? "")) : null;
}

/** What a link names, or null for anything that isn't exactly one of our links. */
export function parseDeepLink(raw: unknown): DeepLink | null {
  if (typeof raw !== "string" || raw.length > MAX_LINK) return null;
  const s = raw.trim();
  return parseEntity(s) ?? parseCanvas(s) ?? parsePage(s);
}

export const entityPage = (l: EntityLink): PageRef => ({ kind: "os.entity", params: { type: l.type, id: l.id } });

const WEB_ENTITY = new RegExp(`^(?:/app)?/e/([a-z_]+)/(${UUID})/?$`, "i");

/** The web app opened at `/app/e/{type}/{id}` (any `#…` ignored): the entity link it names. */
export function webEntityLink(loc: { pathname: string; hash?: string }): DeepLink | null {
  const m = WEB_ENTITY.exec(loc.pathname);
  return m ? parseEntity(`omegastar://open/${m[1]}/${m[2]}`) : null;
}

/** The web app opened at `/app/?open={kind}`: the page it names, or null. */
export function webPageLink(loc: { search: string }): DeepLink | null {
  const q = new URLSearchParams(loc.search);
  return pageLink(q.get("open") ?? "", q);
}

/** The address that opens `kind` in the web app at `appBase` (".../app/"). */
export const webPageUrl = (appBase: string, kind: string, params: Record<string, string> = {}) =>
  `${appBase.replace(/\/?$/, "/")}?${new URLSearchParams({ open: kind, ...params })}`;

function findTab(s: Session, hit: (p: PageRef) => boolean): string | null {
  const sp = s.spaces.find((x) => x.id === s.activeSpace);
  const ids = sp ? [...sp.pinned, ...sp.tabs] : [];
  return ids.find((id) => {
    const p = s.tabsById[id]?.page;
    return !!p && hit(p);
  }) ?? null;
}

/** The active space's tab already showing this entity, if any. */
export function findEntityTab(s: Session, l: EntityLink): string | null {
  return findTab(s, (p) => p.kind === "os.entity" && p.params?.type === l.type && p.params?.id === l.id);
}

/** The active space's tab already showing this canvas, if any. */
export function findCanvasTab(s: Session, id: string): string | null {
  return findTab(s, (p) => p.kind === "canvas" && p.params?.canvas === id);
}

type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<unknown>;

/** Select the entity's tab in the current space (back at its top), or open one there. */
export function openEntity(s: Session, call: Call, l: EntityLink) {
  const tab = findEntityTab(s, l);
  if (!tab) return call("tab_open", { page: entityPage(l), space: s.activeSpace });
  askTop(tab);
  return call("tab_select", { id: tab });
}

/** Select the canvas's tab in the current space, or open one there. */
export function openCanvas(s: Session, call: Call, id: string) {
  const tab = findCanvasTab(s, id);
  if (tab) return call("tab_select", { id: tab });
  return call("tab_open", { page: { kind: "canvas", params: { canvas: id } }, space: s.activeSpace });
}

// Join tokens stay in memory: the tab gets a one-run reference, so the session file never holds one.
const joins = new Map<string, string>();
let joinSeq = 0;

/** Keeps a share-link token for the canvas page; returns the reference the tab carries. */
export function offerJoin(token: string): string {
  const ref = `j${Date.now().toString(36)}${(++joinSeq).toString(36)}`;
  joins.set(ref, token);
  return ref;
}

/** The token behind a join reference (null after a restart or once it is dropped). */
export const joinToken = (ref: string): string | null => joins.get(ref) ?? null;
export const dropJoin = (ref: string) => void joins.delete(ref);

/** Opens a canvas tab that asks to join (pages/canvas confirms, joins, then shows the board). */
export function openCanvasJoin(s: Session, call: Call, token: string) {
  return call("tab_open", { page: { kind: "canvas", params: { join: offerJoin(token) } }, space: s.activeSpace });
}

/** Select the active space's tab of this kind (with the link's params), or open one there. */
export async function openPage(s: Session, call: Call, page: PageRef) {
  const tab = findTab(s, (p) => p.kind === page.kind);
  if (!tab) return call("tab_open", { page, space: s.activeSpace });
  const done = await call("tab_select", { id: tab });
  return page.params ? call("tab_update", { id: tab, params: page.params }) : done;
}

/** Route a link by what it names. */
export function openDeepLink(s: Session, call: Call, l: DeepLink) {
  switch (l.kind) {
    case "entity":
      return openEntity(s, call, l);
    case "canvas":
      return openCanvas(s, call, l.id);
    case "canvasJoin":
      return openCanvasJoin(s, call, l.token);
    case "page":
      return openPage(s, call, l.page);
  }
}

/** Desktop only: links that arrive (and any from a cold start) go to `onLink`. Returns stop. */
export function listenDeepLinks(onLink: (l: DeepLink) => void): () => void {
  let dead = false;
  let off: (() => void) | null = null;
  const take = (urls: unknown) => {
    if (dead || !Array.isArray(urls)) return;
    for (const u of urls) {
      const l = parseDeepLink(u);
      if (l) onLink(l);
    }
  };
  void (async () => {
    const [{ listen }, { invoke }] = await Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")]);
    const un = await listen<unknown>("deep_link", (e) => take(e.payload));
    if (dead) return un();
    off = un;
    take(await invoke<unknown>("deep_link_take"));
  })().catch(() => {});
  return () => {
    dead = true;
    off?.();
  };
}

// Links that wait for the shell: memory, plus sessionStorage so a reload or the web sign-in round
// trip keeps them. Join links stay in memory only (their token never touches storage).
const PENDING_KEY = "omega-star.pending-links.v1";
/** A stored link older than this is no longer the one someone just clicked. */
export const PENDING_TTL_MS = 15 * 60_000;
const MAX_PENDING = 8;
let pending: DeepLink[] = [];
const wakers = new Set<() => void>();
let started = false;

const pageKey = (p: PageRef) => `omegastar://page/${p.kind}${p.params ? `?${new URLSearchParams(p.params)}` : ""}`;
const linkKey = (l: DeepLink) =>
  l.kind === "entity" ? `omegastar://open/${l.type}/${l.id}`
  : l.kind === "canvas" ? `omegastar://canvas/${l.id}`
  : l.kind === "page" ? pageKey(l.page)
  : `omegastar://canvas/join/${l.token}`;

function storage(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

function persist() {
  const keep = pending.filter((l) => l.kind !== "canvasJoin").map(linkKey);
  try {
    if (keep.length) storage()?.setItem(PENDING_KEY, JSON.stringify({ at: Date.now(), links: keep }));
    else storage()?.removeItem(PENDING_KEY);
  } catch {
    /* storage full or off: memory only */
  }
}

function restore(): DeepLink[] {
  try {
    const saved = JSON.parse(storage()?.getItem(PENDING_KEY) ?? "null") as { at?: number; links?: unknown } | null;
    storage()?.removeItem(PENDING_KEY);
    if (!saved || !Array.isArray(saved.links) || !(Date.now() - (saved.at ?? 0) < PENDING_TTL_MS)) return [];
    return saved.links.map(parseDeepLink).filter((l): l is DeepLink => !!l);
  } catch {
    return [];
  }
}

/** Hold a link until the shell can open it (signed in, session loaded); the same link twice opens once. */
export function stashLink(l: DeepLink, wake = true) {
  const key = linkKey(l);
  pending = [...pending.filter((x) => linkKey(x) !== key), l].slice(-MAX_PENDING);
  persist();
  if (wake) for (const w of wakers) w();
}

/** The links waiting, oldest first; taking them clears memory and storage. */
export function takeLinks(): DeepLink[] {
  const out = pending;
  pending = [];
  persist();
  return out;
}

/** App, once signed in with a session: open what waits now and whatever arrives later. Returns stop. */
export function drainLinks(open: (l: DeepLink) => unknown): () => void {
  let chain = Promise.resolve();
  const drain = () => {
    for (const l of takeLinks()) chain = chain.then(() => open(l)).then(() => {}, () => {});
  };
  wakers.add(drain);
  drain();
  return () => void wakers.delete(drain);
}

/** At boot, before the sign-in gate: start catching links so none is lost while nobody is signed in. */
export function startDeepLinks(opts: { desktop: boolean; web: boolean; loc?: { pathname: string; search?: string } }) {
  if (started) return;
  started = true;
  for (const l of restore()) stashLink(l);
  const here = opts.web && opts.loc ? (webEntityLink(opts.loc) ?? webPageLink({ search: opts.loc.search ?? "" })) : null;
  if (here) stashLink(here);
  if (opts.desktop) listenDeepLinks((l) => stashLink(l));
}

/** Tests: forget every waiting link and start again. */
export function resetDeepLinks() {
  pending = [];
  wakers.clear();
  started = false;
  persist();
}
