// Settings › Appearance, applied to the window: theme (system / light / dark), accent (Raycast red /
// Exowatt orange), density, reduce motion, the sidebar's width, the chrome's colour (tint, tone, grain), macOS glass, text size and
// corners. Reads omega.settings when the bridge has it (Rust owns settings.json);
// until then, and in a plain browser without it, keeps the values in localStorage. A copy of the
// last values always goes to localStorage so index.html can set the theme before the first paint.

import { useSyncExternalStore } from "react";
import { isDesktop, omega } from "../omega";
import { DEFAULT_SETTINGS, type Settings, type SettingsPatch } from "../omega/settings";

export type Appearance = Settings["appearance"];

interface SettingsApi {
  get(): Promise<Settings>;
  set(patch: SettingsPatch): Promise<Settings>;
  onChange(fn: (s: Settings) => void): () => void;
}

const KEY = "omega-star.appearance.v1";
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 420;

const api = (): SettingsApi | null => {
  const s = (omega as unknown as { settings?: Partial<SettingsApi> }).settings;
  return s && typeof s.get === "function" && typeof s.set === "function" ? (s as SettingsApi) : null;
};

const clampWidth = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));

function read(): Appearance {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (raw && typeof raw === "object") return normalize({ ...DEFAULT_SETTINGS.appearance, ...raw });
  } catch {
    /* fall through */
  }
  return { ...DEFAULT_SETTINGS.appearance };
}

const D = DEFAULT_SETTINGS.appearance;
const int = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n))) : dflt;
};

function normalize(a: Appearance): Appearance {
  return {
    theme: a.theme === "light" || a.theme === "dark" ? a.theme : "system",
    density: a.density === "compact" ? "compact" : "comfortable",
    reduceMotion: !!a.reduceMotion,
    sidebarWidth: clampWidth(Number(a.sidebarWidth) || D.sidebarWidth),
    tint: int(a.tint, 0, 100, D.tint),
    tone: int(a.tone, -100, 100, D.tone),
    grain: int(a.grain, 0, 100, D.grain),
    glass: a.glass === undefined ? D.glass : !!a.glass,
    glassTint: int(a.glassTint, 0, 100, D.glassTint),
    textSize: a.textSize === "small" || a.textSize === "large" ? a.textSize : "default",
    corners: a.corners === "square" || a.corners === "round" ? a.corners : "default",
    // Opt-in only: an earlier build's "galactic" (then the default) reads as the calm default.
    chrome: a.chrome === "galaxy" ? "galaxy" : "space",
    accent: a.accent === "orange" ? "orange" : "red",
  };
}

const same = (a: Appearance, b: Appearance) => (Object.keys(a) as (keyof Appearance)[]).every((k) => a[k] === b[k]);

/** Glass needs the desktop app's window (transparent, with macOS vibrancy behind it). */
export const glassSupported = () =>
  isDesktop && typeof document !== "undefined" && document.documentElement.dataset.os === "mac";

/** The chrome's colour wash, in % of the space's tint over the ground: 0 → none, 50 → the
 * default (7 % light, 5.5 % dark), 100 → a strong Arc-like colour (30 %). */
export function sideMix(tint: number, dark: boolean): number {
  const base = dark ? 5.5 : 7;
  const t = Math.min(100, Math.max(0, tint));
  return Math.round((t <= 50 ? (base * t) / 50 : base + ((t - 50) / 50) * (30 - base)) * 10) / 10;
}

/** Glass: how opaque the tinted ground over the blur is (0.25 – 0.95), so text always has a floor. */
export const glassAlpha = (glassTint: number) => Math.round((0.25 + (0.7 * Math.min(100, Math.max(0, glassTint))) / 100) * 100) / 100;

