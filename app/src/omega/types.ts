// The session model and ops, as in docs/architecture.md. Rust (crates/omega-core) owns the
// real thing; these types mirror its JSON exactly.

export type SpaceColor = "orange" | "amber" | "green" | "blue" | "purple" | "pink" | "slate" | "red";
/** "row" (tabs across the top) is retired: old sessions load, session_reconcile resets them to "column". */
export type Layout = "column" | "row";

export interface PageRef {
  kind: string;
  params?: Record<string, string>;
}

export interface Tab {
  id: string;
  page: PageRef;
  title: string;
  parent: string | null;
  createdAt: string;
  lastSeen: string;
}

export interface Split {
  left: string;
  right: string;
}

export interface Space {
  id: string;
  name: string;
  icon: string;
  color: SpaceColor;
  lifecycle: string | null;
  /** Legacy: pinned tabs are gone (the catalog's `nav` is fixed); always [] once reconciled. */
  pinned: string[];
  tabs: string[];
  activeTab: string | null;
  split: Split | null;
  /** @deprecated Bookmarks are gone; never set (old sessions lose them on load). */
  bookmarks?: never[];
  /** Which of name / icon / color the person set themselves (space_update); the others follow the catalog on reconcile. */
  custom?: ("name" | "icon" | "color")[];
}

export interface ClosedTab {
  tab: Tab;
  space: string;
  /** Legacy (pinned tabs are gone): false once reconciled. */
  pinned: boolean;
  index: number;
}

export interface Session {
  version: 1;
  activeSpace: string;
  layout: Layout;
  sidebarHidden: boolean;
  spaces: Space[];
  tabsById: Record<string, Tab>;
  closed: ClosedTab[];
}

// catalog/*.json
/** One row of fixed navigation in catalog/spaces.json (a space's `nav`, the `global` rows). */
export interface CatalogNavEntry {
  kind: string;
  /** The sidebar's word for it; the page's catalog title when absent. */
  label?: string;
}

export interface CatalogSpace {
  id: string;
  name: string;
  short: string;
  lifecycle: string | null;
  icon: string;
  color: SpaceColor;
  /** The space's one-line lede on its Dashboard. */
  purpose?: string;
  /** A plugin space's landing page kind (`plugin:<id>/<page>`); base spaces land on their Dashboard (space.home). */
  home?: string;
  /** The space's fixed pages, its landing (space.home, or `home`) first; the same for everyone. */
  nav: CatalogNavEntry[];
}

export interface CatalogPage {
  kind: string;
  title: string;
  icon: string;
  description: string;
  spaces: string[];
  params?: Record<string, string>;
  /** Params that make a nav page a document of its own (a canvas `doc`, a CAD `path`): opened with one, it's a record. */
  record?: string[];
  /** Params that name a record of this kind (os.entity: type, id): opened again with the same, its tab is shown. Default: every param. */
  key?: string[];
}

export interface CatalogApp {
  id: string;
  title: string;
  /** Built into Omega Star: opens this page kind instead of embedding `url` (its address on the web app). */
  page?: string;
  url: string;
  icon: string;
  description: string;
  spaces: string[];
}

export interface Catalog {
  spaces: CatalogSpace[];
  pages: CatalogPage[];
  apps: CatalogApp[];
  /** Rows outside any space (Home, Activity, My Tuesday): they open in the active space. */
  global: CatalogNavEntry[];
  /** URLs of web tabs earlier builds pinned in every space (Slack, Gmail, Calendar); session_reconcile removes them. */
  retiredPinnedSites: string[];
}

// Op arguments (Tauri command name → args). Names match the MCP tools minus "omega_".
export interface OpArgs {
  session_get: Record<string, never>;
  /** `new`: a second tab even when the space already has this record open. */
  tab_open: { page: PageRef; space?: string; parent?: string | null; activate?: boolean; title?: string; new?: boolean };
  tab_select: { id: string };
  tab_close: { id: string };
  tab_reopen: Record<string, never>;
  tab_move: { id: string; space: string; index: number };
  tab_update: { id: string; title?: string; params?: Record<string, string> };
  space_select: { id: string };
  space_update: { id: string; name?: string; icon?: string; color?: SpaceColor };
  /** Kept for the store and tests; not offered in the UI or over MCP (spaces come from the catalog). */
  space_delete: { id: string; keepTabsIn?: string };
  split_set: { space: string; left?: string; right?: string };
  /** Shows or hides the sidebar (`layout` is retired and ignored). */
  layout_set: { sidebarHidden?: boolean };
  /** The archive: close record tabs nobody has looked at for maxAgeHours (never a space's nav pages, never what's on screen). */
  session_sweep: { maxAgeHours: number; now?: string };
  /** The catalog is the source of spaces: add the ones the session lacks, fold away the rest, drop old pins and seeded sites. */
  session_reconcile: Record<string, never>;
}

export type Op = keyof OpArgs;

export interface ToolResult {
  code: number;
  stdout: string;
  stderr: string;
}
