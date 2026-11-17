// Omega Star links. Desktop: omegastar://open/{type}/{id}, page/{kind}?…, canvas/{id}, canvas/join/{token},
// docs/{spaceKey}/{pageId}. Web: {server}/e/{type}/{id}, /app/e/…, /app/p/{kind}?…, /app/?open={kind},
// /app/?space={space}, /c/{id}, /app/docs/{spaceKey}/{pageId}, /d/{pageId}. A fragment is ignored except a Docs
// page's #h-<heading> / #b-<block> anchor (space key `_`: not known yet, the page looks it up). A page link names the space it was copied in (?space=, first): the Overview is that space's, and the
// page opens there for whoever has it (else in their current space). `/app/?space={space}` alone is that space's
// Overview (a plugin space's `home`).
// Rust (src-tauri deep_link.rs) focuses the window and emits `deep_link`; this opens the tab. Never Copper.
// Links wait here (memory + sessionStorage) until the shell is up and signed in, then App opens them.

import type { Catalog, Op, OpArgs, PageRef, Session } from "../omega/types";
import { currentCatalog } from "../omega";
import { knownKind, landingKind } from "../omega/ops";
import pagesJson from "../../../catalog/pages.json";
import { isLayoutPageKind } from "../platform/plugins/kinds";
import { ADMIN_KIND } from "../platform/admin/route";
import { askTop } from "../pages/entity/pinTop";
import { bootHandoff } from "./share/handoff";
import { handoffNonce } from "./share/presence";

/** Entity kinds the `os.entity` page shows (singular, as the server's `/e/{type}/{id}` cards). */
export const ENTITY_TYPES = [
  "part", "part_revision", "serial", "lot", "site", "installed_asset",
  "ncr", "fault", "work_order", "commissioning", "location", "person", "connection", "document",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];
export interface EntityLink {
  type: EntityType;
  id: string;
  /** The record page's own view state (a sub-tab, a filter), validated like page params. */
  params?: Record<string, string>;
  /** The space it was copied in (?space=, first): it reopens there for whoever has that space. */
  space?: string;
}

/** What a link names: an entity, a canvas, a canvas share link to join, or a page with its view state. */
export type DeepLink =
  | ({ kind: "entity" } & EntityLink)
  | { kind: "canvas"; id: string }
  | { kind: "canvasJoin"; token: string }
  | { kind: "page"; page: PageRef; space?: string };

/** Longer than this can't be one of our links (deep_link.rs drops them too). */
export const MAX_LINK = 2048;
/** The production server: its links always count as ours, whatever Settings says. */
export const DEFAULT_SERVER = "https://omegastar.exowatt.com";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const QUERY = "(?:\\?([^#]*))?(?:#.*)?$";
const LINK = new RegExp(`^omegastar:\\/\\/open\\/([a-z_]+)\\/(${UUID})\\/?${QUERY}`, "i");
const CANVAS = new RegExp(`^omegastar:\\/\\/canvas\\/(${UUID})\\/?(?:[?#].*)?$`, "i");
// A share-link token is 43 base64url characters (the server's 32 random bytes); its case matters.
const JOIN = new RegExp(`^omegastar:\\/\\/canvas\\/join\\/([A-Za-z0-9_-]{43})\\/?(?:[?#].*)?$`, "i");
// A page kind: a catalog one, or a layout page (`cfg:<slug>`, `plugin:<id>/<page>`, raw or percent-encoded;
// pageLink decodes and checks it with isLayoutPageKind).
const KIND = "((?:plugin|cfg)(?::|%3[Aa])[A-Za-z0-9._/%-]+|[a-z][a-z0-9_.-]*)";
const PAGE = new RegExp(`^omegastar:\\/\\/page\\/${KIND}\\/?${QUERY}`);
// Docs: a space key (team ENG, personal ~ada, `_` unknown), a page id, an anchor in the page.
const DOC_KEY = "([A-Z][A-Z0-9]{1,15}|~[a-z0-9._+-]{1,64}|_)";
const DOC_ANCHOR = /^[hb]-[A-Za-z0-9_-]{6,64}$/;
const DOCS = new RegExp(`^omegastar:\\/\\/docs(?:\\/${DOC_KEY}(?:\\/(${UUID}))?)?\\/?(?:\\?([^#]*))?(?:#(.*))?$`, "i");
const TYPES = new Set<string>(ENTITY_TYPES);

