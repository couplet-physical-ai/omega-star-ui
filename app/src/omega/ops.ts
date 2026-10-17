// The session ops as pure functions: (session, args) → new session. The desktop app runs the
// Rust versions in crates/omega-core; this copy backs the plain-browser fallback and the tests,
// and is the reference the Rust side is checked against (tests/fixtures).

import type { Bookmark, Catalog, CatalogBookmark, OpArgs, PageRef, Session, Space, Tab } from "./types";
import pagesJson from "../../../catalog/pages.json";
import { WEB_HIDDEN_KINDS } from "./platform";

export const CLOSED_LIMIT = 25;

export class OpError extends Error {}

const now = () => new Date().toISOString();

let counter = 0;
export function newId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${(counter++).toString(36)}`;
  return `${prefix}-${rand}`;
}

function clone(s: Session): Session {
  return structuredClone(s);
}

function space(s: Session, id: string): Space {
  const sp = s.spaces.find((x) => x.id === id);
  if (!sp) throw new OpError(`no space ${id}`);
  return sp;
}

/** Where a tab lives: its space, whether it's pinned, and its index. */
export function locate(s: Session, tabId: string): { space: Space; pinned: boolean; index: number } | null {
  for (const sp of s.spaces) {
    const p = sp.pinned.indexOf(tabId);
    if (p >= 0) return { space: sp, pinned: true, index: p };
    const t = sp.tabs.indexOf(tabId);
    if (t >= 0) return { space: sp, pinned: false, index: t };
  }
  return null;
}

/** The host of an http(s) URL without a leading "www." (a web tab's default title), or "" . */
export function hostOf(url: string): string {
  const at = url.indexOf("://");
  if (at < 0) return "";
  const rest = url.slice(at + 3);
  const end = rest.search(/[/?#]/);
  const host = (end < 0 ? rest : rest.slice(0, end)).toLowerCase();
  return host.startsWith("www.") ? host.slice(4) : host;
}

/**
 * A kind a tab may show: this build's catalog, or a page Omega Star has that this build leaves out (the web
 * app's desktop-only pages). Those tabs open and say so ("Open in the desktop app"), never an error toast.
 */
export function knownKind(catalog: Catalog, kind: string): boolean {
  return catalog.pages.some((p) => p.kind === kind) || WEB_HIDDEN_KINDS.has(kind);
}

/** A desktop-only page's own title, from the whole catalog (this build's may not list it). */
const fullTitle = (kind: string) =>
  WEB_HIDDEN_KINDS.has(kind) ? (pagesJson.pages as { kind: string; title: string }[]).find((p) => p.kind === kind)?.title : undefined;

function titleFor(catalog: Catalog, kind: string, params?: Record<string, string>): string {
  if (kind === "app" && params?.app) {
    const app = catalog.apps.find((a) => a.id === params.app);
    if (app) return app.title;
  }
  if (kind === "web" && params?.url) {
    const host = hostOf(params.url);
    if (host) return host;
  }
  return catalog.pages.find((p) => p.kind === kind)?.title ?? fullTitle(kind) ?? kind;
}

function makeTab(catalog: Catalog, page: Tab["page"], parent: string | null, title?: string, bookmark?: string): Tab {
  const t = now();
  const tab: Tab = {
    id: newId("t"),
    page: { kind: page.kind, params: { ...(page.params ?? {}) } },
    title: title ?? titleFor(catalog, page.kind, page.params),
    parent,
    createdAt: t,
    lastSeen: t,
  };
  if (bookmark) tab.bookmark = bookmark;
  return tab;
}

/** A catalog page or site as a PageRef: the page's default params under the entry's own. */
function pageOf(catalog: Catalog, e: CatalogBookmark): PageRef {
  const def = catalog.pages.find((p) => p.kind === e.kind);
  const params = { ...(def?.params ?? {}), ...(e.params ?? {}) };
  if (e.kind === "web" && e.icon && !params.icon) params.icon = e.icon;
  return { kind: e.kind, params };
}

function bookmarkOf(catalog: Catalog, e: CatalogBookmark): Bookmark {
  const page = pageOf(catalog, e);
  const b: Bookmark = { id: newId("b"), title: e.title ?? titleFor(catalog, e.kind, page.params), page };
  if (e.icon) b.icon = e.icon;
  return b;
}

/** The tabs pinned in a catalog space: its pinned page kinds, then the sites pinned everywhere. */
function pinnedOf(catalog: Catalog, kinds: string[], tabsById: Record<string, Tab>): string[] {
  const entries: CatalogBookmark[] = [...kinds.map((kind) => ({ kind })), ...catalog.pinnedSites];
  return entries.map((e) => {
    const tab = makeTab(catalog, pageOf(catalog, e), null, e.title);
    tabsById[tab.id] = tab;
    return tab.id;
  });
}

/** A fresh session from the catalog: one space per catalog space, its pinned pages open. */
export function initialSession(catalog: Catalog): Session {
  const tabsById: Record<string, Tab> = {};
  const spaces: Space[] = catalog.spaces.map((cs) => {
    const pinned = pinnedOf(catalog, cs.pinned, tabsById);
    return {
      id: cs.id,
      name: cs.name,
      icon: cs.icon,
      color: cs.color,
      lifecycle: cs.lifecycle,
      pinned,
      tabs: [],
      activeTab: pinned[0] ?? null,
      split: null,
      bookmarks: cs.bookmarks.map((e) => bookmarkOf(catalog, e)),
    };
  });
  return {
    version: 1,
    activeSpace: spaces[0]?.id ?? "",
    layout: "column",
    sidebarHidden: false,
    spaces,
    tabsById,
    closed: [],
  };
}

/** A bookmark's page without the icon hint, for "is this site already bookmarked". */
const pageKey = (p: PageRef) => {
  const { icon: _icon, ...rest } = p.params ?? {};
  void _icon;
  return JSON.stringify([p.kind, Object.entries(rest).sort()]);
};

/**
 * Drop the pinned sites the catalog has retired (`retiredPinnedSites`, exact URLs) from every
 * space: a build that once seeded them into every space (Slack, Gmail, Calendar) no longer
 * wants them. Only pinned web tabs on a retired URL go; anything else the person pinned or
 * opened stays. A site the catalog pins again is never dropped.
 */
function retirePinnedSites(catalog: Catalog, s: Session) {
  const live = new Set(catalog.pinnedSites.map((e) => e.params?.url));
  const retired = new Set(catalog.retiredPinnedSites.filter((u) => !live.has(u)));
  if (retired.size === 0) return;
  const isRetired = (t: Tab | undefined) => t?.page.kind === "web" && retired.has(String(t.page.params?.url ?? ""));
  for (const sp of s.spaces) {
    for (const id of [...sp.pinned]) {
      const tab = s.tabsById[id];
      if (!tab || !isRetired(tab)) continue;
      const index = sp.pinned.indexOf(id);
      sp.pinned.splice(index, 1);
      delete s.tabsById[id];
      for (const t of Object.values(s.tabsById)) if (t.parent === id) t.parent = tab.parent;
      if (sp.activeTab === id) sp.activeTab = neighbour(sp, true, index);
      fixSplit(sp);
    }
  }
  s.closed = s.closed.filter((c) => !(c.pinned && isRetired(c.tab)));
}

/**
 * session_reconcile's work: the catalog is the source of spaces. A catalog space the session
 * lacks is added where the catalog puts it (its pinned pages, the sites pinned everywhere, its
 * bookmarks); spaces no longer in the catalog are folded into the first space (their tabs as
 * today's tabs, their bookmarks after its own) rather than lost; pinned sites the catalog has
 * retired are removed first; `seed` names catalog spaces
 * whose bookmarks and pinned sites must be (re)seeded (a session a build before bookmarks
 * wrote: the store passes the spaces whose JSON had no `bookmarks` key). Names, colours, tabs
 * and the active tab of a space the person has are kept.
 */
function reconcile(catalog: Catalog, s: Session, seed: string[]) {
  retirePinnedSites(catalog, s);
  const byId = new Map(s.spaces.map((sp) => [sp.id, sp]));
  const spaces: Space[] = catalog.spaces.map((cs) => {
    const have = byId.get(cs.id);
    if (have) {
      // A catalog rename / new icon / colour reaches everyone, unless the person set their own.
      const custom = new Set(have.custom ?? []);
      if (!custom.has("name")) have.name = cs.name;
      if (!custom.has("icon")) have.icon = cs.icon;
      if (!custom.has("color")) have.color = cs.color;
      have.lifecycle = cs.lifecycle;
      return have;
    }
    const pinned = pinnedOf(catalog, cs.pinned, s.tabsById);
    return {
      id: cs.id, name: cs.name, icon: cs.icon, color: cs.color, lifecycle: cs.lifecycle,
      pinned, tabs: [], activeTab: pinned[0] ?? null, split: null,
      bookmarks: cs.bookmarks.map((e) => bookmarkOf(catalog, e)),
    };
  });
  const first = spaces[0];
  for (const sp of s.spaces) {
    if (catalog.spaces.some((cs) => cs.id === sp.id)) continue;
    first.tabs.push(...sp.pinned, ...sp.tabs);
    first.bookmarks.push(...sp.bookmarks);
    if (s.activeSpace === sp.id) s.activeSpace = first.id;
  }
  for (const id of seed) {
    const sp = spaces.find((x) => x.id === id);
    const cs = catalog.spaces.find((c) => c.id === id);
    if (!sp || !cs) continue;
    const have = new Set(sp.bookmarks.map((b) => pageKey(b.page)));
    for (const e of cs.bookmarks) {
      const b = bookmarkOf(catalog, e);
      if (!have.has(pageKey(b.page))) sp.bookmarks.push(b);
    }
    const pinnedUrls = new Set(sp.pinned.map((t) => s.tabsById[t]?.page.params?.url).filter(Boolean));
    for (const site of catalog.pinnedSites) {
      if (pinnedUrls.has(site.params?.url)) continue;
      const tab = makeTab(catalog, pageOf(catalog, site), null, site.title);
      s.tabsById[tab.id] = tab;
      sp.pinned.push(tab.id);
    }
  }
  s.spaces = spaces;
  if (!s.spaces.some((x) => x.id === s.activeSpace)) s.activeSpace = first.id;
}

/**
 * A stored session as this build's catalog wants it (the web fallback's load; Rust's store does
 * the same): every space gets a `bookmarks` list, catalog spaces that never had one are seeded,
 * and session_reconcile adds the catalog's spaces.
 */
export function migrate(catalog: Catalog, raw: Session): Session {
  const s = clone(raw);
  const seed: string[] = [];
  for (const sp of s.spaces) {
    if ((sp as Partial<Space>).bookmarks === undefined) seed.push(sp.id);
    sp.bookmarks ??= [];
  }
  reconcile(catalog, s, seed);
  return s;
}

function detach(s: Session, tabId: string) {
  const loc = locate(s, tabId);
  if (!loc) return null;
  const list = loc.pinned ? loc.space.pinned : loc.space.tabs;
  list.splice(loc.index, 1);
  return loc;
}

/** The tab to select after `tabId` leaves `sp`: the next today tab, else the previous, else a pinned one. */
function neighbour(sp: Space, pinned: boolean, index: number): string | null {
  const list = pinned ? sp.pinned : sp.tabs;
  return list[index] ?? list[index - 1] ?? sp.tabs[sp.tabs.length - 1] ?? sp.pinned[0] ?? null;
}

/** Make `id` the tab in front: its space's active tab (the one it replaces was seen until now). */
function show(s: Session, sp: Space, id: string) {
  const prev = sp.activeTab;
  if (prev && prev !== id && s.tabsById[prev]) s.tabsById[prev].lastSeen = now();
  sp.activeTab = id;
  s.activeSpace = sp.id;
  s.tabsById[id].lastSeen = now();
}

/** tab_close's work: remember the tab in `closed`, relink its children, select the neighbour. */
function closeTab(s: Session, id: string): boolean {
  const tab = s.tabsById[id];
  const loc = detach(s, id);
  if (!tab || !loc) return false;
  delete s.tabsById[id];
  s.closed.unshift({ tab, space: loc.space.id, pinned: loc.pinned, index: loc.index });
  s.closed.length = Math.min(s.closed.length, CLOSED_LIMIT);
  // Children of a closed tab keep their place but lose the link.
  for (const t of Object.values(s.tabsById)) if (t.parent === id) t.parent = tab.parent;
  if (loc.space.activeTab === id) loc.space.activeTab = neighbour(loc.space, loc.pinned, loc.index);
  fixSplit(loc.space);
  return true;
}

function bookmarkIn(sp: Space, id: string): number {
  const i = sp.bookmarks.findIndex((b) => b.id === id);
  if (i < 0) throw new OpError(`no bookmark ${id} in space ${sp.id}`);
  return i;
}

function fixSplit(sp: Space) {
  if (!sp.split) return;
  const all = new Set([...sp.pinned, ...sp.tabs]);
  if (!all.has(sp.split.left) || !all.has(sp.split.right) || sp.split.left === sp.split.right) sp.split = null;
}

export function apply<O extends keyof OpArgs>(catalog: Catalog, input: Session, op: O, a: OpArgs[O]): Session {
  const s = clone(input);
  switch (op) {
    case "session_get":
      return s;

    case "tab_open": {
      const args = a as OpArgs["tab_open"];
      // docs/architecture.md: page.kind is in catalog/pages.json (stored unknown kinds still load).
      if (!knownKind(catalog, args.page.kind)) throw new OpError(`unknown page kind ${args.page.kind}`);
      const sp = space(s, args.space ?? s.activeSpace);
      const tab = makeTab(catalog, args.page, args.parent ?? null, args.title);
      s.tabsById[tab.id] = tab;
      if (args.pinned) sp.pinned.push(tab.id);
      else if (args.parent && sp.tabs.includes(args.parent)) {
        // A child opens after its parent and any siblings already opened from it.
        let i = sp.tabs.indexOf(args.parent) + 1;
        while (i < sp.tabs.length && s.tabsById[sp.tabs[i]]?.parent === args.parent) i++;
        sp.tabs.splice(i, 0, tab.id);
      } else sp.tabs.push(tab.id);
      if (args.activate !== false) {
        sp.activeTab = tab.id;
        s.activeSpace = sp.id;
      }
      return s;
    }

    case "tab_select": {
      const { id } = a as OpArgs["tab_select"];
      const loc = locate(s, id);
      if (!loc) throw new OpError(`no tab ${id}`);
      show(s, loc.space, id);
      return s;
    }

    case "tab_close": {
      const { id } = a as OpArgs["tab_close"];
      if (!closeTab(s, id)) throw new OpError(`no tab ${id}`);
      return s;
    }

    case "tab_reopen": {
      const c = s.closed.shift();
      if (!c) return s;
      const sp = s.spaces.find((x) => x.id === c.space) ?? space(s, s.activeSpace);
      const list = c.pinned ? sp.pinned : sp.tabs;
      list.splice(Math.min(c.index, list.length), 0, c.tab.id);
      if (c.tab.parent && !s.tabsById[c.tab.parent]) c.tab.parent = null;
      s.tabsById[c.tab.id] = { ...c.tab, lastSeen: now() };
      sp.activeTab = c.tab.id;
      s.activeSpace = sp.id;
      return s;
    }

    case "tab_pin": {
      const { id, pinned } = a as OpArgs["tab_pin"];
      const loc = locate(s, id);
      if (!loc) throw new OpError(`no tab ${id}`);
      if (loc.pinned === pinned) return s;
      detach(s, id);
      (pinned ? loc.space.pinned : loc.space.tabs).push(id);
      return s;
    }

    case "tab_move": {
      const args = a as OpArgs["tab_move"];
      const loc = locate(s, args.id);
      if (!loc) throw new OpError(`no tab ${args.id}`);
      const to = space(s, args.space);
      const pinned = args.pinned ?? loc.pinned;
      detach(s, args.id);
      if (loc.space.activeTab === args.id && loc.space !== to)
        loc.space.activeTab = neighbour(loc.space, loc.pinned, loc.index);
      const list = pinned ? to.pinned : to.tabs;
      list.splice(Math.max(0, Math.min(args.index, list.length)), 0, args.id);
      fixSplit(loc.space);
      return s;
    }

    case "tab_update": {
      const args = a as OpArgs["tab_update"];
      const tab = s.tabsById[args.id];
      if (!tab) throw new OpError(`no tab ${args.id}`);
      if (args.title !== undefined) tab.title = args.title;
      if (args.params) tab.page.params = { ...(tab.page.params ?? {}), ...args.params };
      return s;
    }

    case "space_select": {
      const { id } = a as OpArgs["space_select"];
      space(s, id);
      s.activeSpace = id;
      return s;
    }

    case "space_update": {
      const args = a as OpArgs["space_update"];
      const sp = space(s, args.id);
      const custom = new Set(sp.custom ?? []);
      if (args.name !== undefined && args.name.trim() && args.name.trim() !== sp.name) {
        sp.name = args.name.trim();
        custom.add("name");
      }
      if (args.icon !== undefined && args.icon !== sp.icon) {
        sp.icon = args.icon;
        custom.add("icon");
      }
      if (args.color !== undefined && args.color !== sp.color) {
        sp.color = args.color;
        custom.add("color");
      }
      // The person's own choices survive a catalog change (session_reconcile); the rest follow the catalog.
      if (custom.size) sp.custom = (["name", "icon", "color"] as const).filter((k) => custom.has(k));
      return s;
    }

    case "space_delete": {
      const args = a as OpArgs["space_delete"];
      if (s.spaces.length <= 1) throw new OpError("can't delete the last space");
      const sp = space(s, args.id);
      const keep = args.keepTabsIn ? space(s, args.keepTabsIn) : null;
      if (keep === sp) throw new OpError("keepTabsIn is the space being deleted");
      if (keep) {
        keep.pinned.push(...sp.pinned);
        keep.tabs.push(...sp.tabs);
      } else for (const id of [...sp.pinned, ...sp.tabs]) delete s.tabsById[id];
      s.spaces = s.spaces.filter((x) => x !== sp);
      if (s.activeSpace === sp.id) s.activeSpace = keep?.id ?? s.spaces[0].id;
      return s;
    }

    case "split_set": {
      const args = a as OpArgs["split_set"];
      const sp = space(s, args.space);
      if (!args.left || !args.right) {
        sp.split = null;
        return s;
      }
      for (const id of [args.left, args.right])
        if (locate(s, id)?.space !== sp) throw new OpError(`tab ${id} is not in space ${sp.id}`);
      if (args.left === args.right) throw new OpError("a split needs two different tabs");
      sp.split = { left: args.left, right: args.right };
      sp.activeTab = args.left;
      return s;
    }

    case "layout_set": {
      const args = a as OpArgs["layout_set"];
      if (args.layout) s.layout = args.layout;
      if (args.sidebarHidden !== undefined) s.sidebarHidden = args.sidebarHidden;
      return s;
    }

    case "bookmark_add": {
      const args = a as OpArgs["bookmark_add"];
      if (!knownKind(catalog, args.page.kind)) throw new OpError(`unknown page kind ${args.page.kind}`);
      const sp = space(s, args.space ?? s.activeSpace);
      const page: PageRef = { kind: args.page.kind, params: { ...(args.page.params ?? {}) } };
      const title = args.title?.trim() || titleFor(catalog, page.kind, page.params);
      const b: Bookmark = { id: newId("b"), title, page };
      if (args.icon) b.icon = args.icon;
      const at = args.index === undefined ? sp.bookmarks.length : Math.max(0, Math.min(args.index, sp.bookmarks.length));
      sp.bookmarks.splice(at, 0, b);
      return s;
    }

    case "bookmark_remove": {
      const { space: spaceId, id } = a as OpArgs["bookmark_remove"];
      const sp = space(s, spaceId);
      sp.bookmarks.splice(bookmarkIn(sp, id), 1);
      // Its tab, if open, becomes an ordinary tab.
      for (const t of Object.values(s.tabsById)) if (t.bookmark === id) delete t.bookmark;
      return s;
    }

    case "bookmark_move": {
      const args = a as OpArgs["bookmark_move"];
      const sp = space(s, args.space);
      const [b] = sp.bookmarks.splice(bookmarkIn(sp, args.id), 1);
      sp.bookmarks.splice(Math.max(0, Math.min(args.index, sp.bookmarks.length)), 0, b);
      return s;
    }

    case "bookmark_open": {
      const args = a as OpArgs["bookmark_open"];
      const sp = args.space ? space(s, args.space) : s.spaces.find((x) => x.bookmarks.some((b) => b.id === args.id));
      if (!sp) throw new OpError(`no bookmark ${args.id}`);
      const b = sp.bookmarks[bookmarkIn(sp, args.id)];
      // One tab per bookmark: the tab opened from it is shown again rather than a second one.
      let id = [...sp.pinned, ...sp.tabs].find((t) => s.tabsById[t]?.bookmark === b.id);
      if (!id) {
        const tab = makeTab(catalog, b.page, null, b.title, b.id);
        s.tabsById[tab.id] = tab;
        sp.tabs.push(tab.id);
        id = tab.id;
      }
      if (args.activate !== false) show(s, sp, id);
      return s;
    }

    case "session_reconcile": {
      const args = a as OpArgs["session_reconcile"];
      reconcile(catalog, s, args.seed ?? []);
      return s;
    }

    case "session_sweep": {
      const args = a as OpArgs["session_sweep"];
      const hours = Number(args.maxAgeHours);
      if (!(hours > 0)) return s;
      const nowMs = args.now ? Date.parse(args.now) : Date.now();
      if (Number.isNaN(nowMs)) throw new OpError(`bad time ${args.now}`);
      const cutoff = nowMs - hours * 3_600_000;
      // Never what is on screen: the active space's tab in front, or both sides of its split.
      const front = space(s, s.activeSpace);
      const keep = new Set([front.activeTab, front.split?.left, front.split?.right].filter(Boolean));
      const stale: { id: string; seen: number }[] = [];
      for (const sp of s.spaces)
        for (const id of sp.tabs) {
          const t = s.tabsById[id];
          if (!t || keep.has(id)) continue;
          const seen = Date.parse(t.lastSeen);
          if (!Number.isNaN(seen) && seen < cutoff) stale.push({ id, seen });
        }
      // Oldest first, so the most recently seen ends up first in the reopen list.
      stale.sort((x, y) => x.seen - y.seen || x.id.localeCompare(y.id));
      for (const { id } of stale) closeTab(s, id);
      return s;
    }
  }
  throw new OpError(`unknown op ${String(op)}`);
}
