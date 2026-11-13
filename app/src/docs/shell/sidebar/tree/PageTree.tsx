// STUB (worker A replaces this file): the current space's page tree in the sidebar.

import type { PageRef } from "../../../../omega";

export interface PageTreeProps {
  /** The space whose tree to show. */
  spaceKey: string;
  /** The page in front (lit, its ancestors expanded and scrolled into view). */
  currentPageId: string | null;
  /** Open a Docs view (a plain click on a row). */
  onOpen(ref: PageRef): void;
}

export function PageTree(_props: PageTreeProps) {
  return null;
}