// ---------- params: what a link may carry ----------

/** Page kinds a link may name: every catalog page except the embeds of an arbitrary site. */
export const LINK_KINDS: ReadonlySet<string> = new Set(
  (pagesJson.pages as { kind: string }[]).map((p) => p.kind).filter((k) => k !== "web" && k !== "app"),
);
/** Keys that name a site, a file or a board on this machine: never in a link, never from one. */
// `handoff` is the browser's one-time nonce (share/handoff.ts): answered by the desktop, never a view param.
export const LOCAL_KEYS: ReadonlySet<string> = new Set(["url", "path", "files", "file", "doc", "join", "local", "cwd", "favicon", "handoff"]);
// Local only on some pages: Orb's `dir` is a folder, while Orders' `dir` is the sort direction (R4b F9).
const KIND_LOCAL: Readonly<Record<string, ReadonlySet<string>>> = { "orb.studio": new Set(["dir"]) };
/** The keys a link may never carry for this page kind (its own local ones plus `own`). */
export const localFor = (kind: string, own: ReadonlySet<string> = new Set()): ReadonlySet<string> =>
  KIND_LOCAL[kind] ? new Set([...own, ...KIND_LOCAL[kind]]) : own;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
// A value may never be (or smuggle) an address: no "//", no script/data/file schemes, no control characters.
const UNSAFE = /[\u0000-\u001f\u007f]|:\/\/|^\s*(?:javascript|data|file|blob|vbscript|omegastar):/i;
export const MAX_PARAMS = 16;
export const MAX_VALUE = 1024;

/** A catalog space id (catalog/spaces.json): "procurement", "deployment", "dodo". */
const SPACE_ID = /^[a-z][a-z0-9_-]{0,31}$/;
export const isSpaceId = (v: unknown): v is string => typeof v === "string" && SPACE_ID.test(v);

const keyOk = (k: string, own: ReadonlySet<string>) => KEY.test(k) && !own.has(k) && !LOCAL_KEYS.has(k) && !/^utm_/i.test(k);
const valueOk = (v: unknown): v is string => typeof v === "string" && v !== "" && v.length <= MAX_VALUE && !UNSAFE.test(v);