/** Film grain as a tiled SVG noise image with the strength baked in, or "none". */
export function grainImage(grain: number): string {
  if (grain <= 0) return "none";
  const a = Math.round(Math.min(100, grain) * 0.0022 * 1000) / 1000; // ≤ 0.22
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/>` +
    `<feColorMatrix values='0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 ${a * 4} 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>`;
  return `url("data:image/svg+xml;utf8,${svg.replace(/"/g, "'").replace(/</g, "%3C").replace(/>/g, "%3E")}")`;
}

let current: Appearance = typeof localStorage !== "undefined" ? read() : { ...DEFAULT_SETTINGS.appearance };
const listeners = new Set<() => void>();

function publish(next: Appearance) {
  next = normalize(next);
  if (same(next, current)) return;
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* private mode */
  }
  apply();
  listeners.forEach((l) => l());
}

let started = false;
function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  apply();
  const sys = matchMedia?.("(prefers-color-scheme: dark)");
  sys?.addEventListener?.("change", apply);
  const s = api();
  if (s) {
    s.get().then((v) => v?.appearance && publish(v.appearance), () => {});
    s.onChange?.((v) => v?.appearance && publish(v.appearance));
  }
}

const isDark = () =>
  current.theme === "dark" || (current.theme === "system" && !!matchMedia?.("(prefers-color-scheme: dark)").matches);

/** Writes the appearance onto <html>: data-theme, data-density, data-reduce-motion, data-text,
 * data-corners, data-chrome, data-accent, data-glass, and --side-w, --side-mix, --tone-c/--tone-p, --grain, --glass-a. */
function apply() {
  if (typeof document === "undefined") return;
  const d = document.documentElement;
  const dark = isDark();
  const theme = dark ? "dark" : "light";
  // Site icons pick their light or dark variant from the theme and the chrome (Favicon.tsx).
  const changed = d.dataset.theme !== theme || d.dataset.chrome !== current.chrome;
  d.dataset.theme = theme;
  d.dataset.density = current.density;
  if (current.reduceMotion) d.dataset.reduceMotion = "true";
  else delete d.dataset.reduceMotion;
  d.dataset.text = current.textSize;
  d.dataset.corners = current.corners;
  d.dataset.chrome = current.chrome;
  d.dataset.accent = current.accent;
  if (current.glass && glassSupported()) d.dataset.glass = "on";
  else delete d.dataset.glass;
  const st = d.style;
  st.setProperty("--side-w", `${current.sidebarWidth}px`);
  st.setProperty("--side-mix", `${sideMix(current.tint, dark)}%`);
  // Tone: up to 40 % black or white over the chrome (ink stays readable on both themes).
  st.setProperty("--tone-c", current.tone < 0 ? "#000" : "#fff");
  st.setProperty("--tone-p", `${Math.abs(current.tone) * 0.4}%`);
  st.setProperty("--grain", grainImage(current.grain));

  st.setProperty("--glass-a", `${Math.round(glassAlpha(current.glassTint) * 100)}%`);
  // Pages that draw with CSS colours on a canvas (CAD) redraw on this.
  if (changed) window.dispatchEvent(new Event("omega:theme"));
}

/** Change appearance: through omega.settings when present, else locally. */
export function setAppearance(patch: Partial<Appearance>) {
  const s = api();
  publish({ ...current, ...patch });
  if (s) s.set({ appearance: patch }).then((v) => v?.appearance && publish(v.appearance), () => {});
}

/** Live preview while a slider is dragged: applied to the window, not saved (setAppearance saves). */
export function previewAppearance(patch: Partial<Appearance>) {
  publish({ ...current, ...patch });
}

/** Live sidebar width while dragging: the CSS variable only, no re-render, no write. */
export function previewSidebarWidth(w: number) {
  document.documentElement.style.setProperty("--side-w", `${clampWidth(w)}px`);
}

export const getAppearance = () => current;

export function useAppearance(): Appearance {
  start();
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => current,
    () => current,
  );
}

/** Whether animations should run (the setting or the OS asks for less motion). */
export const motionOK = () =>
  !current.reduceMotion && !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
