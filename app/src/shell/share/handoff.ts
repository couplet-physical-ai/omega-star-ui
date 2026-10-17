// Slack-style handoff: a browser opening an Omega Star link tries the desktop app first (omegastar://…)
// behind a calm "Opening in Omega Star…" screen. Only a browser that has SEEN the app answer (the app
// echoes the link's one-time `handoff` nonce to /me/desktop-apps) launches by itself; where the server
// only knows this person has the app on this OS, the screen offers it. Never on the desktop, a phone or
// iPad, a reload, for a bot, or twice for the same link in a minute. decideHandoff is pure (tests).

import pagesJson from "../../../../catalog/pages.json";
import spacesJson from "../../../../catalog/spaces.json";
import type { DeepLink } from "../deepLink";

/** Where Omega Star links open in this browser: the desktop app, here, or unset (the app when you have it). */
export type LinkPref = "app" | "browser" | null;
/** web: open here; app: launch by itself; offer: ask the person first; check: ask the server first. */
export type Decision = "web" | "app" | "offer" | "check";
export type Platform = "macos" | "windows" | "linux";

export interface HandoffInput {
  /** This is the desktop app itself. */
  desktop: boolean;
  handheld: boolean;
  bot: boolean;
  /** The tab is on screen (a tab opened in the background never hands off). */
  visible: boolean;
  /** PerformanceNavigationTiming.type: only a fresh "navigate" hands off (never "reload" or "back_forward"). */
  navigation: string;
  /** The same link was handed off moments ago in this tab. */
  looped: boolean;
  pref: LinkPref;
  /** This person has the desktop app on this computer's platform; null = not known yet. */
  hasApp: boolean | null;
  /** The desktop app answered a link handed off from this very browser, lately. */
  answered: boolean;
}

export const HANDOFF_WAIT_MS = 2500;
/** How long the screen waits for the app's answer (a cold start signs in first). */
export const ANSWER_WAIT_MS = 8000;
export const ANSWER_POLL_MS = 800;
/** The has-app answer is reused this long; the check itself waits at most CHECK_MS. */
export const HAS_APP_FRESH_MS = 6 * 3600_000;
export const CHECK_MS = 1500;
/** A desktop app not seen for this long no longer counts. */
export const APP_SEEN_WITHIN_MS = 45 * 86_400_000;
const LOOP_MS = 60_000;

export const PREF_KEY = "omega-star.links.open-in.v1";
export const HAS_APP_KEY = "omega-star.links.has-app.v1";
export const GUARD_KEY = "omega-star.links.handed-off.v1";
/** {at, platform}: the app answered a handoff from this browser (also read by web/canvas_link.js). */
export const ANSWERED_KEY = "omega-star.links.app-answered.v1";
/** QA on a dev build: "1" or "0" stands in for the server's answer (ignored in production builds). */
export const DEBUG_KEY = "omega-star.links.debug-has-app";

/** Hand off, open here, or ask the server first. */
export function decideHandoff(i: HandoffInput): Decision {
  if (staysHere(i)) return "web";
  if (i.pref === "app" || i.answered) return "app";
  if (i.hasApp === null) return "check";
  return i.hasApp ? "offer" : "web";
}

// Never hand off: from the app itself, a phone, a bot, a background tab, a reload, a loop, or "This browser".
const staysHere = (i: HandoffInput): boolean =>
  i.desktop || i.handheld || i.bot || !i.visible || i.navigation !== "navigate" || i.looped || i.pref === "browser";

/** Phones and tablets, including an iPad that reports itself as a Mac. */
export function isHandheld(ua: string, touchPoints = 0): boolean {
  return /iPhone|iPad|iPod|Android|Mobile|Silk|Kindle/i.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
}

export function isBot(ua: string): boolean {
  return !ua || /bot|crawl|spider|slurp|preview|headless|jsdom|facebookexternalhit|embedly|curl|wget/i.test(ua);
}

export function browserPlatform(ua: string): Platform | null {
  if (/Windows/i.test(ua)) return "windows";
  if (/Macintosh|Mac OS X/i.test(ua)) return "macos";
  if (/Linux|X11|CrOS/i.test(ua)) return "linux";
  return null;
}

