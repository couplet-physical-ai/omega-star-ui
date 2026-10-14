import type { Op, OpArgs, Session } from "../omega";

export type PaletteMode = "open" | "switch";

/** What the shell's pieces can ask App to do. */
export interface Actions {
  call<O extends Op>(op: O, args: OpArgs[O]): Promise<Session | null>;
  palette(mode: PaletteMode): void;
  newSpace(): void;
  settings(): void;
}
