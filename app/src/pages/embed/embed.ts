// What an embed tab shows, and the bits of it that can be decided without a DOM.

import type { Catalog, CatalogApp } from "../../omega/types";
import { caps } from "../../omega/platform";
import { openInBrowserTab } from "../../shell/external";

export interface EmbedTarget {
  title: string;
  /** What to load: params.url, else the app's or the page's default. */
  url: string;
  /** The catalog's URL for this tab (to offer "back to default"), or "" if none. */
  defaultUrl: string;
  app?: CatalogApp;
  icon: string;
}

export function resolveTarget(kind: string, params: Record<string, string> | undefined, catalog: Catalog): EmbedTarget {
  const p = params ?? {};
  const page = catalog.pages.find((x) => x.kind === kind);
  if (kind === "app") {
    const app = p.app ? catalog.apps.find((a) => a.id === p.app) : undefined;
    const defaultUrl = app?.url ?? "";
    return {
      title: p.title || app?.title || hostOf(p.url ?? "") || page?.title || "Internal app",
      url: p.url || defaultUrl,
      defaultUrl,
      app,
      icon: app?.icon ?? page?.icon ?? "app-window",
    };
  }
  const defaultUrl = page?.params?.url ?? "";
  return {
    title: p.title || page?.title || kind,
    url: p.url || defaultUrl,
    defaultUrl,
    icon: page?.icon ?? "app-window",
  };
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

const LOCAL_HOST = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$/i;

/** True for a URL served from this machine (EMU's own server, a dev server). */
export function isLocalUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && LOCAL_HOST.test(u.hostname);
  } catch {
    return false;
  }
}

/** What someone typed in the URL field, as a URL to load (or null if it isn't one). */
export function normalizeUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  let candidate = s;
  if (!/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) {
    const host = s.split(/[/?#]/)[0].replace(/:\d+$/, "");
    candidate = (LOCAL_HOST.test(host) ? "http://" : "https://") + s;
  }
  try {
    const u = new URL(candidate);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname) return null;
    return u.href;
  } catch {
    return null;
  }
}

export type FrameState = "cross-origin" | "blank" | "content";

/**
 * After the iframe's load event: a cross-origin page can't be looked into (that's the normal
 * case for a page that loaded). A frame we *can* read that is still about:blank or empty is
 * what most engines leave behind when X-Frame-Options / frame-ancestors refused it.
 */
export function inspectFrame(frame: HTMLIFrameElement): FrameState {
  try {
    const href = frame.contentWindow?.location.href ?? "";
    const doc = frame.contentDocument;
    if (!href || href === "about:blank" || !doc?.body) return "blank";
    if (doc.body.childElementCount === 0 && !doc.body.textContent?.trim()) return "blank";
    return "content";
  } catch {
    return "cross-origin";
  }
}

