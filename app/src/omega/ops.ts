// The session ops as pure functions: (session, args) → new session. The desktop app runs the
// Rust versions in crates/omega-core; this copy backs the plain-browser fallback and the tests,
// and is the reference the Rust side is checked against (tests/fixtures).

import type { Catalog, CatalogSpace, OpArgs, PageRef, Session, Space, Tab } from "./types";
import pagesJson from "../../../catalog/pages.json";
import { WEB_HIDDEN_KINDS } from "./platform";

export const CLOSED_LIMIT = 25;

/**
 * How many record tabs (anything but a space's navigation tabs) a space keeps; opening one more
 * closes the least recently seen (into the reopen list).
 */
export const RECORD_TAB_LIMIT = 8;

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

function makeTab(catalog: Catalog, page: Tab["page"], parent: string | null, title?: string): Tab {
  const t = now();
  return {
    id: newId("t"),
    page: { kind: page.kind, params: { ...(page.params ?? {}) } },
    title: title ?? titleFor(catalog, page.kind, page.params),
    parent,
    createdAt: t,
    lastSeen: t,
  };
}

/** A catalog page as a PageRef, with the page's default params. */
const pageFor = (catalog: Catalog, kind: string): PageRef => ({ kind, params: { ...(catalog.pages.find((p) => p.kind === kind)?.params ?? {}) } });

/**
 * The page a space lands on: a plugin space's `home` (when the catalog has it), else its Dashboard (`space.home`).
 * Rust: Catalog::landing.
 */
export function landingKind(catalog: Catalog, spaceId: string): string {
  const home = catalog.spaces.find((s) => s.id === spaceId)?.home;
  return home && catalog.pages.some((p) => p.kind === home) ? home : "space.home";
}

/** A catalog space with its landing page open (landingKind). */
function spaceFromCatalog(catalog: Catalog, cs: CatalogSpace, tabsById: Record<string, Tab>): Space {
  const home = makeTab(catalog, pageFor(catalog, landingKind(catalog, cs.id)), null);
  tabsById[home.id] = home;
  return { id: cs.id, name: cs.name, icon: cs.icon, color: cs.color, lifecycle: cs.lifecycle, pinned: [], tabs: [home.id], activeTab: home.id, split: null };
}

