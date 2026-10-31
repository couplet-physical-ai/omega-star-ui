// The layout's shapes (CONTRACT §3.1, §3.3, §3.5, §5.5), mirrored by the Rust server's
// src/platform/layout/types.rs. Field names are the wire names.
import type { PluginContributes, PluginExpose } from "../types";

/** One node of the tree: a nav entry, section, tab, column, field… (`kind` names what it is). */
export interface LayoutNode {
  id: string;
  kind?: string;
  title?: string;
  label?: string;
  icon?: string;
  /** A component ref: `builtin:<id>`, `os.<name>` or `plugin:<plugin-id>/<expose>`. */
  component?: string;
  hidden?: boolean;
  /** Resolved only: hidden by a locked org/audience overlay; the person's own overlay can't show it. */
  locked?: boolean;
  props?: Record<string, unknown>;
  /** Props the host page evaluates before showing it, e.g. `{ entity: "part" }` on `os.entity`. */
  when?: Record<string, unknown>;
  children?: LayoutNode[];
}

/** A nav entry: a page to open, with the sidebar's word for it and optional params. */
export interface NavNode {
  id: string;
  page: string;
  label?: string;
  icon?: string;
  hidden: boolean;
  /** Resolved only: hidden by a locked overlay (omit it from Customize and pickers). */
  locked?: boolean;
  params?: Record<string, string>;
}

export interface SpaceNode {
  id: string;
  title: string;
  short?: string;
  icon?: string;
  color?: string;
  lifecycle?: string | null;
  purpose?: string;
  /** Plugin spaces: the page kind the space lands on (`space.home` when absent). */
  home?: string;
  source?: PageSource;
  /** The plugin id, on plugin spaces. */
  plugin?: string;
  hidden: boolean;
  /** Resolved only: hidden by a locked overlay (omit it from Customize and pickers). */
  locked?: boolean;
  nav: NavNode[];
}

export type PageSource = "builtin" | "config" | "plugin";

export interface PageNode {
  id: string;
  title: string;
  icon?: string;
  description?: string;
  source: PageSource;
  /** The plugin id, on plugin pages. */
  plugin?: string;
  component: string;
  /** "fixed": the page's insides can't be rearranged yet (one `main` section). */
  layout?: "fixed";
  sections: LayoutNode[];
  hidden?: boolean;
  /** Resolved only: hidden by a locked overlay. */
  locked?: boolean;
  props?: Record<string, unknown>;
}

export interface LayoutWarning {
  /** The overlay's slug (or the plugin contribution's id) whose op was skipped. */
  overlay: string;
  /** The op's index in that overlay. */
  op: number;
  /** `locked`: a person's `show`/`move` on what a locked overlay hid (skipped). */
  code: "target_missing" | "parent_missing" | "kind_mismatch" | "anchor_missing" | "id_conflict" | "invalid_op" | "locked" | (string & {});
  target: string;
}

/** The resolved layout every client renders (`omegastar-layout/1`). */
export interface Layout {
  schema: "omegastar-layout/1";
  revision: string;
  /** Which built-in base produced it, e.g. `client-0.5.0`. */
  base: string;
  global: NavNode[];
  spaces: SpaceNode[];
  pages: Record<string, PageNode>;
  warnings: LayoutWarning[];
}

// ---------- ops (omegastar-layout-ops/1) ----------

/** Where a moved or added node lands among its new siblings: one of these at most. */
export interface Placement {
  before?: string;
  after?: string;
  index?: number;
}

export type SettableValues = {
  title?: string;
  label?: string;
  icon?: string;
  color?: string;
  short?: string;
  purpose?: string;
  params?: Record<string, string>;
  /** Deep-merged into the node's props; a null value deletes that key. */
  props?: Record<string, unknown>;
};

export type LayoutOp =
  | { op: "hide"; target: string }
  | { op: "show"; target: string }
  | { op: "set"; target: string; values: SettableValues }
  | ({ op: "move"; target: string; parent?: string } & Placement)
  /** `exclusive`: an existing sibling with that id skips the add (`id_conflict`) instead of updating it. */
  | ({ op: "add"; parent: string; node: AddedNode; exclusive?: boolean } & Placement)
  | { op: "remove"; target: string };

/** What `add` inserts: a space, nav entry, page or any child node. */
export type AddedNode = (LayoutNode | NavNode | SpaceNode | PageNode) & { id: string };

export type OverlayScope = "org" | "audience" | "person";

/** One overlay's ops for `resolve()`, named for its warnings. */
export interface OverlayOps {
  overlay: string;
  ops: readonly LayoutOp[];
  /** Its level; `person` is the one a lock holds against (plugin contributions have none). */
  scope?: OverlayScope;
  /** Its hides lock: only org and audience overlays may be locked. */
  locked?: boolean;
}

// ---------- inputs (GET /platform/layout) ----------

export interface OverlayInput {
  slug: string;
  scope: OverlayScope;
  revision: number;
  /** Admin-set: this overlay's hides stick against the person's own overlay (servers before 0.7.0 omit it). */
  locked?: boolean;
  ops: LayoutOp[];
}

export type PluginStatus = "available" | "installed" | "update" | "dismissed" | "blocked";

/** A plugin in the caller's inputs (§5.5); contributions apply only when `status` is installed. */
export interface PluginInput {
  id: string;
  version: string;
  digest: string;
  remote: { name: string; entry: string };
  exposes: Record<string, PluginExpose>;
  contributes: PluginContributes;
  settings: Record<string, unknown>;
  status: PluginStatus;
}

export interface LayoutInputs {
  revision: string;
  base_version: string;
  overlays: OverlayInput[];
  plugins: PluginInput[];
}

// ---------- the built-in base (client/catalog/layout.json) ----------

export interface LayoutBaseFile {
  schema: "omegastar-layout-base/1";
  version: string;
  nav: { global: { id: string; page: string }[]; spaces: Record<string, { id: string; page: string }[]> };
  pages: Record<string, { layout?: "fixed"; sections: LayoutNode[] }>;
}
