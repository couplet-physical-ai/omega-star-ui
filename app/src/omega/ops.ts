// The session ops as pure functions: (session, args) → new session. The desktop app runs the
// Rust versions in crates/omega-core; this copy backs the plain-browser fallback and the tests,
// and is the reference the Rust side is checked against (tests/fixtures).

import type { Catalog, OpArgs, Session, Space, Tab } from "./types";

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

function titleFor(catalog: Catalog, kind: string, params?: Record<string, string>): string {
  if (kind === "app" && params?.app) {
    const app = catalog.apps.find((a) => a.id === params.app);
    if (app) return app.title;
  }
  return catalog.pages.find((p) => p.kind === kind)?.title ?? kind;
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

/** A fresh session from the catalog: one space per catalog space, its pinned pages open. */
export function initialSession(catalog: Catalog): Session {
  const tabsById: Record<string, Tab> = {};
  const spaces: Space[] = catalog.spaces.map((cs) => {
    const pinned = cs.pinned.map((kind) => {
      const def = catalog.pages.find((p) => p.kind === kind);
      const tab = makeTab(catalog, { kind, params: { ...(def?.params ?? {}) } }, null);
      tabsById[tab.id] = tab;
      return tab.id;
    });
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
      if (!catalog.pages.some((p) => p.kind === args.page.kind)) throw new OpError(`unknown page kind ${args.page.kind}`);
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
      loc.space.activeTab = id;
      s.activeSpace = loc.space.id;
      s.tabsById[id].lastSeen = now();
      return s;
    }

    case "tab_close": {
      const { id } = a as OpArgs["tab_close"];
      const tab = s.tabsById[id];
      const loc = detach(s, id);
      if (!tab || !loc) throw new OpError(`no tab ${id}`);
      delete s.tabsById[id];
      s.closed.unshift({ tab, space: loc.space.id, pinned: loc.pinned, index: loc.index });
      s.closed.length = Math.min(s.closed.length, CLOSED_LIMIT);
      // Children of a closed tab keep their place but lose the link.
      for (const t of Object.values(s.tabsById)) if (t.parent === id) t.parent = tab.parent;
      if (loc.space.activeTab === id) loc.space.activeTab = neighbour(loc.space, loc.pinned, loc.index);
      fixSplit(loc.space);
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

    case "space_create": {
      const args = a as OpArgs["space_create"];
      const sp: Space = {
        id: newId("s"),
        name: args.name.trim() || "Untitled",
        icon: args.icon ?? "folder",
        color: args.color ?? "slate",
        lifecycle: null,
        pinned: [],
        tabs: [],
        activeTab: null,
        split: null,
      };
      const home = makeTab(catalog, { kind: "space.home" }, null);
      s.tabsById[home.id] = home;
      sp.pinned.push(home.id);
      sp.activeTab = home.id;
      s.spaces.push(sp);
      s.activeSpace = sp.id;
      return s;
    }

    case "space_update": {
      const args = a as OpArgs["space_update"];
      const sp = space(s, args.id);
      if (args.name !== undefined) sp.name = args.name.trim() || sp.name;
      if (args.icon !== undefined) sp.icon = args.icon;
      if (args.color !== undefined) sp.color = args.color;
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
  }
  throw new OpError(`unknown op ${String(op)}`);
}
