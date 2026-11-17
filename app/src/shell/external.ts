// Leaving Omega Star: another Exowatt app (the "Other Exowatt apps ↗" rows in ⌘K and on a
// space's Dashboard) opens where people expect a link to go, not as a tab in here.
//
// Desktop: the default browser (the open_external command, src-tauri/src/commands.rs).
// Web: a new browser tab, with no handle back to this page.

import { showLinkToast } from "./share/toast";

const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Open an http(s) address outside Omega Star. Anything else (javascript:, file:) is ignored. */
export function openOutside(url: string): void {
  if (!/^https?:\/\//i.test(url.trim())) return;
  if (!isDesktop) return void openInBrowserTab(url);
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("open_external", { args: { url } }))
    .catch((e) => {
      console.warn("open_external failed, using a browser tab", e);
      openInBrowserTab(url);
    });
}

type Activation = { userActivation?: { isActive: boolean } };

/** In a click or key press: true or false where the browser says (all current ones), else null. */
const inGesture = (): boolean | null => (globalThis.navigator as (Navigator & Activation) | undefined)?.userActivation?.isActive ?? null;

/**
 * A new browser tab for `url`; false when the browser blocked it. In a gesture: a real `<a target=_blank
 * rel=noopener>` click, which popup blockers let through (`window.open` with noopener returns null even
 * when it worked). Outside one: an opener-less `window.open`, and a toast naming the site if blocked.
 */
export function openInBrowserTab(url: string): boolean {
  const gesture = inGesture();
  if (gesture === null) {
    window.open(url, "_blank", "noopener,noreferrer");
    return true;
  }
  if (gesture) {
    clickLink(url);
    return true;
  }
  const tab = window.open("about:blank", "_blank");
  if (!tab) {
    showLinkToast("The browser blocked a new tab", `Allow pop-ups for this site to open ${hostOf(url)}.`);
    return false;
  }
  tab.opener = null;
  tab.location.href = url;
  return true;
}

function clickLink(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
};
