// The update pill's state, shared by every place it is drawn (the sidebar's foot, the toolbar
// capsule in the row layout, the corner badge with the sidebar hidden) and Settings › Updates.
// Copper's UpdatePill.swift, adapted: everything is read off Rust's UpdateStatus; nothing here
// checks, downloads or relaunches on its own, and the relaunch is always its own click. With the
// signed feed Rust downloads quietly, so the pill only appears once there is something to click:
// Restart to update (or Retry update when the download failed). Homebrew's path (macOS, signed
// out) still offers Update Omega Star first, since brew installs on the click. A development
// build (CI or local, not release.yml) never shows the pill: it is never offered anything on its
// own, only Install release anyway in Settings › Updates (after which the pill walks as usual).
//
// In a dev server only (`import.meta.env.DEV`, never a release or web build) a pill can be
// forced for screenshots — `?updatePill=available|downloading|ready|installing|failed` (with
// `&p=0.42`, `&v=0.3.0`, `&why=…`, `&swap=1`), or `omegaUpdates.force("ready")` in the console.
// A forced pill's clicks are rehearsed (a two-second fake download, then Restarting… and back).

import { useSyncExternalStore } from "react";
import { isDesktop } from "../../omega";
import { updatesApi, WEB_STATUS, type UpdateStatus } from "./api";

/** What the pill has to say, one case per thing the person can do next. */
export type UpdateCue =
  | { kind: "available"; version: string }
  | { kind: "downloading"; version: string; progress: number | null }
  | { kind: "ready"; version: string }
  | { kind: "installing"; version: string }
  | { kind: "failed"; version: string; why: string; swap: boolean };

export type CueKind = UpdateCue["kind"];

/** The pill's state from Rust's status, or null when there is nothing to do. */
export function cueOf(s: UpdateStatus | null): UpdateCue | null {
  if (!s || !s.supported) return null;
  if (s.channel === "dev" && !s.overridden) return null;
  const v = s.latest ?? s.installed ?? "";
  const got = s.staged ?? s.installed ?? v;
  if (s.phase === "restarting") return { kind: "installing", version: got };
  // Downloaded and verified (feed) or installed on disk (brew), newer than this one: only the relaunch is left.
  if (s.phase === "ready") return { kind: "ready", version: got };
  if (!s.available || !s.latest) return null;
  const quiet = s.via === "feed";
  if (s.phase === "installing") return quiet ? null : { kind: "downloading", version: s.latest, progress: s.progress };
  if (s.phase === "failed" && s.failedStep && s.failedStep !== "check")
    return { kind: "failed", version: s.latest, why: s.error ?? (quiet ? "The download stopped." : "Homebrew stopped."), swap: s.failedStep === "restart" };
  // The feed downloads on its own: nothing to click until it is ready.
  if (quiet) return null;
  // A failed re-check keeps a newer version that is already known (Copper does the same).
  return { kind: "available", version: s.latest };
}

/** The pill's label. Compact is the toolbar capsule's and the corner badge's. */
export function cueTitle(c: UpdateCue, compact = false): string {
  switch (c.kind) {
    case "available":
      return compact ? "Update" : "Update Omega Star";
    case "downloading": {
      const pct = c.progress == null ? null : `${Math.floor(c.progress * 100)}%`;
      if (compact) return pct ?? "Updating…";
      return pct ? `Updating… ${pct}` : "Updating…";
    }
    case "ready":
      return "Restart to update";
    case "installing":
      return "Restarting…";
    case "failed":
      return compact ? "Update failed" : "Update failed · Retry";
  }
}

/** Why an update failed, in a sentence; the raw text stays in the log and the tooltip's details. */
export function failReason(why: string): string {
  const w = why.toLowerCase();
  if (/401|403|token|unauthori[sz]ed|forbidden|credential|github access|auth/.test(w)) return "GitHub didn't accept your sign-in.";
  if (/signature|checksum|sha-?256|verif/.test(w)) return "The download didn't pass its safety check.";
  if (/dismiss|cancel|denied by user|user canceled/.test(w)) return "The install was cancelled.";
  if (/disk|space left|no space|permission denied|read-only/.test(w)) return "It couldn't be saved on this computer.";
  if (/network|offline|timed? ?out|dns|connect|unreachable|502|503|504|fetch/.test(w)) return "Couldn't reach the update server.";
  return "Something went wrong.";
}

