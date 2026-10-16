// The session model and ops, as in docs/architecture.md. Rust (crates/omega-core) owns the
// real thing; these types mirror its JSON exactly.

export type SpaceColor = "orange" | "amber" | "green" | "blue" | "purple" | "pink" | "slate" | "red";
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
  /** The bookmark this tab was opened from (bookmark_open), so the bookmark row reuses it. */
  bookmark?: string;
}

/** A saved page of a space (the Bookmarks section): our own pages first, then live sites (kind web). */
export interface Bookmark {
  id: string;
  title: string;
  page: PageRef;
  /** A lucide icon name; the page kind's icon when absent. */
  icon?: string;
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
  pinned: string[];
  tabs: string[];
  activeTab: string | null;
  split: Split | null;
  bookmarks: Bookmark[];
  /** Which of name / icon / color the person set themselves (space_update); the others follow the catalog on reconcile. */
  custom?: ("name" | "icon" | "color")[];
}

export interface ClosedTab {
  tab: Tab;
  space: string;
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
/** A page or site in catalog/spaces.json (a space's `bookmarks`, the `pinnedSites`). */
export interface CatalogBookmark {
  kind: string;
  params?: Record<string, string>;
  /** Defaults to the page's catalog title (a site needs one). */
  title?: string;
  icon?: string;
  /** A hint shown in the tooltip (e.g. "Needs the tunnel"). */
  note?: string;
}

export interface CatalogSpace {
  id: string;
  name: string;
  short: string;
  lifecycle: string | null;
  icon: string;
  color: SpaceColor;
  summary: string;
  goals: string[];
  /** Page kinds pinned at the top of the space. */
  pinned: string[];
  /** Seeded into the space's Bookmarks section: embeds (our pages) first, then live sites. */
  bookmarks: CatalogBookmark[];
}

export interface CatalogPage {
  kind: string;
  title: string;
  icon: string;
  description: string;
  spaces: string[];
  params?: Record<string, string>;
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
  /** Live sites pinned in every catalog space after its pinned pages (none today). */
  pinnedSites: CatalogBookmark[];
  /** URLs of web tabs an earlier build pinned from `pinnedSites` (Slack, Gmail, Calendar); session_reconcile unpins them. */
  retiredPinnedSites: string[];
}

// Op arguments (Tauri command name → args). Names match the MCP tools minus "omega_".
export interface OpArgs {
  session_get: Record<string, never>;
  tab_open: { page: PageRef; space?: string; pinned?: boolean; parent?: string | null; activate?: boolean; title?: string };
  tab_select: { id: string };
  tab_close: { id: string };
  tab_reopen: Record<string, never>;
  tab_pin: { id: string; pinned: boolean };
  tab_move: { id: string; space: string; index: number; pinned?: boolean };
  tab_update: { id: string; title?: string; params?: Record<string, string> };
  space_select: { id: string };
  space_update: { id: string; name?: string; icon?: string; color?: SpaceColor };
  /** Kept for the store and tests; not offered in the UI or over MCP (spaces come from the catalog). */
  space_delete: { id: string; keepTabsIn?: string };
  split_set: { space: string; left?: string; right?: string };
  layout_set: { layout?: Layout; sidebarHidden?: boolean };
  bookmark_add: { space?: string; page: PageRef; title?: string; icon?: string; index?: number };
  bookmark_remove: { space: string; id: string };
  bookmark_move: { space: string; id: string; index: number };
  bookmark_open: { id: string; space?: string; activate?: boolean };
  /** Copper's Today archive: close today's tabs nobody has looked at for maxAgeHours (never pinned, never what's on screen). */
  session_sweep: { maxAgeHours: number; now?: string };
  /** The catalog is the source of spaces: add the ones the session lacks, fold away the rest; `seed` re-seeds bookmarks and pinned sites. */
  session_reconcile: { seed?: string[] };
}

export type Op = keyof OpArgs;

export interface ToolResult {
  code: number;
  stdout: string;
  stderr: string;
}
