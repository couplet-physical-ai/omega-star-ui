// Minimise / maximise / close for Windows and Linux, where the window has no native title bar
// (tauri.windows.conf.json / tauri.linux.conf.json set "decorations": false). macOS keeps its
// traffic lights over our column (titleBarStyle Overlay), so this renders nothing there.
import { memo, useEffect, useState } from "react";
import { omega } from "../omega";
import { isMobileApp } from "../omega/platform";
import { isMac } from "./session";

type Win = Awaited<ReturnType<typeof load>>;
const load = async () => (await import("@tauri-apps/api/window")).getCurrentWindow();
let win: Promise<Win> | null = null;
const getWin = () => (win ??= load());

/** True where the shell draws its own window buttons. */
export const hasOwnWindowControls = () => omega.isDesktop && !isMobileApp && !isMac;

// Dragging and double-click-to-maximise come from Tauri itself: any element marked
// data-tauri-drag-region ("deep" = its whole subtree, minus buttons and other controls).

export const WindowControls = memo(function WindowControls() {
  const [max, setMax] = useState(false);
  useEffect(() => {
    let off: (() => void) | null = null;
    let dead = false;
    getWin().then(async (w) => {
      const sync = () => w.isMaximized().then((m) => !dead && setMax(m), () => {});
      sync();
      const un = await w.onResized(sync);
      if (dead) un();
      else off = un;
    });
    return () => {
      dead = true;
      off?.();
    };
  }, []);
  return (
    <div className="win-controls" role="group" aria-label="Window">
      <button className="win-btn" aria-label="Minimise" title="Minimise" onClick={() => getWin().then((w) => w.minimize())}>
        <svg viewBox="0 0 10 10" aria-hidden><path d="M1 5.5h8" /></svg>
      </button>
      <button className="win-btn" aria-label={max ? "Restore" : "Maximise"} title={max ? "Restore" : "Maximise"} onClick={() => getWin().then((w) => w.toggleMaximize())}>
        {max ? (
          <svg viewBox="0 0 10 10" aria-hidden><path d="M2.5 3.5h4v4h-4z M3.5 3.5V2.5h4v4h-1" /></svg>
        ) : (
          <svg viewBox="0 0 10 10" aria-hidden><path d="M1.5 1.5h7v7h-7z" /></svg>
        )}
      </button>
      <button className="win-btn close" aria-label="Close" title="Close" onClick={() => getWin().then((w) => w.close())}>
        <svg viewBox="0 0 10 10" aria-hidden><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" /></svg>
      </button>
    </div>
  );
});