/** The failure in one plain line: "Couldn't download 0.3.7. GitHub didn't accept your sign-in." */
export function failLine(c: Extract<UpdateCue, { kind: "failed" }>): string {
  return `${c.swap ? "Couldn't restart into" : "Couldn't download"} ${c.version}. ${failReason(c.why)}`;
}

/** "you have 0.3.6", or "you have a test build" for a development build. */
const youHave = (current: string) => (!current || current === "dev" || /-dev|\+/.test(current) ? "you have a test build" : `you have ${current}`);

/** The tooltip: the version, and what the click does. */
export function cueHelp(c: UpdateCue, current: string): string {
  switch (c.kind) {
    case "available":
      return `${c.version} is ready to install (${youHave(current)}). Nothing restarts until you say so.`;
    case "downloading":
      return `Installing Omega Star ${c.version}${c.progress == null ? "" : ` — ${Math.floor(c.progress * 100)}%`}`;
    case "ready":
      return `Omega Star ${c.version} is ready. Restart to update quits this one and opens the new one — a few seconds; your tabs come back.`;
    case "installing":
      return `Restarting into Omega Star ${c.version}…`;
    case "failed":
      return `${failLine(c)} Click for options.`;
  }
}

// ---------- colour (Copper's UpdateInk) ----------

const hexRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const toHex = (rgb: [number, number, number]) => "#" + rgb.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0")).join("");
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const luminance = (rgb: [number, number, number]) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
export const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

function rgbToHsv([r, g, b]: [number, number, number]): [number, number, number] {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((h * 60 + 360) % 360) / 360, max ? d / max : 0, max];
}
function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h * 6) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}

/** The pill's fill and words from the space's colour: the hue deepened until white words read at
 * about 5:1 (never below 0.52 brightness, where green turns to mud); a yellow hue goes the other
 * way, a bright gold with the hue's own near-black words. */
export function updateInk(hex: string, dark: boolean): { fill: string; label: string } {
  const [h, s0] = rgbToHsv(hexRgb(hex));
  if (s0 < 0.12) return { fill: "#2f6fd6", label: "#ffffff" }; // a grey space: a calm blue, like the system accent
  const s = Math.min(1, dark ? s0 * 0.94 : s0); // a dark window wants it a touch quieter
  if (h >= 0.115 && h <= 0.2) return { fill: toHex(hsvToRgb(h, s, dark ? 0.84 : 0.88)), label: toHex(hsvToRgb(h, 0.9, 0.18)) };
  let low = 0.52;
  let high = 0.9;
  if (luminance(hsvToRgb(h, s, low)) < 0.16) {
    for (let i = 0; i < 12; i++) {
      const mid = (low + high) / 2;
      if (luminance(hsvToRgb(h, s, mid)) < 0.16) low = mid;
      else high = mid;
    }
  }
  const fill = hsvToRgb(h, s, low);
  const L = luminance(fill);
  const white = contrast(1, L);
  const black = contrast(L, 0.012);
  return { fill: toHex(fill), label: black > white && white < 3.6 ? "#1a1a1a" : "#ffffff" };
}

// ---------- the store ----------

interface PillState {
  status: UpdateStatus | null;
  /** Forced for screenshots; clicks on it are rehearsed. */
  forced: UpdateCue | null;
  /** Remind me later in a browser (on the desktop Rust keeps it, so every window agrees). */
  webSnoozed: string | null;
  /** First appearances already played (the entrance runs once per version and step). */
  introduced: Set<string>;
  /** Bumped to open What's New. */
  notesAsked: number;
}

