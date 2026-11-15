// The app's navigation: every space's `nav` (Dashboard first) and the `global` rows (Home, Activity, My Tuesday), as
// the resolved layout arranges them (order, labels, icons, hidden); with no overlays, exactly catalog/spaces.json.
//
// A space's first tab of each of these kinds is its *nav tab*: the sidebar row shows it, and
// clicking the row (or `openNav`) selects it instead of opening another. Every other tab is a
// record (a unit, a lot, a filtered child view): those are what Recent lists. Hidden rows keep their nav tabs.

import { currentCatalog, type Catalog, type Op, type OpArgs, type Session, type Space, type Tab } from "../omega";
import { landingKind, navHome, navTabIds, recordKey } from "../omega/ops";
import { currentLayout, listedWhenHidden, navShown } from "../platform/layout/hooks";
import type { Layout, NavNode } from "../platform/layout/types";
import { DOCS_ROW, isDocsView } from "./docsMode";

export interface NavItem {
  kind: string;
  /** The row's word ("Work orders"): the layout's `label`, else the page's title. */
  label: string;
  /** A lucide icon name (the row's own, else the page's). */
  icon: string;
  /** Hidden by the layout: only listed with `all` (Customize shows it dimmed). */
  hidden?: boolean;
}

/** The rows are rebuilt only when the layout or the catalog changes, so memoised rows keep their props. */
let builtFor: { layout: Layout; catalog: Catalog } | null = null;
let itemsBySpace = new Map<string, NavItem[]>();
let globalItems = new Map<boolean, NavItem[]>();

function fresh(): { layout: Layout; catalog: Catalog } {
  const layout = currentLayout();
  const catalog = currentCatalog();
  if (builtFor?.layout !== layout || builtFor.catalog !== catalog) {
    builtFor = { layout, catalog };
    itemsBySpace = new Map();
    globalItems = new Map();
  }
  return builtFor;
}

/** One row, or null for a page the catalog lacks. */
function item(layout: Layout, catalog: Catalog, n: NavNode): NavItem | null {
  const page = catalog.pages.find((p) => p.kind === n.page);
  if (!page) return null;
  const row: NavItem = { kind: n.page, label: n.label ?? page.title, icon: n.icon ?? page.icon };
  return navShown(layout, n) ? row : { ...row, hidden: true };
}

/** A row an admin's overlay hid for good: Customize of my own layout leaves it out (CONTRACT §2). */
const lockedRow = (layout: Layout, n: NavNode) => !listedWhenHidden(n) || !listedWhenHidden(layout.pages[n.page] ?? {});

/** A list's rows: one per page kind (the first), hidden ones only with `all` (never locked ones). */
function items(nodes: readonly NavNode[], all: boolean): NavItem[] {
  const { layout, catalog } = fresh();
  const seen = new Set<string>();
  const out: NavItem[] = [];
  for (const n of nodes) {
    const row = seen.has(n.page) ? null : item(layout, catalog, n);
    if (!row || (row.hidden && (!all || lockedRow(layout, n)))) continue;
    seen.add(n.page);
    out.push(row);
  }
  return out;
}

const spaceEntries = (spaceId: string) => currentCatalog().spaces.find((s) => s.id === spaceId)?.nav ?? [];

/** The space's pages, in order, Dashboard (space.home) first; `all` adds the hidden ones (Customize). */
export function spaceNavItems(spaceId: string, all = false): NavItem[] {
  const { layout } = fresh();
  const key = `${all ? "all" : "shown"}:${spaceId}`;
  let list = itemsBySpace.get(key);
  if (!list) itemsBySpace.set(key, (list = items(layout.spaces.find((s) => s.id === spaceId)?.nav ?? [], all)));
  return list;
}

/** The space's visible page kinds, in order (⌘1…⌘9): `space.home` first. */
export function spaceNav(spaceId: string): string[] {
  return spaceNavItems(spaceId).map((i) => i.kind);
}

/**
 * The rows outside any space: Home (exodyne.glance), Activity (changewatch), My Tuesday (tuesday.mine) and Docs
 * (docs.home, drawn as the Apps | Docs switch). Docs' other views are nav kinds but never rows.
 */
export function globalNav(all = false): NavItem[] {
  const { layout } = fresh();
  let list = globalItems.get(all);
  if (!list) globalItems.set(all, (list = items(layout.global.filter((n) => !isDocsView(n.page)), all)));
  return list;
}

/** Whether the layout shows Docs to this person (an admin can hide the Docs row per audience). */
export const docsShown = (): boolean => globalNav().some((i) => i.kind === DOCS_ROW);

/** Whether the layout hides space `id` (its tabs stay; the sidebar and space cycling skip it). */
export const isSpaceHidden = (id: string): boolean => !!fresh().layout.spaces.find((s) => s.id === id)?.hidden;

/** A space an admin's overlay hid for good: Customize of my own layout leaves it out (CONTRACT §2). */
const isSpaceLocked = (id: string): boolean => !listedWhenHidden(fresh().layout.spaces.find((s) => s.id === id) ?? {});

/** The spaces ⌃⌥1…9 / ⌃⌥←→ cycle through and the sidebar lists: not hidden ones (`all`: every one but locked ones). */
// A layout that hides every space is ignored rather than leaving nothing to show.
export function visibleSpaces(session: Session, all = false): Space[] {
  const shown = session.spaces.filter((s) => (all ? !isSpaceLocked(s.id) : !isSpaceHidden(s.id)));
  return shown.length ? shown : session.spaces;
}

