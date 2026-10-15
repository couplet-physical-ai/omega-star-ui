import { describe, expect, it, vi } from "vitest";
import { nextFrame } from "./frame";

const win = (raf?: (cb: FrameRequestCallback) => number) => ({ requestAnimationFrame: raf, setTimeout, clearTimeout });

describe("nextFrame", () => {
  it("runs on the frame when one comes, once", async () => {
    let cb: FrameRequestCallback | null = null;
    const fn = vi.fn();
    const p = nextFrame(win((f) => ((cb = f), 1)), fn, 5_000);
    cb!(0);
    await p;
    cb!(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("falls back to a timer when the window draws no frames (covered, minimized, screen locked)", async () => {
    const fn = vi.fn();
    const t0 = Date.now();
    await nextFrame(win(() => 1), fn, 30);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("uses a short timer when there is no requestAnimationFrame", async () => {
    const fn = vi.fn();
    await nextFrame(win(undefined), fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