let state: PillState = { status: null, forced: null, webSnoozed: null, introduced: new Set(), notesAsked: 0 };
const listeners = new Set<() => void>();
const set = (patch: Partial<PillState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

let started = false;
let rehearsal: ReturnType<typeof setTimeout> | null = null;

/** `?updatePill=…` in the address: a forced state for screenshots. */
export function forcedFromQuery(search: string): UpdateCue | null {
  const q = new URLSearchParams(search);
  const kind = q.get("updatePill");
  if (!kind || kind === "off") return null;
  const version = q.get("v") ?? "0.3.0";
  const p = q.get("p");
  switch (kind) {
    case "available":
      return { kind, version };
    case "downloading":
      return { kind, version, progress: p == null ? null : Math.min(1, Math.max(0, Number(p) || 0)) };
    case "ready":
    case "installing":
      return { kind, version };
    case "failed":
      return { kind, version, why: q.get("why") ?? "Homebrew couldn't download it: the GitHub token was refused (401).", swap: q.get("swap") === "1" };
    default:
      return null;
  }
}

function start() {
  if (started) return;
  started = true;
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const f = forcedFromQuery(window.location.search);
    if (f) state = { ...state, forced: f };
    (window as unknown as { omegaUpdates?: unknown }).omegaUpdates = {
      /** omegaUpdates.force("downloading", {progress: 0.42, version: "0.3.0", why, swap}) or force(null) */
      force: (kind: CueKind | null, o: { version?: string; progress?: number; why?: string; swap?: boolean } = {}) =>
        force(kind ? ({ kind, version: o.version ?? "0.3.0", progress: o.progress ?? null, why: o.why ?? "Homebrew stopped.", swap: !!o.swap } as UpdateCue) : null),
      status: () => ({ ...state, introduced: undefined, cue: shownCue() }),
      later,
      unsnooze,
      notes: () => set({ notesAsked: state.notesAsked + 1 }),
    };
  }
  updatesApi.status().then((s) => set({ status: s }), () => set({ status: WEB_STATUS }));
  updatesApi.onStatus((s) => set({ status: s }));
}

export function force(cue: UpdateCue | null) {
  if (rehearsal) clearTimeout(rehearsal);
  rehearsal = null;
  set({ forced: cue });
}

/** The cue, before Remind me later. */
export const currentCue = (): UpdateCue | null => state.forced ?? cueOf(state.status);

/** What is on screen: the cue, unless it was put off for this version. */
export function shownCue(): UpdateCue | null {
  const c = currentCue();
  if (!c) return null;
  const snoozed = state.forced ? state.webSnoozed : (state.status?.snoozed ?? state.webSnoozed);
  return c.version === snoozed ? null : c;
}

/** The click: each state's one obvious step. */
export function press() {
  const c = currentCue();
  if (!c) return;
  if (state.forced) return rehearse(c);
  if (!isDesktop) return;
  if (c.kind === "available" || (c.kind === "failed" && !c.swap)) void updatesApi.install().then((s) => set({ status: s }), () => {});
  else if (c.kind === "ready" || (c.kind === "failed" && c.swap)) void updatesApi.restart().catch(() => {});
}

function rehearse(c: UpdateCue) {
  if (rehearsal) clearTimeout(rehearsal);
  const v = c.version;
  if (c.kind === "available" || (c.kind === "failed" && !c.swap)) {
    let step = 0;
    const tick = () => {
      if (step > 25) {
        set({ forced: { kind: "ready", version: v } });
        rehearsal = null;
        return;
      }
      set({ forced: { kind: "downloading", version: v, progress: step / 25 } });
      step++;
      rehearsal = setTimeout(tick, 80);
    };
    tick();
  } else if (c.kind === "ready" || c.kind === "failed") {
    set({ forced: { kind: "installing", version: v } });
    rehearsal = setTimeout(() => set({ forced: { kind: "ready", version: v } }), 1600);
  }
}

/** Remind me later: hidden for this version until the next launch (a newer version brings it back). */
export function later() {
  const c = currentCue();
  if (!c) return;
  if (state.forced || !isDesktop || !state.status?.supported) set({ webSnoozed: c.version });
  else void updatesApi.snooze(true).then((s) => set({ status: s }), () => set({ webSnoozed: c.version }));
}

export function unsnooze() {
  set({ webSnoozed: null });
  if (isDesktop && state.status?.supported) void updatesApi.snooze(false).then((s) => set({ status: s }), () => {});
}

/** Whether this version-and-step has had its entrance yet; marks it as had. */
export function firstAppearance(c: UpdateCue): boolean {
  const key = `${c.version}/${c.kind}`;
  if (state.introduced.has(key)) return false;
  state.introduced.add(key);
  return true;
}

/** Settings › Updates and the pill: re-render on any change. */
export function setStatus(s: UpdateStatus) {
  set({ status: s });
}

export function useUpdates(): PillState & { cue: UpdateCue | null } {
  start();
  const s = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
    () => state,
  );
  return { ...s, cue: shownCue() };
}

/** For tests: back to a fresh store. */
export function resetUpdatesForTests(status: UpdateStatus | null = null) {
  if (rehearsal) clearTimeout(rehearsal);
  rehearsal = null;
  started = true;
  state = { status, forced: null, webSnoozed: null, introduced: new Set(), notesAsked: 0 };
  listeners.forEach((l) => l());
}
