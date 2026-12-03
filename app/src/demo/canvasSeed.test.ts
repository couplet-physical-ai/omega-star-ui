import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CopperCanvasApi } from "../pages/canvas/canvasHost";
import { DEMO_IDS } from "./seed";
import { seedDemoCanvas } from "./canvasSeed";
import { persistDemoMode } from "./mode";

function canvas(shapes: unknown[] = []) {
  return {
    read: vi.fn(() => JSON.stringify({ shapes })),
    apply: vi.fn(() => JSON.stringify({ applied: 4, errors: [] })),
  } as unknown as CopperCanvasApi & { apply(request: unknown): unknown };
}

describe("demo canvas seeding", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("seeds an empty local board only in demo mode", () => {
    const api = canvas();
    seedDemoCanvas(api);
    expect(api.apply).not.toHaveBeenCalled();

    persistDemoMode(true);
    seedDemoCanvas(api);
    expect(api.apply).toHaveBeenCalledOnce();
    expect(api.apply).toHaveBeenCalledWith(expect.objectContaining({ as: { id: DEMO_IDS.reviewer, name: "Demo Reviewer" } }));
  });

  it("leaves existing canvas contents untouched", () => {
    persistDemoMode(true);
    const api = canvas([{ id: "a-user-shape" }]);
    seedDemoCanvas(api);
    expect(api.apply).not.toHaveBeenCalled();
  });
});
