import type { Op, OpArgs, Session } from "../omega";

/** ⌘K (and ⌘T) search; "Split view…" asks which page goes beside the one in front. ("open" and "switch" are the same search.) */
export type PaletteMode = "open" | "switch" | "split";

/** What the shell's pieces can ask App to do. (Spaces and their pages come from the catalog.) */
export interface Actions {
  call<O extends Op>(op: O, args: OpArgs[O]): Promise<Session | null>;
  palette(mode: PaletteMode): void;
  settings(): void;
}
