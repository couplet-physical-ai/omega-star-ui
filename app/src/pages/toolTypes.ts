// The page-tool contract (see ./tools.ts). Kept apart, with no imports of page modules, so a
// page's tools.ts can use TAB_ARG while ./tools.ts is still collecting them.

import type { PageRef, Session, Tab } from "../omega/types";

/** JSON Schema for a tool's arguments (an object schema). */
export interface ToolSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolCaller {
  id: string;
  name: string;
  kind: string;
}

/** What a page tool can use. The bridge (omega/bridge/index.ts) provides it. */
export interface ToolContext {
  /** The session as it is now. */
  session(): Promise<Session>;
  /** Who is calling, when Rust says. */
  caller?: ToolCaller;
  /**
   * A tab of one of these kinds: `tab` if given (it must exist and be of such a kind, else
   * this throws), else the active tab if it is one, else the most recently seen one (the
   * active space first). null when there is none.
   */
  findTab(kinds: string | string[], tab?: string): Promise<Tab | null>;
  /** findTab, or open a page of the first kind (in the background unless `show`) when there is none. */
  ensureTab(
    kinds: string | string[],
    tab?: string,
    opts?: { space?: string; show?: boolean; params?: Record<string, string>; title?: string },
  ): Promise<Tab>;
  /** Open a page (tab_open); returns the new tab. */
  open(page: PageRef, opts?: { space?: string; activate?: boolean; title?: string; pinned?: boolean }): Promise<Tab>;
  /** Show a tab and wait until its page has mounted; returns the tab's pane element. */
  show(tabId: string): Promise<HTMLElement>;
  /** Run a page op registered with registerPageOp (omega/bridge) on a tab (shown first). */
  page(op: string, args: unknown, tabId?: string): Promise<unknown>;
  /**
   * Call a function an open page exposes with exposeTabApi (omega/bridge): shows the tab,
   * waits (≤ 15 s) for its page to expose `name`, and calls it. For tools that need the live
   * page (the CAD model in the viewer, a canvas's Yjs document).
   */
  call(tabId: string, name: string, args?: unknown): Promise<unknown>;
}

export interface PageTool {
  /** snake_case, unique across pages, e.g. "sheet_read". */
  name: string;
  /** For agents: what it does, what it returns, and anything to know first. */
  description: string;
  inputSchema: ToolSchema;
  /** True when it changes data (the driver ring shows; Stop refuses it). */
  acts: boolean;
  /** The page kinds it works on (for page_tools and docs). */
  kinds: string[];
  /** Returns anything JSON; throw an Error to answer an error. */
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<unknown>;
}

/** The `tab` argument every page tool takes. */
export const TAB_ARG = {
  type: "string",
  description: "A tab id (t-…) from omega_session. Default: the tab of this kind you're looking at, or the one seen last.",
} as const;
