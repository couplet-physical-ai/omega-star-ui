// The app's fixed navigation, from catalog/spaces.json: every space's `nav` (its Dashboard
// first, then at most five pages) and the `global` rows (Home, Activity, My Tuesday). The same
// for everyone; nothing here is per person.
//
// A space's first tab of each of these kinds is its *nav tab*: the sidebar row shows it, and
// clicking the row (or `openNav`) selects it instead of opening another. Every other tab is a
// record (a unit, a lot, a filtered child view): those are what Recent lists.

import { catalog, type CatalogNavEntry, type Op, type OpArgs, type Session, type Space, type Tab } from "../omega";
import { navHome, navTabIds, recordKey } from "../omega/ops";

export interface NavItem {
  kind: string;
  /** The row's word ("Work orders"): the catalog `label`, else the page's title. */
  label: string;
  /** A lucide icon name (the page's). */
  icon: string;
}

function item(e: CatalogNavEntry): NavItem | null {
  const page = catalog.pages.find((p) => p.kind === e.kind);
  return page ? { kind: e.kind, label: e.label ?? page.title, icon: page.icon } : null;
}

const spaceEntries = (spaceId: string) => catalog.spaces.find((s) => s.id === spaceId)?.nav ?? [];

// The catalog never changes while the app runs: the rows are built once, so memoised rows keep their props.
const itemsBySpace = new Map<string, NavItem[]>();
let globalItems: NavItem[] | null = null;

/** The space's fixed pages, in order, Dashboard (space.home) first. */
export function spaceNavItems(spaceId: string): NavItem[] {
  let items = itemsBySpace.get(spaceId);
  if (!items) itemsBySpace.set(spaceId, (items = spaceEntries(spaceId).map(item).filter((x): x is NavItem => !!x)));
  return items;
}

/** The space's fixed page kinds, in order: `space.home` first. */
export function spaceNav(spaceId: string): string[] {
  return spaceNavItems(spaceId).map((i) => i.kind);
}

/** The rows outside any space: Home (exodyne.glance), Activity (changewatch), My Tuesday (tuesday.mine). */
export function globalNav(): NavItem[] {
  return (globalItems ??= catalog.global.map(item).filter((x): x is NavItem => !!x));
}

export const isGlobalKind = (kind: string) => catalog.global.some((e) => e.kind === kind);

/** Whether `kind` is one of the space's nav pages (its own or a global one). */
export const isNavKind = (spaceId: string, kind: string) => isGlobalKind(kind) || spaceEntries(spaceId).some((e) => e.kind === kind);

/**
 * What a page is called in navigation: the space's label for it ("Dashboard", "Work orders"),
 * else a global row's ("Activity"), else the page's catalog title.
 */
export function navLabel(kind: string, spaceId?: string): string {
  const own = spaceId ? spaceEntries(spaceId).find((e) => e.kind === kind) : undefined;
  const any = own ?? catalog.global.find((e) => e.kind === kind) ?? catalog.spaces.flatMap((s) => s.nav).find((e) => e.kind === kind && e.kind !== "space.home");
  return any?.label ?? catalog.pages.find((p) => p.kind === kind)?.title ?? kind;
}

/** The space a page belongs to in navigation: `preferred` when its nav lists it, else the first that does. */
export function navSpaceOf(kind: string, preferred?: string): string | undefined {
  if (preferred && spaceEntries(preferred).some((e) => e.kind === kind)) return preferred;
  return catalog.spaces.find((s) => s.nav.some((e) => e.kind === kind))?.id;
}

/** The space's nav tabs by kind (the first tab of each nav kind). */
export function navTabs(session: Session, sp: Space): Map<string, Tab> {
  const out = new Map<string, Tab>();
  for (const id of navTabIds(catalog, session, sp)) {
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
  const nav = navTabIds(catalog, session, sp);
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
 * `spaceId` defaults to the active space (global pages open in the space you're in).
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
  const tab = sp && navTabs(session, sp).get(kind);
  const has = !!params && Object.keys(params).length > 0;
  if (tab && !has) return call("tab_select", { id: tab.id });
  return call("tab_open", { page: has ? { kind, params: params! } : { kind }, space: sp?.id });
}
