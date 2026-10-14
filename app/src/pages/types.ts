import type { PageRef, Space, Tab } from "../omega";

/** What every page component gets. See docs/architecture.md › Pages. */
export interface PageProps {
  tab: Tab;
  space: Space;
  /** Merge small state into the tab's params (persisted with the session). */
  setParams(p: Record<string, string>): void;
  setTitle(t: string): void;
  /** Open another page as a child tab of this one (a trail). */
  open(page: PageRef, opts?: { pinned?: boolean }): void;
  /** True when the tab is on screen (pages can pause work while hidden). */
  visible: boolean;
}
