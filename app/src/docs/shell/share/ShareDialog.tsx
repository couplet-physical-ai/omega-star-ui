// STUB (worker E replaces this file): who can see and edit a page or a space, and the links to share it.

import type { DocSpace, Page } from "../../data/types";

export type ShareTarget = { kind: "page"; page: Page } | { kind: "space"; space: DocSpace };

export interface ShareDialogProps {
  target: ShareTarget;
  onClose(): void;
}

export function ShareDialog(_props: ShareDialogProps) {
  return null;
}