/** A fresh session from the catalog: one space per catalog space, each showing its Dashboard. */
export function initialSession(catalog: Catalog): Session {
  const tabsById: Record<string, Tab> = {};
  const spaces = catalog.spaces.map((cs) => spaceFromCatalog(catalog, cs, tabsById));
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

/** The space's fixed page kinds plus the global ones (Rust: Catalog::nav_kinds). */
export function navKinds(catalog: Catalog, spaceId: string): string[] {
  const own = catalog.spaces.find((s) => s.id === spaceId)?.nav ?? [];
  return [...own, ...catalog.global].map((e) => e.kind);
}

/**
 * Where a page kind lives in navigation, seen from `active`: the active space when its nav (or the
 * global rows) lists the kind, else the first space whose nav does; null when no nav lists it (a
 * record, a site). crates/omega-mcp's omega_open_page picks its default space the same way.
 */
export function navSpace(catalog: Catalog, active: string, kind: string): string | null {
  if (navKinds(catalog, active).includes(kind)) return active;
  return catalog.spaces.find((s) => s.nav.some((e) => e.kind === kind))?.id ?? null;
}

/**
 * Where `page` opens as a nav page, seen from space `here` (navSpace); null when it opens as a
 * record: a kind no nav lists, or a document param of its own (catalog `record`). Rust: Catalog::nav_home.
 */
export function navHome(catalog: Catalog, here: string, page: PageRef): string | null {
  return isDoc(catalog, page) ? null : navSpace(catalog, here, page.kind);
}

/** A page that is a document of its own (catalog `record` params: an easel, a CAD file), so a record. Rust: Catalog::is_doc. */
export const isDoc = (catalog: Catalog, page: PageRef) => !!catalog.pages.find((p) => p.kind === page.kind)?.record?.some((k) => !!page.params?.[k]);

/**
 * Which record a page shows, for "is it open already?": its kind plus the catalog's `key` params
 * (os.entity: type and id), or every param when none of those is given. Empty values don't count.
 */
export function recordKey(catalog: Catalog, page: PageRef): string {
  const key = catalog.pages.find((p) => p.kind === page.kind)?.key;
  const ps = page.params ?? {};
  const given = (ks: string[]) => ks.filter((k) => !!ps[k]).sort();
  const named = given(key ?? []);
  const names = named.length ? named : given(Object.keys(ps));
  return JSON.stringify([page.kind, ...names.map((k) => [k, ps[k]])]);
}

/**
 * A space's navigation tabs: the first tab of each of its nav (and global) kinds that isn't a
 * document (isDoc). Its row in the sidebar shows that tab; every other tab is a record.
 */
export function navTabIds(catalog: Catalog, s: Session, sp: Space): Set<string> {
  const kinds = new Set(navKinds(catalog, sp.id));
  const seen = new Set<string>();
  const out = new Set<string>();
  for (const id of sp.tabs) {
    const page = s.tabsById[id]?.page;
    const kind = page?.kind;
    if (page && kind && kinds.has(kind) && !seen.has(kind) && !isDoc(catalog, page)) {
      seen.add(kind);
      out.add(id);
    }
  }
  return out;
}

/** RFC 3339 → Unix milliseconds (0 when unreadable, as in Rust's cap). */
const seenAt = (t: Tab | undefined) => {
  const ms = t ? Date.parse(t.lastSeen) : NaN;
  return Number.isNaN(ms) ? 0 : ms;
};

/**
 * Keep `sp` to RECORD_TAB_LIMIT record tabs: close the least recently seen (ties: the earlier
 * one), never what is on screen or `keep`.
 */
function capRecords(catalog: Catalog, s: Session, sp: Space, keep: string) {
  const nav = navTabIds(catalog, s, sp);
  const records = sp.tabs.filter((id) => !nav.has(id));
  const extra = records.length - RECORD_TAB_LIMIT;
  if (extra <= 0) return;
  const protect = new Set([sp.activeTab, sp.split?.left, sp.split?.right, keep].filter(Boolean));
  const old = records
    .map((id, i) => ({ id, i, seen: seenAt(s.tabsById[id]) }))
    .filter((r) => !protect.has(r.id))
    .sort((x, y) => x.seen - y.seen || x.i - y.i);
  for (const { id } of old.slice(0, extra)) closeTab(s, id);
}

/**
 * Drop the pinned sites earlier builds seeded into every space (`retiredPinnedSites`, exact
 * URLs: Slack, Gmail, Calendar). Only pinned web tabs on a retired URL go; anything else stays.
 */
function retirePinnedSites(catalog: Catalog, s: Session) {
  const retired = new Set(catalog.retiredPinnedSites);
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
 * Pinned tabs are gone: an old session's pins (the Dashboard, a page someone pinned) become the
 * first of the space's tabs, so its nav rows and records find them.
 */
function unpinAll(s: Session) {
  for (const sp of s.spaces) {
    if (sp.pinned.length) sp.tabs = [...sp.pinned, ...sp.tabs];
    sp.pinned = [];
  }
  for (const c of s.closed) c.pinned = false;
  s.layout = "column";
}

/**
 * A stored session as this build reads it (Rust: serde on load): the keys earlier builds wrote
 * and this one no longer has (bookmarks, a tab's bookmark) are dropped, missing lists default.
 */
export function normalize(raw: Session): Session {
  const s = clone(raw);
  for (const sp of s.spaces) {
    delete (sp as { bookmarks?: unknown }).bookmarks;
    sp.pinned ??= [];
    sp.tabs ??= [];
  }
  for (const t of Object.values(s.tabsById)) delete (t as { bookmark?: unknown }).bookmark;
  s.closed ??= [];
  for (const c of s.closed) {
    delete (c.tab as { bookmark?: unknown }).bookmark;
    c.pinned ??= false;
  }
  return s;
}

/**
 * session_reconcile's work: the catalog is the source of spaces. A catalog space the session
 * lacks is added where the catalog puts it (showing its Dashboard); spaces no longer in the
 * catalog are folded into the first space rather than lost. Seeded pinned sites are removed and
 * every other pin becomes an ordinary tab (bookmarks are gone). Names, colours, tabs and the
 * active tab of a space the person has are kept.
 */
function reconcile(catalog: Catalog, s: Session) {
  retirePinnedSites(catalog, s);
  unpinAll(s);
  const byId = new Map(s.spaces.map((sp) => [sp.id, sp]));
  const spaces: Space[] = catalog.spaces.map((cs) => {
    const have = byId.get(cs.id);
    if (!have) return spaceFromCatalog(catalog, cs, s.tabsById);
    // A catalog rename / new icon / colour reaches everyone, unless the person set their own.
    const custom = new Set(have.custom ?? []);
    if (!custom.has("name")) have.name = cs.name;
    if (!custom.has("icon")) have.icon = cs.icon;
    if (!custom.has("color")) have.color = cs.color;
    have.lifecycle = cs.lifecycle;
    return have;
  });
  const first = spaces[0];
  for (const sp of s.spaces) {
    if (catalog.spaces.some((cs) => cs.id === sp.id)) continue;
    first.tabs.push(...sp.tabs);
    if (s.activeSpace === sp.id) s.activeSpace = first.id;
  }
  s.spaces = spaces;
  if (!s.spaces.some((x) => x.id === s.activeSpace)) s.activeSpace = first.id;
  foldNavTabs(catalog, s);
}

/**
 * A stored session as this build's catalog wants it (the web fallback's load; Rust's store does
 * the same): legacy keys dropped, then session_reconcile.
 */
export function migrate(catalog: Catalog, raw: Session): Session {
  const s = normalize(raw);
  reconcile(catalog, s);
  return s;
}

/** Duplicates in `items` by `key`, as "<what> <key> appears twice". */
function twice<T>(items: readonly T[], key: (t: T) => string, what: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of items.map(key)) {
    if (seen.has(k)) out.push(`${what} ${k} appears twice`);
    seen.add(k);
  }
  return out;
}

/** Why a catalog (the layout's effective one) is unusable for the ops; empty when sound. Rust: Catalog::problems. */
export function catalogProblems(c: Catalog): string[] {
  if (!c || !Array.isArray(c.spaces) || !Array.isArray(c.pages) || !Array.isArray(c.apps) || !Array.isArray(c.global)) return ["not a catalog"];
  const kinds = new Set(c.pages.map((p) => p.kind));
  const out = [...twice(c.spaces, (s) => s.id, "space"), ...twice(c.pages, (p) => p.kind, "page")];
  if (c.spaces.length === 0) out.push("no spaces");
  if (!kinds.has("space.home")) out.push("no space.home page");
  for (const s of c.spaces) {
    out.push(...twice(s.nav, (e) => e.kind, `space ${s.id} nav row`));
    for (const e of s.nav) if (!kinds.has(e.kind)) out.push(`space ${s.id} navigates to unknown kind ${e.kind}`);
  }
  for (const e of c.global) if (!kinds.has(e.kind)) out.push(`global row ${e.kind} is not a page`);
  return out;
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
  const out = removeTab(s, id);
  if (!out) return false;
  const { tab, loc } = out;
  s.closed.unshift({ tab, space: loc.space.id, pinned: loc.pinned, index: loc.index });
  s.closed.length = Math.min(s.closed.length, CLOSED_LIMIT);
  return true;
}

/** Take a tab out of the session (not into `closed`): relink its children, select the neighbour. */
function removeTab(s: Session, id: string) {
  const tab = s.tabsById[id];
  const loc = detach(s, id);
  if (!tab || !loc) return null;
  delete s.tabsById[id];
  // Children of a closed tab keep their place but lose the link.
  for (const t of Object.values(s.tabsById)) if (t.parent === id) t.parent = tab.parent;
  if (loc.space.activeTab === id) loc.space.activeTab = neighbour(loc.space, loc.pinned, loc.index);
  fixSplit(loc.space);
  return { tab, loc };
}

/**
 * A nav page asked for with params shows exactly that view: the page's own setup (the keys of its
 * catalog default params, e.g. a twin's url) stays, any earlier view state (a search, a focus) goes.
 * (Rust: land_view.)
 */
function landView(catalog: Catalog, tab: Tab, params: Record<string, string>) {
  const setup = Object.keys(catalog.pages.find((p) => p.kind === tab.page.kind)?.params ?? {});
  const cur = tab.page.params ?? {};
  const kept = Object.fromEntries(setup.filter((k) => k in cur).map((k) => [k, cur[k]]));
  tab.page.params = { ...kept, ...params };
}

/** The nav tab of `kind` in `sp`, if it has one: the first of that kind that isn't a document. */
const tabOfKind = (catalog: Catalog, s: Session, sp: Space, kind: string) =>
  sp.tabs.find((id) => s.tabsById[id]?.page.kind === kind && !isDoc(catalog, s.tabsById[id].page)) ?? null;

/**
 * A page lives in one place: each nav page (a space's row, or a global one) has at most one tab in
 * a space whose nav lists it, and none elsewhere. What older builds left folds in: a duplicate is
 * dropped (the first tab of the kind stays), a nav page in a space that doesn't list it moves to the
 * first space whose nav does, or is dropped when that space already has it. (Rust: fold_nav_tabs.)
 */
function foldNavTabs(catalog: Catalog, s: Session) {
  for (const sp of s.spaces) {
    const seen = new Set<string>();
    for (const id of [...sp.tabs]) {
      const page = s.tabsById[id]?.page;
      if (!page) continue;
      const kind = page.kind;
      const home = navHome(catalog, sp.id, page);
      if (!home) continue; // a record
      let drop: boolean;
      if (home === sp.id) {
        drop = seen.has(kind);
        seen.add(kind);
      } else {
        const to = s.spaces.find((x) => x.id === home);
        if (!to) continue;
        if (tabOfKind(catalog, s, to, kind)) drop = true;
        else {
          const loc = detach(s, id);
          if (loc) {
            if (loc.space.activeTab === id) loc.space.activeTab = neighbour(loc.space, false, loc.index);
            fixSplit(loc.space);
          }
          to.tabs.push(id);
          s.tabsById[id].parent = null;
          drop = false;
        }
      }
      if (drop) removeTab(s, id); // a copy of a page that is still there: nothing to bring back
    }
  }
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
      const want = args.space ?? s.activeSpace;
      let sp = space(s, want);
      let parent = args.parent ?? null;
      const home = navHome(catalog, want, args.page);
      if (home) {
        // A nav page has one tab, in the space whose nav lists it: opening it again shows that tab
        // (with params, exactly that view: landView), never a second one in Recent.
        sp = space(s, home);
        parent = null;
        const id = tabOfKind(catalog, s, sp, args.page.kind);
        if (id) {
          const params = args.page.params;
          if (params && Object.keys(params).length) landView(catalog, s.tabsById[id], params);
          if (args.activate !== false) show(s, sp, id);
          return s;
        }
      }
      // A record has one tab per space too: opened again (from another page, ⌘K, a link) it's shown.
      const same = args.new ? undefined : sp.tabs.find((id) => s.tabsById[id] && recordKey(catalog, s.tabsById[id].page) === recordKey(catalog, args.page));
      if (same) {
        // Just the record: as it was left. With a view of it too (a focus, a section): exactly that.
        const t = s.tabsById[same];
        const key = catalog.pages.find((p) => p.kind === t.page.kind)?.key ?? [];
        const view = Object.keys(args.page.params ?? {}).some((k) => !key.includes(k) && args.page.params![k]);
        if (view) t.page = { ...t.page, params: { ...args.page.params } };
        if (parent && parent !== same && sp.tabs.includes(parent)) t.parent = parent;
        if (args.activate !== false) show(s, sp, same);
        return s;
      }
      const tab = makeTab(catalog, args.page, parent, args.title);
      s.tabsById[tab.id] = tab;
      if (parent && sp.tabs.includes(parent)) {
        // A child opens after its parent and any siblings already opened from it.
        let i = sp.tabs.indexOf(parent) + 1;
        while (i < sp.tabs.length && s.tabsById[sp.tabs[i]]?.parent === parent) i++;
        sp.tabs.splice(i, 0, tab.id);
      } else sp.tabs.push(tab.id);
      if (args.activate !== false) {
        sp.activeTab = tab.id;
        s.activeSpace = sp.id;
      }
      capRecords(catalog, s, sp, tab.id);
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
      let sp = s.spaces.find((x) => x.id === c.space) ?? space(s, s.activeSpace);
      const home = navHome(catalog, sp.id, c.tab.page);
      if (home) {
        // A nav page comes back where it lives; if it's already there, that tab is shown.
        sp = space(s, home);
        c.tab = { ...c.tab, parent: null };
        const open = tabOfKind(catalog, s, sp, c.tab.page.kind);
        if (open) {
          show(s, sp, open);
          return s;
        }
      }
      // Back among the tabs (a legacy pinned tab too: pins are gone).
      sp.tabs.splice(Math.min(c.index, sp.tabs.length), 0, c.tab.id);
      if (c.tab.parent && !s.tabsById[c.tab.parent]) c.tab.parent = null;
      s.tabsById[c.tab.id] = { ...c.tab, lastSeen: now() };
      sp.activeTab = c.tab.id;
      s.activeSpace = sp.id;
      capRecords(catalog, s, sp, c.tab.id);
      return s;
    }

    case "tab_move": {
      const args = a as OpArgs["tab_move"];
      const loc = locate(s, args.id);
      if (!loc) throw new OpError(`no tab ${args.id}`);
      const to = space(s, args.space);
      detach(s, args.id);
      if (loc.space.activeTab === args.id && loc.space !== to)
        loc.space.activeTab = neighbour(loc.space, loc.pinned, loc.index);
      to.tabs.splice(Math.max(0, Math.min(args.index, to.tabs.length)), 0, args.id);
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
      // `layout` is retired (the top-tabs layout is gone): an old caller's value is ignored.
      const args = a as OpArgs["layout_set"];
      if (args.sidebarHidden !== undefined) s.sidebarHidden = args.sidebarHidden;
      return s;
    }

    case "session_reconcile": {
      // A session in memory that an older build made: drop its legacy keys as Rust's load does.
      const n = normalize(s);
      reconcile(catalog, n);
      return n;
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
      for (const sp of s.spaces) {
        // Nor a space's navigation tabs (its Dashboard, Inventory…): only records age out.
        const nav = navTabIds(catalog, s, sp);
        for (const id of sp.tabs) {
          const t = s.tabsById[id];
          if (!t || keep.has(id) || nav.has(id)) continue;
          const seen = Date.parse(t.lastSeen);
          if (!Number.isNaN(seen) && seen < cutoff) stale.push({ id, seen });
        }
      }
      // Oldest first, so the most recently seen ends up first in the reopen list.
      stale.sort((x, y) => x.seen - y.seen || x.id.localeCompare(y.id));
      for (const { id } of stale) closeTab(s, id);
      return s;
    }
  }
  throw new OpError(`unknown op ${String(op)}`);
}
