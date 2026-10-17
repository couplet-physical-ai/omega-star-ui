import type { Op, OpArgs, Session } from "../omega";

/** ⌘T opens, ⌘K jumps, and "Split view…" asks which tab goes beside the one in front. */
export type PaletteMode = "open" | "switch" | "split";

/** What the shell's pieces can ask App to do. (Spaces come from the catalog: there is no newSpace.) */
export interface Actions {
  call<O extends Op>(op: O, args: OpArgs[O]): Promise<Session | null>;
  palette(mode: PaletteMode): void;
  /** A fresh, empty, named canvas document in a new tab under the line ("New canvas"; Copper's New Easel). */
  newEasel(): void;
  /** A website in a web tab (a real browser view) in the active space. */
  openWeb(url: string): void;
  settings(): void;
}