export interface SeenApp {
  platform: string;
  last_seen_at: string;
  /** The nonce of the last handed-off link the app opened. */
  last_handoff?: string;
}

/** Has this person run the desktop app on `platform` lately (any platform when the browser's is unknown)? */
export function hasDesktopApp(apps: SeenApp[] | null | undefined, platform: Platform | null, now = Date.now()): boolean {
  return (apps ?? []).some((a) => (!platform || a.platform === platform) && now - Date.parse(a.last_seen_at) < APP_SEEN_WITHIN_MS);
}

// ---------- local state ----------

const store = (kind: "local" | "session"): Storage | null => {
  try {
    return kind === "local" ? localStorage : sessionStorage;
  } catch {
    return null;
  }
};
const readJson = <T>(s: Storage | null, key: string): T | null => {
  try {
    return JSON.parse(s?.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
};

export function getLinkPref(): LinkPref {
  const v = store("local")?.getItem(PREF_KEY);
  return v === "app" || v === "browser" ? v : null;
}

const prefListeners = new Set<() => void>();
export function setLinkPref(p: LinkPref) {
  try {
    if (p) store("local")?.setItem(PREF_KEY, p);
    else store("local")?.removeItem(PREF_KEY);
  } catch {
    /* storage off: this page load only */
  }
  prefListeners.forEach((l) => l());
}
export const onLinkPref = (fn: () => void) => (prefListeners.add(fn), () => void prefListeners.delete(fn));

function cachedHasApp(now: number): boolean | null {
  const debug = import.meta.env.DEV ? store("local")?.getItem(DEBUG_KEY) : null;
  if (debug === "1" || debug === "0") return debug === "1";
  const c = readJson<{ at: number; value: boolean }>(store("local"), HAS_APP_KEY);
  return c && now - c.at < HAS_APP_FRESH_MS && typeof c.value === "boolean" ? c.value : null;
}

function rememberHasApp(value: boolean) {
  try {
    store("local")?.setItem(HAS_APP_KEY, JSON.stringify({ at: Date.now(), value }));
  } catch {
    /* not remembered */
  }
}

/** Has the app answered a handoff from this browser lately (on this OS)? */
export function hasAnswered(now = Date.now(), platform = browserPlatform(typeof navigator === "undefined" ? "" : navigator.userAgent)): boolean {
  const a = readJson<{ at: number; platform: string | null }>(store("local"), ANSWERED_KEY);
  return !!a && typeof a.at === "number" && now - a.at < APP_SEEN_WITHIN_MS && a.platform === platform;
}

export function setAnswered(yes: boolean, platform = browserPlatform(navigator.userAgent)) {
  try {
    if (yes) store("local")?.setItem(ANSWERED_KEY, JSON.stringify({ at: Date.now(), platform }));
    else store("local")?.removeItem(ANSWERED_KEY);
  } catch {
    /* this page load only */
  }
}

/** A one-time id for one handoff; the app sends it back so this browser knows it answered. */
export function newNonce(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return "h" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The omegastar:// address carrying the nonce (the app strips it before opening). */
export const withNonce = (app: string, nonce: string) => `${app}${app.includes("?") ? "&" : "?"}handoff=${nonce}`;

/** Polls GET /me/desktop-apps until an app echoes `nonce`, at most `ms`. */
export async function waitForAnswer(nonce: string, ms = ANSWER_WAIT_MS, every = ANSWER_POLL_MS): Promise<boolean> {
  const { data } = await import("../../omega/data/client");
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, every));
    const r = await data.query<{ apps?: SeenApp[] }>("/me/desktop-apps", undefined, { networkOnly: true }).catch(() => null);
    if (r?.apps?.some((a) => a.last_handoff === nonce)) return true;
  }
  return false;
}

