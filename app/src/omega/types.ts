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
export interface CatalogSpace {
  id: string;
  name: string;
  short: string;
  lifecycle: string | null;
  icon: string;
  color: SpaceColor;
  summary: string;
  goals: string[];
  pinned: string[];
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
  url: string;
  icon: string;
  description: string;
  spaces: string[];
}

export interface Catalog {
  spaces: CatalogSpace[];
  pages: CatalogPage[];
  apps: CatalogApp[];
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
  space_create: { name: string; icon?: string; color?: SpaceColor };
  space_update: { id: string; name?: string; icon?: string; color?: SpaceColor };
  space_delete: { id: string; keepTabsIn?: string };
  split_set: { space: string; left?: string; right?: string };
  layout_set: { layout?: Layout; sidebarHidden?: boolean };
}

export type Op = keyof OpArgs;

export interface ToolResult {
  code: number;
  stdout: string;
  stderr: string;
}
