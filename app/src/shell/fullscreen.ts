// View › Enter Full Screen in a browser (the desktop app has it in its macOS menu): the Fullscreen API on the
// whole page, from ⌘K or ⌃⌘F on a Mac as in the menu. Off the Mac the browser's own F11 does the same.

import { registerCommand } from "./extensions";
import { inBrowser } from "./browserKeys";
import { isMac } from "./session";
import { keys } from "../ui/human";

type FullDoc = Pick<Document, "fullscreenElement" | "exitFullscreen" | "fullscreenEnabled"> & { documentElement: Pick<HTMLElement, "requestFullscreen"> };

/** The page fills the screen (the Fullscreen API's, not the browser's F11). */
export const isFullScreen = (doc: Pick<Document, "fullscreenElement"> = document) => !!doc.fullscreenElement;

/** Enters or leaves full screen; rejects where the browser refuses (no user gesture, an iframe without leave). */
export function toggleFullScreen(doc: FullDoc = document): Promise<void> {
  if (doc.fullscreenElement) return doc.exitFullscreen();
  if (!doc.fullscreenEnabled || !doc.documentElement.requestFullscreen) return Promise.reject(new Error("This browser can't show Omega Star full screen."));
  return doc.documentElement.requestFullscreen();
}

/** ⌃⌘F, the Mac's own Enter Full Screen. */
export const isFullScreenKey = (e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "code">, mac = isMac) =>
  mac && e.ctrlKey && e.metaKey && !e.altKey && !e.shiftKey && e.code === "KeyF";

/** The palette and Settings › Keyboard row; its title follows the state. */
export function registerFullScreen(doc: FullDoc = document, mac = isMac) {
  const on = isFullScreen(doc);
  registerCommand({
    id: "view.fullscreen",
    title: on ? "Exit full screen" : "Enter full screen",
    icon: "monitor",
    keys: mac ? keys("ctrl+mod+f", true) : "F11",
    match: (e) => isFullScreenKey(e, mac),
    run: () => void toggleFullScreen(doc).catch((e) => console.warn("full screen:", e)),
  });
}

if (inBrowser && typeof document !== "undefined" && document.fullscreenEnabled) {
  registerFullScreen();
  document.addEventListener("fullscreenchange", () => registerFullScreen());
}