/** Is anything listening at `url`? An opaque no-cors answer counts; a refused connection doesn't. */
export async function probe(url: string, timeoutMs = 2500, fetcher: typeof fetch = fetch): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    await fetcher(url, { mode: "no-cors", cache: "no-store", signal: ctl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

/**
 * A browser page asking 127.0.0.1 (Chrome's Local Network Access): "granted", "denied", "prompt" (it will ask
 * the person) or "unknown" (no such permission here: Safari, Firefox, an older Chrome, the desktop app).
 */
export type LocalAccess = "granted" | "denied" | "prompt" | "unknown";
const LOCAL_ACCESS_NAMES = ["loopback-network", "local-network-access", "local-network"];

export async function localAccess(perms: Pick<Permissions, "query"> | undefined = globalThis.navigator?.permissions): Promise<LocalAccess> {
  for (const name of perms ? LOCAL_ACCESS_NAMES : []) {
    try {
      const { state } = await perms!.query({ name } as unknown as PermissionDescriptor);
      if (state === "granted" || state === "denied" || state === "prompt") return state;
    } catch {
      // not a permission this browser knows: try the next name
    }
  }
  return "unknown";
}

/** How long a probe waits: long enough to answer the browser's "allow access to apps on this device?". */
export const probeWait = (access: LocalAccess) => (access === "prompt" ? 60_000 : 2500);

/**
 * Is a local server up, as this page can see it? In a browser, Local Network Access may already be refused
 * ("blocked") or about to be asked (`onAsk`, and a longer wait for the answer); the desktop app just probes.
 */
export async function lookLocal(url: string, browser: boolean, onAsk?: () => void, check = { access: localAccess, probe }): Promise<"up" | "down" | "blocked"> {
  const access = browser ? await check.access() : "unknown";
  if (access === "denied") return "blocked";
  if (access === "prompt") onAsk?.();
  return (await check.probe(url, probeWait(access))) ? "up" : "down";
}

/** For a framed page on 127.0.0.1 in a browser: the frame may reach this device (Local Network Access). */
export const LOCAL_FRAME_ALLOW = "local-network-access; local-network; loopback-network";

/**
 * Sites known to refuse being framed by Omega Star: every *.apps.exowatt.com app sends
 * X-Frame-Options SAMEORIGIN and a frame-ancestors list without us. A browser shows them blank.
 */
export function refusesFraming(url: string): boolean {
  try {
    return /(^|\.)apps\.exowatt\.com$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

const ERROR_WORDS: [RegExp, number][] = [
  [/not[\s_-]?found/i, 404],
  [/forbidden|access denied/i, 403],
  [/unauthori[sz]ed/i, 401],
  [/bad gateway/i, 502],
  [/service unavailable/i, 503],
  [/gateway time-?out/i, 504],
  [/internal server error/i, 500],
];

/**
 * Is a loaded page a bare error document (a JSON `{"error":"not_found"}`, nginx's "404 Not Found",
 * "502 Bad Gateway")? Its status code (0 when unknown), else null for a real page. Only short
 * documents count: an app that mentions "not found" somewhere is still an app.
 */
export function errorDocument(text: string | null | undefined, title?: string | null): number | null {
  const t = (text ?? "").trim();
  const head = `${(title ?? "").trim()} ${t.slice(0, 300)}`;
  if (t.length > 600) return null;
  if (/^[{[]/.test(t)) {
    try {
      const j = JSON.parse(t) as Record<string, unknown>;
      const err = j && typeof j === "object" && !Array.isArray(j) ? (j.error ?? j.message ?? j.detail) : null;
      if (err === undefined || err === null || Object.keys(j).length > 4) return null;
      const status = typeof j.status === "number" ? j.status : typeof j.code === "number" ? j.code : 0;
      if (status >= 400) return status;
      for (const [re, code] of ERROR_WORDS) if (re.test(String(err))) return code;
      return 0;
    } catch {
      return null;
    }
  }
  const lead = (title ?? "").trim().match(/^([45]\d\d)\b/) ?? t.match(/^([45]\d\d)\b/);
  for (const [re, code] of ERROR_WORDS) if (re.test(head)) return lead ? Number(lead[1]) : code;
  return lead ? Number(lead[1]) : null;
}

/**
 * EMU's fleet service (cloud-emu-server, `https://cloud-ems…/emu`): the API the EMU desktop app's
 * globe reads. It has no page of its own (its root answers `{"error":"not_found"}`).
 */
export const isEmuFleetService = (url: string) => /^https?:\/\/cloud-ems\.[^/]+\/emu\/?$/i.test(url.trim());

/** Cloud EMS's fleet overview: the fleet in a browser. */
export const FLEET_OVERVIEW_URL = "https://cloud-ems.dev.example.internal/fleet";

/** Opens a URL in a window of its own: a desktop webview, or a browser tab. */
export async function openInWindow(url: string, title: string, desktop: boolean): Promise<void> {
  if (desktop && caps.childWebviews) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("webview_open", { args: { url, title } });
      return;
    } catch (e) {
      console.warn("webview_open failed, using a browser tab", e);
    }
  }
  openInBrowserTab(url);
}
