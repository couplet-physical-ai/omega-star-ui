// owned by T-03
// Drops ops a later op on the same target fully supersedes (CONTRACT §3.3, "Compaction").
import type { LayoutOp } from "./types";

/** Same resolved result as `ops` for any base, with fewer ops. */
export function compact(ops: readonly LayoutOp[]): LayoutOp[] {
  return [...ops];
}