/** The params a link may carry (or bring in): safe keys and values, at most MAX_PARAMS, empty ones left out. */
export function linkParams(src: Record<string, string> | URLSearchParams | undefined, own: ReadonlySet<string> = new Set()): Record<string, string> | undefined {
  if (!src) return undefined;
  const out: Record<string, string> = {};
  const entries = src instanceof URLSearchParams ? [...src.entries()] : Object.entries(src);
  for (const [k, v] of entries) {
    if (Object.keys(out).length >= MAX_PARAMS) break;
    if (keyOk(k, own) && valueOk(v) && !Object.hasOwn(out, k)) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

// "space" belongs to the link, never to a page's own view params.
const ENTITY_OWN: ReadonlySet<string> = new Set(["type", "id", "space"]);
const PAGE_OWN: ReadonlySet<string> = new Set(["space"]);
const NONE: ReadonlySet<string> = new Set();
const withParams = <T extends object>(base: T, params: Record<string, string> | undefined): T => (params ? { ...base, params } : base);

// ---------- parsing ----------

function entityLink(type: string, id: string, q: URLSearchParams | undefined, space?: string | null): DeepLink | null {
  if (!TYPES.has(type)) return null;
  const l = withParams({ kind: "entity" as const, type: type as EntityType, id: id.toLowerCase() }, linkParams(q, ENTITY_OWN));
  const sp = space === undefined ? q?.get("space") : space;
  return isSpaceId(sp) ? { ...l, space: sp } : l;
}

const IS_UUID = new RegExp(`^${UUID}$`, "i");

/** A record named as a page; a shipment (no record page) is its Transit view (R4b F6). */
function recordLink(q: URLSearchParams, space?: string | null): DeepLink | null {
  const id = q.get("id") ?? "";
  if (!IS_UUID.test(id)) return null;
  if (q.get("type") === "shipment") return { kind: "page", page: { kind: "deploy.transit", params: { shipment: id.toLowerCase() } }, space: "deployment" };
  return entityLink(q.get("type") ?? "", id, q, space);
}

/** A page by kind, with only the params a link may carry; null for a kind we don't link to.
 * A record or a server canvas named as a page is read as its own link (one tab per record). */
function pageLink(raw: string, q: URLSearchParams, space?: string | null): DeepLink | null {
  const kind = decodeKind(raw);
  if (kind === ADMIN_KIND) return { kind: "page", page: { kind } };
  if (kind === "os.entity") return recordLink(q, space);
  if (kind === "canvas") return IS_UUID.test(q.get("canvas") ?? "") ? { kind: "canvas", id: q.get("canvas")!.toLowerCase() } : null;
  if (!LINK_KINDS.has(kind) && !isLayoutPageKind(kind)) return null;
  const params = linkParams(q, localFor(kind, PAGE_OWN));
  const docs = kind.startsWith("docs.") ? docsCanonical({ kind, params }) : null;
  if (docs) return { kind: "page", page: docs };
  const sp = space === undefined ? q.get("space") : space;
  const l: DeepLink = { kind: "page", page: params ? { kind, params } : { kind } };
  return isSpaceId(sp) ? { ...l, space: sp } : l;
}

/** `/app/?space={space}` with no page: that space's Overview (openPageIn lands a plugin space on its `home`). */
const spaceLink = (sp: string | null): DeepLink | null => (isSpaceId(sp) ? { kind: "page", page: { kind: "space.home" }, space: sp } : null);

function decodeKind(raw: string): string {
  try {
    return raw.includes("%") ? decodeURIComponent(raw) : raw;
  } catch {
    return "";
  }
}

/** The link that names a page as it is now (its kind, its view and the space it is in), or null: a site, a local board or file. */
export function pageToLink(page: PageRef, space?: string | null): DeepLink | null {
  if (page.kind === "web" || page.kind === "app") return null;
  return pageLink(page.kind, new URLSearchParams(Object.entries(page.params ?? {}).filter(([, v]) => typeof v === "string")), space ?? null);
}

let personalDocs: () => string | null = () => null;
/** Docs' column, once loaded, answers where a bare /docs link goes: your personal space (from its /me), or null. */
export const setPersonalDocs = (f: () => string | null) => void (personalDocs = f);

/** Docs' views by address: bare, your personal space once Docs knows it (else home); a space; a page (anchor;
 * `?t=` a comment thread). `_` = space not known. */
function docsLink(key: string | undefined, page: string | undefined, hash: string | undefined, thread?: string | null): DeepLink | null {
  if (key === "_" && !page) return null;
  if (!key) {
    const mine = personalDocs();
    return { kind: "page", page: mine ? { kind: "docs.space", params: { ds: mine } } : { kind: "docs.home" } };
  }
  const ds = key.startsWith("~") ? key.toLowerCase() : key.toUpperCase();
  if (!page) return { kind: "page", page: { kind: "docs.space", params: { ds } } };
  const a = hash && DOC_ANCHOR.test(hash) ? hash : undefined;
  const t = thread && IS_UUID.test(thread) ? thread.toLowerCase() : undefined;
  return { kind: "page", page: { kind: "docs.page", params: { ds, pg: page.toLowerCase(), ...(a ? { a } : {}), ...(t ? { t } : {}) } } };
}

function decodeKey(raw: string | undefined): string | undefined {
  try {
    return raw === undefined ? undefined : decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

function parseApp(s: string): DeepLink | null {
  const d = DOCS.exec(s.replace(/%7E/gi, "~"));
  if (d) return docsLink(d[1], d[2], d[4], new URLSearchParams(d[3] ?? "").get("t"));
  const e = LINK.exec(s);
  if (e) return entityLink(e[1], e[2], new URLSearchParams(e[3] ?? ""));
  const join = JOIN.exec(s);
  if (join) return { kind: "canvasJoin", token: join[1] };
  const c = CANVAS.exec(s);
  if (c) return { kind: "canvas", id: c[1].toLowerCase() };
  const p = PAGE.exec(s);
  return p ? pageLink(p[1], new URLSearchParams(p[2] ?? "")) : null;
}

const WEB_E = new RegExp(`^\\/e\\/([a-z_]+)\\/(${UUID})\\/?$`, "i");
const WEB_P = new RegExp(`^\\/p\\/${KIND}\\/?$`);
const WEB_C = new RegExp(`^\\/c\\/(${UUID})\\/?$`, "i");
const WEB_JOIN = /^\/c\/join\/([A-Za-z0-9_-]{43})\/?$/;
/** The admin portal's own address (`/app/admin`); the shell opens it only for super admins. */
const WEB_ADMIN = /^\/admin\/?$/;
const WEB_DOCS = new RegExp(`^\\/docs(?:\\/${DOC_KEY}(?:\\/(${UUID}))?)?\\/?$`, "i");
/** The server's short link for a page (it hands off to /app/docs/_/{id}; read here too, for pasted links). */
const WEB_SHORT = new RegExp(`^\\/d\\/(${UUID})\\/?$`, "i");

/** A path of the web app (under `base`; "/" on a dev server) or the server's own /e/ and /c/ pages. */
export function parseWebPath(path: string, search: string, base = "/app/", hash = ""): DeepLink | null {
  const q = new URLSearchParams(search);
  const root = base.replace(/\/?$/, "/");
  const inApp = path.startsWith(root) || path === root.slice(0, -1);
  const rel = path.startsWith(root) ? path.slice(root.length - 1) : inApp ? "/" : path;
  const short = WEB_SHORT.exec(rel);
  if (short) return docsLink("_", short[1], hash.replace(/^#/, ""), q.get("t"));
  const docs = inApp ? WEB_DOCS.exec(rel.replace(/%7E/gi, "~")) : null;
  if (docs) return docsLink(decodeKey(docs[1]), docs[2], hash.replace(/^#/, ""), q.get("t"));
  const e = WEB_E.exec(rel);
  if (e) return entityLink(e[1], e[2], q);
  const join = WEB_JOIN.exec(rel);
  if (join) return { kind: "canvasJoin", token: join[1] };
  const c = WEB_C.exec(rel);
  if (c) return { kind: "canvas", id: c[1].toLowerCase() };
  const p = inApp ? WEB_P.exec(rel) : null;
  if (p) return pageLink(p[1], q);
  if (inApp && WEB_ADMIN.test(rel)) return pageLink(ADMIN_KIND, q);
  if (!inApp || rel !== "/") return null;
  if (!q.has("open")) return spaceLink(q.get("space"));
  const kind = q.get("open")!;
  q.delete("open");
  return pageLink(kind, q);
}

// Servers whose https links open here, each with the web app's base on it.
const origins = new Map<string, string>([[DEFAULT_SERVER, "/app/"]]);
const originOf = (url: string): string | null => {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.origin.toLowerCase() : null;
  } catch {
    return null;
  }
};

/** Settings' Omegastar URL, or this page's own origin (a dev server's app sits at "/"). Production always counts. */
export function addLinkOrigin(url: string | null | undefined, base = "/app/") {
  const o = url ? originOf(url) : null;
  if (o) origins.set(o, base);
}

function parseHttps(s: string): DeepLink | null {
  const o = originOf(s);
  const base = o ? origins.get(o) : undefined;
  if (!base) return null;
  const u = new URL(s);
  return parseWebPath(u.pathname, u.search, base, u.hash);
}

/** What a link names, or null for anything that isn't exactly one of our links. */
export function parseDeepLink(raw: unknown): DeepLink | null {
  if (typeof raw !== "string" || raw.length > MAX_LINK) return null;
  const s = raw.trim();
  return /^omegastar:/i.test(s) ? parseApp(s) : /^https?:\/\//i.test(s) ? parseHttps(s) : null;
}

export const entityPage = (l: EntityLink): PageRef => ({ kind: "os.entity", params: { ...(l.params ?? {}), type: l.type, id: l.id } });

/** The web app opened at `/app/e/{type}/{id}` (any `#…` ignored): the entity link it names. */
export function webEntityLink(loc: { pathname: string; search?: string; hash?: string }): DeepLink | null {
  const l = parseWebPath(loc.pathname.replace(/^\/app(?=\/e\/)/, ""), loc.search ?? "");
  return l?.kind === "entity" ? l : null;
}

/** The web app opened at `/app/?open={kind}` (or `/app/p/{kind}`): the page it names, or null. */
export function webPageLink(loc: { pathname?: string; search: string }, base = "/app/"): DeepLink | null {
  const l = parseWebPath(loc.pathname ?? base, loc.search, base);
  return l?.kind === "page" ? l : null;
}

// ---------- building ----------

const query = (p: Record<string, string> | undefined) => {
  const s = p ? new URLSearchParams(p).toString() : "";
  return s ? `?${s}` : "";
};

// The space goes first, so trimming a long link's last params never drops it.
const spaced = (space: string | undefined, params: Record<string, string> | undefined) => query(space ? { space, ...(params ?? {}) } : params);
const pageQuery = (l: { page: PageRef; space?: string }) => spaced(l.space, l.page.params);

/** Docs' home, a space and a page as their own addresses say them: only ds, pg and a; never a space (Docs is global). */
function docsCanonical(page: PageRef): PageRef | null {
  if (!docsLinkPath(page)) return null;
  const { ds, pg, a, t } = page.params ?? {};
  if (page.kind === "docs.home") return { kind: page.kind };
  if (page.kind === "docs.space") return { kind: page.kind, params: { ds } };
  const key = ds && /^([A-Z][A-Z0-9]{1,15}|~[a-z0-9._+-]{1,64})$/.test(ds) ? ds : "_";
  return { kind: page.kind, params: { ds: key, pg: pg.toLowerCase(), ...(a && DOC_ANCHOR.test(a) ? { a } : {}), ...(t && IS_UUID.test(t) ? { t } : {}) } };
}

/** A Docs view's own path ("docs/ENG/{id}#h-…", "docs/ENG", "docs"), or null for the views that use /p/. */
export function docsLinkPath(page: PageRef): string | null {
  const { ds, pg, a, t } = page.params ?? {};
  const key = ds ? encodeURIComponent(ds).replace(/%7E/gi, "~") : "";
  const thread = t && IS_UUID.test(t) ? `?t=${t}` : "";
  if (page.kind === "docs.page" && pg) return `docs/${key || "_"}/${pg}${thread}${a && DOC_ANCHOR.test(a) ? `#${a}` : ""}`;
  if (page.kind === "docs.space" && key) return `docs/${key}`;
  if (page.kind === "docs.home") return "docs";
  return null;
}

/** The omegastar:// address of a link (what the desktop app opens). */
export function appLink(l: DeepLink): string {
  const docs = l.kind === "page" ? docsLinkPath(l.page) : null;
  if (docs) return `omegastar://${docs}`;
  if (l.kind === "entity") return `omegastar://open/${l.type}/${l.id}${spaced(l.space, l.params)}`;
  if (l.kind === "canvas") return `omegastar://canvas/${l.id}`;
  if (l.kind === "canvasJoin") return `omegastar://canvas/join/${l.token}`;
  return `omegastar://page/${encodeURIComponent(l.page.kind)}${pageQuery(l)}`;
}

/** The https address of a link on `server` (its canonical card, the web app, or the canvas page). */
export function webLink(l: DeepLink, server: string): string {
  const base = server.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
  if (l.kind === "entity") return `${base}/e/${l.type}/${l.id}${spaced(l.space, l.params)}`;
  if (l.kind === "canvas") return `${base}/c/${l.id}`;
  if (l.kind === "canvasJoin") return `${base}/c/join/${l.token}`;
  const docs = docsLinkPath(l.page);
  if (docs) return `${base}/app/${docs}`;
  const path = webPagePath(l.page.kind);
  if (path) return `${base}/app/p/${path}${pageQuery(l)}`;
  return `${base}/app/?${new URLSearchParams({ open: l.page.kind, ...(l.space ? { space: l.space } : {}), ...(l.page.params ?? {}) })}`;
}

/**
 * `kind` as the path after `/app/p/`, or null when the server would not serve the app there. The server answers a
 * miss under `/app/` with the app only for a catalog kind or a path whose last segment has no dot (a file name), so
 * a layout kind keeps its `:` and `/` (`plugin:exowatt.purchase-requests/requests`, `cfg:tour-notes`): encoded, the
 * whole kind is one dotted segment and a reload would 404. A dotted last segment goes through `?open=` instead.
 */
export function webPagePath(kind: string): string | null {
  if (!isLayoutPageKind(kind)) return encodeURIComponent(kind);
  const segs = kind.split("/");
  if (segs.at(-1)!.includes(".")) return null;
  return segs.map((s) => encodeURIComponent(s).replace(/%3A/gi, ":")).join("/");
}

/** The address that opens `kind` in the web app at `appBase` (".../app/"). */
export const webPageUrl = (appBase: string, kind: string, params: Record<string, string> = {}) =>
  `${appBase.replace(/\/?$/, "/")}?${new URLSearchParams({ open: kind, ...params })}`;

// ---------- opening ----------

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

export type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<unknown>;

/** The tab_update params that make a reused tab show exactly the link's view: its params, the rest cleared. */
export function viewParams(current: Record<string, string> | undefined, link: Record<string, string> | undefined, keep: ReadonlySet<string>): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(current ?? {})) if (v && !keep.has(k) && !LOCAL_KEYS.has(k) && !link?.[k]) out[k] = "";
  Object.assign(out, link ?? {});
  return Object.keys(out).some((k) => (current?.[k] ?? "") !== out[k]) ? out : null;
}

/** Select the entity's tab in the current space (back at its top, in the link's view), or open one there. */
export async function openEntity(s: Session, call: Call, l: EntityLink) {
  const tab = findEntityTab(s, l);
  if (!tab) return call("tab_open", { page: entityPage(l), space: s.activeSpace });
  askTop(tab);
  const done = await call("tab_select", { id: tab });
  const params = viewParams(s.tabsById[tab]?.page.params, l.params, ENTITY_OWN);
  return params ? call("tab_update", { id: tab, params }) : done;
}

/** A record link opens in the space it names (R4b F7), when this session has that space (else the current one). */
export async function openEntityIn(s: Session, call: Call, l: EntityLink) {
  if (!l.space || l.space === s.activeSpace || !s.spaces.some((x) => x.id === l.space)) return openEntity(s, call, l);
  await call("space_select", { id: l.space });
  return openEntity({ ...s, activeSpace: l.space }, call, l);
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

const sameView = (p: PageRef, page: PageRef) => !viewParams(p.params, page.params, localFor(page.kind, NONE));

/** Select the active space's tab showing exactly this view, else its tab of this kind (moved to the link's view), else open one. */
export async function openPage(s: Session, call: Call, page: PageRef) {
  const exact = findTab(s, (p) => p.kind === page.kind && sameView(p, page));
  if (exact) return call("tab_select", { id: exact });
  const tab = findTab(s, (p) => p.kind === page.kind);
  if (!tab) return call("tab_open", { page, space: s.activeSpace });
  const done = await call("tab_select", { id: tab });
  const params = viewParams(s.tabsById[tab]?.page.params, page.params, localFor(page.kind, NONE));
  return params ? call("tab_update", { id: tab, params }) : done;
}

/** A page link opens in the space it names, when this session has that space (else the current one). */
// A space's Overview (`space.home`) is a plugin space's `home` page (omega/ops.ts landingKind).
export async function openPageIn(s: Session, call: Call, page: PageRef, space?: string) {
  const here = !space || space === s.activeSpace || !s.spaces.some((x) => x.id === space);
  const target = here ? s.activeSpace : space;
  const landing = page.kind === "space.home" ? landingKind(currentCatalog(), target) : page.kind;
  const ref = landing === page.kind ? page : { ...page, kind: landing };
  if (here) return openPage(s, call, ref);
  await call("space_select", { id: space });
  return openPage({ ...s, activeSpace: space }, call, ref);
}

/** How long a link waits for the layout that adds the page or the space it names. */
export const LAYOUT_WAIT_MS = 10_000;

/** What a link is checked against before it opens: this window's catalog and layout, and one more fetch of them. */
export interface LinkLayout {
  /** The catalog the session ops use now: its pages and spaces, installed plugins' included. */
  catalog(): Catalog;
  /** The resolved layout now: which of its spaces are hidden. */
  layout(): { spaces: readonly { id: string; hidden?: boolean }[] };
  /** Fetches the layout again; settles once it has arrived or failed. */
  refresh(): Promise<unknown>;
  timeoutMs?: number;
}

/** The link as it opens, and what to tell the person when it had to change. */
export interface SettledLink {
  link: DeepLink;
  notice?: { title: string; detail: string };
}

/** The space a link names, if any. */
export const linkSpace = (l: DeepLink): string | undefined => (l.kind === "page" || l.kind === "entity" ? l.space : undefined);

function withoutSpace(l: DeepLink): DeepLink {
  if (l.kind !== "page" && l.kind !== "entity") return l;
  const { space: _gone, ...rest } = l;
  return rest as DeepLink;
}

async function layoutFetch(d: LinkLayout) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((r) => (timer = setTimeout(r, d.timeoutMs ?? LAYOUT_WAIT_MS)));
  await Promise.race([d.refresh().catch(() => {}), late]);
  clearTimeout(timer);
}

const PLUGIN_GONE = "It may come from a plugin that isn't installed for you.";

/**
 * A link can arrive before the layout that adds what it names: a cold start with no cached layout (or one that
 * predates the install), or a link to a plugin installed elsewhere a moment ago. So a layout page kind (`plugin:…`,
 * `cfg:…`) or a space the catalog lacks (a plugin's) waits for one layout refetch, at most `timeoutMs`. A built-in
 * page or space, and the space you're in (`here`), open at once.
 *
 * Then a page still missing becomes the Overview of the space it names, and a space still missing (its plugin isn't
 * installed or doesn't reach you) or hidden by the layout is dropped, so the link opens in the space you're in.
 * `notice` says which.
 */
export async function settleLink(l: DeepLink, here: string | undefined, d: LinkLayout): Promise<SettledLink> {
  const space = linkSpace(l);
  const away = !!space && space !== here;
  const pageMissing = () => l.kind === "page" && isLayoutPageKind(l.page.kind) && !knownKind(d.catalog(), l.page.kind);
  const spaceMissing = () => away && !d.catalog().spaces.some((s) => s.id === space);
  if (pageMissing() || spaceMissing()) await layoutFetch(d);
  const pageLost = pageMissing();
  const missing = spaceMissing();
  const hidden = away && !missing && !!d.layout().spaces.find((s) => s.id === space)?.hidden;
  if (!pageLost && !missing && !hidden) return { link: l };
  const page: DeepLink = pageLost ? { kind: "page", page: { kind: "space.home" }, ...(space ? { space } : {}) } : l;
  const link = missing || hidden ? withoutSpace(page) : page;
  if (pageLost) {
    const where = missing || hidden ? "Showing the space you're in instead." : "Showing the space it names instead.";
    return { link, notice: { title: "This link names a page you don't have", detail: `${PLUGIN_GONE} ${where}` } };
  }
  if (hidden) return { link, notice: { title: "This link names a space that's hidden", detail: "Opening it in the space you're in." } };
  return { link, notice: { title: "This link names a space you don't have", detail: `${PLUGIN_GONE} Opening it in the space you're in.` } };
}

/** Route a link by what it names. */
export function openDeepLink(s: Session, call: Call, l: DeepLink) {
  switch (l.kind) {
    case "entity":
      return openEntityIn(s, call, l);
    case "canvas":
      return openCanvas(s, call, l.id);
    case "canvasJoin":
      return openCanvasJoin(s, call, l.token);
    case "page":
      return openPageIn(s, call, l.page, l.space);
  }
}

/** What the shell gives openWhenReady: the layout, its session and ops, and its toast. */
export interface LinkShell extends LinkLayout {
  /** The session the shell shows now; null once signed out. */
  session(): Session | null;
  /** The session the ops hold this moment (a refetch that just added a space reaches it before the shell re-renders). */
  latest(): Promise<Session>;
  call: Call;
  toast(title: string, detail: string): void;
}

/** The shell's opener for drainLinks: settle the link against the layout (settleLink), say what changed, open it. */
export async function openWhenReady(shell: LinkShell, l: DeepLink): Promise<unknown> {
  const { link, notice } = await settleLink(l, shell.session()?.activeSpace, shell);
  const s = shell.session();
  // Signed out between arriving and opening: it waits for the next sign-in.
  if (!s) return stashLink(l, false);
  if (notice) shell.toast(notice.title, notice.detail);
  const space = linkSpace(link);
  const now = space && !s.spaces.some((x) => x.id === space) ? await shell.latest().catch(() => s) : s;
  return openDeepLink(now, shell.call, link);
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
      const nonce = l ? handoffNonce(u) : null;
      if (nonce) void import("./share/presence").then((p) => p.answerHandoff(nonce)).catch(() => {});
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

const linkKey = appLink;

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

/** The link the browser's address names at boot: the web app's path, or a dev server's (base "/"). */
export function bootLink(loc: { pathname: string; search?: string; hash?: string }, base: string): DeepLink | null {
  return parseWebPath(loc.pathname, loc.search ?? "", base, loc.hash ?? "") ?? (loc.pathname.startsWith("/app/") ? parseWebPath(loc.pathname, loc.search ?? "", "/app/", loc.hash ?? "") : null);
}

/** At boot, before the sign-in gate: start catching links so none is lost while nobody is signed in. */
export function startDeepLinks(opts: { desktop: boolean; web: boolean; loc?: { pathname: string; search?: string; hash?: string }; base?: string }) {
  if (started) return;
  started = true;
  for (const l of restore()) stashLink(l);
  // A browser (the web app, or a dev server) reads its own address; the desktop listens for Rust.
  const browser = opts.web || !opts.desktop;
  const base = opts.base ?? (opts.web ? "/app/" : (import.meta.env?.BASE_URL ?? "/"));
  if (browser && typeof location !== "undefined") addLinkOrigin(location.origin, base);
  if (browser && opts.loc) bootBrowser(opts.loc, base, opts.web);
  if (opts.desktop) listenDeepLinks((l) => stashLink(l));
}

// The web app may hand the link to the desktop app first (Slack-style); it opens here otherwise.
function bootBrowser(loc: { pathname: string; search?: string; hash?: string }, base: string, web: boolean) {
  const here = bootLink(loc, base);
  if (here && here.kind !== "canvasJoin") return bootHandoff({ link: here, app: appLink(here), open: () => stashLink(here) });
  const l = here ?? (web ? lostLink(loc, base) : null);
  if (l) stashLink(l);
}

/**
 * A web app address this version can't open (`/app/p/does.not.exist?space=rnd`, `/app/zzz`): the Overview of
 * the space it names, and a toast that says so, instead of silently showing the current space (R4b F8).
 */
export function lostLink(loc: { pathname: string; search?: string }, base: string): DeepLink | null {
  const root = base.replace(/\/?$/, "/");
  if (!loc.pathname.startsWith(root) || loc.pathname === root || /^\/assets\//.test(loc.pathname.slice(root.length - 1))) return null;
  const sp = new URLSearchParams(loc.search ?? "").get("space");
  void import("./share/toast").then((t) => t.showLinkToast("This link names a page this version doesn't have", "Showing the space it names instead."));
  return { kind: "page", page: { kind: "space.home" }, ...(isSpaceId(sp) ? { space: sp } : {}) };
}

/** Tests: forget every waiting link and start again. */
export function resetDeepLinks() {
  pending = [];
  wakers.clear();
  started = false;
  persist();
}
