// ⌘⇧C (Ctrl+Shift+C off the Mac): copy the link to exactly what the focused pane shows, with a quiet
// toast. Pages call copyViewLink(tab) for their own Copy link buttons. ⌘C itself is never touched.

import type { Session, Tab } from "../../omega/types";
import { linkFor, linkServer, type LinkTab } from "./linkFor";
import { showLinkToast } from "./toast";

/** The tab the person is looking at: the active one, which in a split is the focused pane. */
export function focusedTab(s: Session | null | undefined): Tab | null {
  const sp = s?.spaces.find((x) => x.id === s.activeSpace);
  return (sp?.activeTab && s?.tabsById[sp.activeTab]) || null;
}

/** ⌘⇧C on a Mac, Ctrl+Shift+C elsewhere; never with ⌥, never mid-composition. */
export function isCopyLinkKey(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing">, mac: boolean): boolean {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const c = e.key?.toLowerCase() === "c" || e.code === "KeyC";
  return mod && e.shiftKey && !e.altKey && !e.isComposing && c;
}

/** The space a tab is in (its id), else the session's active space: where a page passes only its page. */
export function spaceOf(s: Session | null | undefined, tabId?: string | null): string | null {
  if (!s) return null;
  const sp = tabId ? s.spaces.find((x) => x.pinned.includes(tabId) || x.tabs.includes(tabId)) : null;
  return sp?.id ?? s.activeSpace ?? null;
}

let source: () => Session | null = () => null;
let settingsUrl: string | null = null;
let lastCopy = 0;

/** App: where copyViewLink finds the focused tab. */
export const setShareSession = (fn: () => Session | null) => void (source = fn);
/** App: Settings › Omegastar's URL, the base of every link (production by default). */
export const setShareServer = (url: string | null | undefined) => void (settingsUrl = url ?? null);
/** The base shared links start with now. */
export const shareServer = () => linkServer(settingsUrl);

async function desktopCopy(text: string): Promise<boolean> {
  if (!(typeof window !== "undefined" && "__TAURI_INTERNALS__" in window)) return false;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("share_copy_text", { text }).then(() => true, () => false);
}

function legacyCopy(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  const was = document.activeElement as HTMLElement | null;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  was?.focus?.({ preventScroll: true });
  return ok;
}

/** The clipboard, whichever way works here (the native menu's copy has no user gesture: Rust copies). */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return (await desktopCopy(text)) || legacyCopy(text);
  }
}

/** writeClipboard for a Copy button: false, with a quiet "Couldn't copy" toast, when nothing worked. */
export async function copyText(text: string): Promise<boolean> {
  const ok = await writeClipboard(text);
  if (!ok) showLinkToast("Couldn't copy", "This browser blocked the clipboard. Select the text and copy it with the keyboard.");
  return ok;
}

/** The clipboard's text, or null when it can't be read here (no permission, no API). */
export async function readClipboard(): Promise<string | null> {
  try {
    return (await navigator.clipboard?.readText?.()) ?? null;
  } catch {
    return null;
  }
}

/** Copy the link to `tab` (default: the focused pane) and say so. Resolves to the link, or null.
 * The link names the tab's space (its `space`, else the space holding its `id`, else the active one). */
export async function copyViewLink(tab?: (LinkTab & { id?: string }) | null): Promise<string | null> {
  const s = source();
  const t = tab ?? focusedTab(s);
  if (!t) return null;
  const space = tab?.space ?? spaceOf(s, "id" in t ? t.id : null);
  const link = linkFor({ page: t.page, space }, shareServer());
  if (!link) {
    // A record kind the app has no page for isn't "on this computer": say what's true (R4b F6).
    const record = t.page.kind === "os.entity";
    showLinkToast("This view has no link", record ? "Copy the link from its card in the browser instead." : "It lives on this computer only.");
    return null;
  }
  // The native menu and the key can both fire for one press: copy once.
  const now = Date.now();
  if (now >= lastCopy && now - lastCopy < 400) return link;
  lastCopy = now;
  const ok = await writeClipboard(link);
  const left = ok ? leftBehind(t.page, link) : null;
  showLinkToast(ok ? (left ? `Link copied, without ${left}` : "Link copied") : "Couldn't copy the link", link);
  return ok ? link : null;
}

const FILE_KEYS = new Set(["path", "file", "files", "dir", "doc", "cwd"]);

/** What the copied link leaves out (R4b F16): "the file" kept on this computer, "some details" too long to share. */
export function leftBehind(page: LinkTab["page"], link: string): string | null {
  const q = new URL(link, "https://x").searchParams;
  const dropped = Object.entries(page.params ?? {}).filter(([k, v]) => v && !["type", "id", "canvas", "space"].includes(k) && !q.has(k));
  if (!dropped.length || page.kind === "web" || page.kind === "app" || page.kind === "canvas") return null;
  return dropped.some(([k]) => FILE_KEYS.has(k)) ? "the file (it's on this computer)" : "some details (too long for a link)";
}
