// Leaving Omega Star: another Exowatt app (the "Other Exowatt apps ↗" rows in ⌘K and on a
// space's Dashboard) opens where people expect a link to go, not as a tab in here.
//
// Desktop: the default browser (the open_external command, src-tauri/src/commands.rs).
// Web: a new browser tab, with no handle back to this page.

const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Open an http(s) address outside Omega Star. Anything else (javascript:, file:) is ignored. */
export function openOutside(url: string): void {
  if (!/^https?:\/\//i.test(url.trim())) return;
  const browserTab = () => void window.open(url, "_blank", "noopener,noreferrer");
  if (!isDesktop) return browserTab();
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("open_external", { args: { url } }))
    .catch((e) => {
      console.warn("open_external failed, using window.open", e);
      browserTab();
    });
}
