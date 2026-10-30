// owned by T-10
// Test helpers for plugin authors (`@exowatt/omegastar-sdk/testing`): a fake host and a render helper.
import type { ReactElement } from "react";
import type { HostV1 } from "./host";
import type { Actor } from "./types";

export interface FakeHostOptions {
  actor?: Actor | null;
  /** Config APIs by slug: collections (`name → rows`) and endpoint answers (`name → output or fn(args)`). */
  apis?: Record<string, Record<string, unknown[] | unknown | ((args: Record<string, unknown>) => unknown)>>;
  /** Core mirror tables by kind (`useTable`/`useRow`). */
  tables?: Record<string, Record<string, unknown>[]>;
  settings?: Record<string, unknown>;
}

export interface RenderedWithHost {
  container: HTMLElement;
  host: HostV1;
  rerender(ui: ReactElement): void;
  unmount(): void;
}

export function createFakeHost(opts: FakeHostOptions = {}): HostV1 {
  void opts;
  throw new Error("createFakeHost: not implemented yet (T-10)");
}

export function renderWithHost(ui: ReactElement, host: HostV1 = createFakeHost()): RenderedWithHost {
  void ui;
  void host;
  throw new Error("renderWithHost: not implemented yet (T-10)");
}
