// The next animation frame, or a short timer when none comes. A window that isn't drawing
// (minimized, covered by other windows, the screen locked) gets no frames at all, and an agent
// drives Omega Star exactly then: without the timer every page op that waits for a frame would
// hang until the window shows again.

type FrameWin = {
  requestAnimationFrame?: (cb: FrameRequestCallback) => number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: never): void;
};

export const FRAME_FALLBACK_MS = 100;

/** Run `fn` (once) on the next frame or after `ms`, whichever comes first. */
export function nextFrame(win: FrameWin = window as FrameWin, fn?: () => void, ms = FRAME_FALLBACK_MS): Promise<void> {
  return new Promise<void>((resolve) => {
    let ran = false;
    const done = () => {
      if (ran) return;
      ran = true;
      win.clearTimeout(timer as never);
      try {
        fn?.();
      } finally {
        resolve();
      }
    };
    const raf = typeof win.requestAnimationFrame === "function" ? win.requestAnimationFrame.bind(win) : null;
    const timer = win.setTimeout(done, raf ? ms : 16);
    raf?.(() => done());
  });
}
