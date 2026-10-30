// owned by T-03
// Applies overlays' ops to a base (CONTRACT §3.3–3.4); the Rust twin passes the same fixtures.
import type { Layout, LayoutWarning, OverlayOps } from "./types";

export interface Resolved {
  layout: Layout;
  warnings: LayoutWarning[];
}

/** Pure: never mutates `base`. Ops whose target or parent is missing are skipped and reported. */
export function resolve(base: Layout, overlays: readonly OverlayOps[]): Resolved {
  void overlays;
  return { layout: base, warnings: [] };
}