export const isGlobalKind = (kind: string) => currentCatalog().global.some((e) => e.kind === kind);

/** Whether `kind` is one of the space's nav pages (its own or a global one). */
export const isNavKind = (spaceId: string, kind: string) => isGlobalKind(kind) || spaceEntries(spaceId).some((e) => e.kind === kind);

/**
 * What a page is called in navigation: the space's label for it ("Dashboard", "Work orders"),
 * else a global row's ("Activity"), else the page's catalog title.
 */
export function navLabel(kind: string, spaceId?: string): string {
  const own = spaceId ? spaceEntries(spaceId).find((e) => e.kind === kind) : undefined;
  const catalog = currentCatalog();
  const any = own ?? catalog.global.find((e) => e.kind === kind) ?? catalog.spaces.flatMap((s) => s.nav).find((e) => e.kind === kind && e.kind !== "space.home");
  return any?.label ?? catalog.pages.find((p) => p.kind === kind)?.title ?? kind;
}

/** The space a page belongs to in navigation: `preferred` when its nav lists it, else the first that does. */
export function navSpaceOf(kind: string, preferred?: string): string | undefined {
  if (preferred && spaceEntries(preferred).some((e) => e.kind === kind)) return preferred;
  return currentCatalog().spaces.find((s) => s.nav.some((e) => e.kind === kind))?.id;
}

/** The space's nav tabs by kind (the first tab of each nav kind). */
export function navTabs(session: Session, sp: Space): Map<string, Tab> {
  const out = new Map<string, Tab>();
  for (const id of navTabIds(currentCatalog(), session, sp)) {
    const t = session.tabsById[id];
    if (t) out.set(t.page.kind, t);
  }
  return out;
}

/**
 * The space's record tabs, in the space's order: everything but its nav tabs, and never a stray
 * copy of a nav page (omega/ops.ts keeps one per space; an agent's tab_move could still make one).
 * A nav page opened as a document of its own (an easel, a CAD file: catalog `record`) is a record.
 */
export function recordTabs(session: Session, sp: Space): Tab[] {
  const catalog = currentCatalog();
  const nav = navTabIds(catalog, session, sp);
  return [...sp.pinned, ...sp.tabs]
    .filter((id) => !nav.has(id))
    .map((id) => session.tabsById[id])
    .filter((t) => t && !navHome(catalog, sp.id, t.page));
}

/** How many records the sidebar's Recent lists. */
export const RECENT_LIMIT = 5;

/**
 * The sidebar's Recent: the space's records, most recently opened first, at most RECENT_LIMIT;
 * the one in front is always among them.
 */
export function recentRecords(session: Session, sp: Space, limit = RECENT_LIMIT): Tab[] {
  const sorted = recordTabs(session, sp)
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (b.t.createdAt ?? "").localeCompare(a.t.createdAt ?? "") || b.i - a.i)
    .map((x) => x.t);
  // One row per record: an older session's second tab of the same one stays out (unless in front).
  const catalog = currentCatalog();
  const key = (t: Tab) => recordKey(catalog, t.page);
  const lead = new Map<string, Tab>();
  for (const t of sorted) if (!lead.has(key(t)) || t.id === sp.activeTab) lead.set(key(t), t);
  const all = sorted.filter((t) => lead.get(key(t)) === t);
  const out = all.slice(0, limit);
  const front = sp.activeTab ? all.find((t) => t.id === sp.activeTab) : undefined;
  if (front && !out.includes(front)) out.splice(limit - 1, 1, front);
  return out;
}

/**
 * The nav page a record came from, for the sidebar's highlight and the breadcrumb: the first nav
 * tab up its trail of parents, else (a second, filtered view of a nav page) that page's kind;
 * null when nothing says (a record opened from ⌘K or a link).
 */
export function originKind(session: Session, sp: Space, tab: Tab): string | null {
  const nav = navTabIds(currentCatalog(), session, sp);
  if (nav.has(tab.id)) return tab.page.kind;
  const seen = new Set<string>([tab.id]);
  for (let p = tab.parent; p && !seen.has(p); ) {
    seen.add(p);
    const up = session.tabsById[p];
    if (!up) break;
    if (nav.has(up.id)) return up.page.kind;
    p = up.parent;
  }
  return isNavKind(sp.id, tab.page.kind) ? tab.page.kind : null;
}

type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<unknown>;

/**
 * Go to a nav page: select the space's tab of that kind if it has one, else open it there.
 * `spaceId` defaults to the active space (global pages open in the space you're in); `space.home` is the space's
 * landing (a plugin space's `home` page).
 *
 * With `params` (e.g. `{ stage: "install" }`, `{ site }`) it shows exactly that view on that same
 * tab (omega/ops.ts landView: earlier filters go, the page's setup stays); without, the page as it was left.
 */
export async function openNav(
  session: Session,
  call: Call,
  kind: string,
  spaceId: string = session.activeSpace,
  params?: Record<string, string>,
): Promise<unknown> {
  const sp = session.spaces.find((s) => s.id === spaceId) ?? session.spaces[0];
  if (kind === "space.home" && sp) kind = landingKind(currentCatalog(), sp.id);
  const tab = sp && navTabs(session, sp).get(kind);
  const has = !!params && Object.keys(params).length > 0;
  if (tab && !has) return call("tab_select", { id: tab.id });
  return call("tab_open", { page: has ? { kind, params: params! } : { kind }, space: sp?.id });
}
