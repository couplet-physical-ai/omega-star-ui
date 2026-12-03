// Narrow windows (phones, an iPad in portrait, a desktop window dragged thin): below NARROW_PX the
// sidebar becomes a drawer over the page behind a slim top bar, so the page gets the full width.
// Tauri mobile always uses this shell, including landscape or externally resized app windows.

import { useSyncExternalStore } from "react";
import { isMobileApp } from "../omega/platform";

/** Below this width (CSS px) the sidebar is a drawer. 1024 px landscape iPads keep the column. */
export const NARROW_PX = 900;
const QUERY = `(max-width: ${NARROW_PX - 0.02}px)`;

const mq = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(QUERY) : null);

function subscribe(fn: () => void) {
  const m = mq();
  if (!m) return () => {};
  m.addEventListener?.("change", fn);
  return () => m.removeEventListener?.("change", fn);
}

const snapshot = () => isMobileApp || (mq()?.matches ?? false);

/** Whether the window is narrow right now (for event handlers outside React state). */
export const isNarrowNow = snapshot;

/** Whether the window is narrow (the sidebar is a drawer). */
export function useNarrow(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