/** Ask the server (GET /me/desktop-apps), at most CHECK_MS; an answer is remembered for HAS_APP_FRESH_MS. */
export async function checkHasApp(platform: Platform | null): Promise<boolean> {
  const { data } = await import("../../omega/data/client");
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), CHECK_MS);
  const opts = { networkOnly: true, signal: stop.signal };
  const ask = data.query<{ apps?: SeenApp[] }>("/me/desktop-apps", undefined, opts).then((r) => hasDesktopApp(r?.apps, platform));
  const gaveUp = new Promise<null>((done) => stop.signal.addEventListener("abort", () => done(null)));
  const value = await Promise.race([ask.catch(() => null), gaveUp]).finally(() => clearTimeout(late));
  if (value === null) return false; // no answer in time: open here, ask again next link
  rememberHasApp(value);
  return value;
}

function looped(app: string, now: number): boolean {
  const g = readJson<{ link: string; at: number }>(store("session"), GUARD_KEY);
  return !!g && g.link === app && now - g.at < LOOP_MS;
}

function navigation(): string {
  const nav = performance.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming | undefined;
  return nav?.type ?? "navigate";
}

/** What this page load knows now. */
export function currentInput(app: string, now = Date.now()): HandoffInput {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return {
    desktop: typeof window !== "undefined" && "__TAURI_INTERNALS__" in window,
    handheld: isHandheld(ua, typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints),
    bot: isBot(ua),
    visible: typeof document === "undefined" || document.visibilityState !== "hidden",
    navigation: typeof performance === "undefined" ? "navigate" : navigation(),
    looped: looped(app, now),
    pref: getLinkPref(),
    hasApp: cachedHasApp(now),
    answered: hasAnswered(now),
  };
}

// ---------- the boot flow ----------

let pending = false;
const settled = new Set<() => void>();
/** A handoff is on screen: the address bar keeps the link until it settles. */
export const isHandoffPending = () => pending;
export const onHandoffSettled = (fn: () => void) => (settled.add(fn), () => void settled.delete(fn));

function settle() {
  pending = false;
  settled.forEach((f) => f());
}

const PAGE_TITLES = new Map((pagesJson.pages as { kind: string; title: string }[]).map((p) => [p.kind, p.title]));
const SPACE_NAMES = new Map((spacesJson.spaces as { id: string; name: string }[]).map((x) => [x.id, x.name]));

/** The screen's first words for the link; a record's own name follows from the server. */
export function linkLabel(l: DeepLink): string {
  if (l.kind === "page" && l.page.kind === "space.home" && l.space) return SPACE_NAMES.get(l.space) ?? "Overview";
  if (l.kind === "page") return PAGE_TITLES.get(l.page.kind) ?? "Omega Star";
  if (l.kind === "entity") return l.type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  return "Canvas";
}

export interface Handoff {
  link: DeepLink;
  /** The omegastar:// address. */
  app: string;
  /** Open the link here (the web view). */
  open(): void;
}

/** At boot (deepLink.ts startDeepLinks): open the link here, or try the desktop app first. */
export function bootHandoff(h: Handoff) {
  const input = currentInput(h.app);
  const d = decideHandoff(input);
  if (d === "web") return h.open();
  pending = true;
  const platform = browserPlatform(navigator.userAgent);
  const mode = d === "check" ? checkHasApp(platform).then((has) => (has ? "offer" : null)) : Promise.resolve(d as "app" | "offer");
  void mode.then((m) => (m ? launch(h, m) : (settle(), h.open()))).catch(() => (settle(), h.open()));
}

async function launch(h: Handoff, mode: "app" | "offer") {
  const { showHandoff } = await import("./HandoffScreen");
  try {
    store("session")?.setItem(GUARD_KEY, JSON.stringify({ link: h.app, at: Date.now() }));
  } catch {
    /* no guard: the reload rule still holds */
  }
  const nonce = newNonce();
  showHandoff({
    link: h.link,
    label: linkLabel(h.link),
    app: withNonce(h.app, nonce),
    wait: ANSWER_WAIT_MS,
    offer: mode === "offer",
    answer: () => waitForAnswer(nonce),
    answered: (yes) => setAnswered(yes),
    here: () => (settle(), h.open()),
    // "Not now" on an offer: don't ask again for a while in this browser.
    decline: () => (rememberHasApp(false), settle(), h.open()),
    always: () => (setLinkPref("browser"), settle(), h.open()),
  });
}
