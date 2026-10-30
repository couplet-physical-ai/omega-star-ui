// owned by T-19
// Customize mode (CONTRACT §6.5). Stubs with final signatures: pages and the shell wrap their sections, tabs and
// column headers in this chrome now, so T-19 lights it up without touching page files.
import type { ReactNode } from "react";
import type { LayoutNode } from "../layout/types";

/** Whose layout a Customize session edits: mine, the org overlay (admins), or an overlay the caller owns. */
export type CustomizeTarget = { kind: "me" } | { kind: "org" } | { kind: "overlay"; slug: string };

/** True while Customize mode is on in this window. */
export function useCustomizing(): boolean {
  return false;
}

export function startCustomize(_target: CustomizeTarget = { kind: "me" }): void {}

export function stopCustomize(): void {}

export interface ChromeProps {
  /** The node's own address, e.g. `page:inventory.sheet/section:stock`. */
  address: string;
  node: LayoutNode;
  children: ReactNode;
}

/** A section's handle, title, hide and move controls while customizing; just its children otherwise. */
export function SectionChrome({ children }: ChromeProps): ReactNode {
  return children;
}

export function TabChrome({ children }: ChromeProps): ReactNode {
  return children;
}

export function ColumnHeaderChrome({ children }: ChromeProps): ReactNode {
  return children;
}

/** "+ Add section" between sections at `index` under `parent` while customizing; nothing otherwise. */
export function AddSectionSlot(_props: { parent: string; index: number }): ReactNode {
  return null;
}
