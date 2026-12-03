import type { CopperCanvasApi } from "../pages/canvas/canvasHost";
import { fromJson } from "../pages/canvas/json";
import { DEMO_IDS, demoCanvasOps } from "./seed";
import { isDemoMode } from "./mode";

type SeedableCanvas = CopperCanvasApi & { apply?: (request: unknown) => unknown };

/** Seed an empty per-tab canvas with synthetic P3 review notes; never touch an existing board. */
export function seedDemoCanvas(api: CopperCanvasApi | null): void {
  if (!isDemoMode() || !api) return;
  const board = api as SeedableCanvas;
  if (typeof board.read !== "function" || typeof board.apply !== "function") return;

  let state: unknown;
  try {
    state = fromJson(board.read({}));
  } catch {
    return;
  }
  if (!state || typeof state !== "object" || !Array.isArray((state as { shapes?: unknown }).shapes) || (state as { shapes: unknown[] }).shapes.length) return;

  try {
    board.apply({ ops: demoCanvasOps, as: { id: DEMO_IDS.reviewer, name: "Demo Reviewer" } });
  } catch {
    // A local canvas that cannot accept the sample still opens; don't replace it with an error screen.
  }
}
