// Settings › Look, applied to the window: theme (system / light / dark), density, reduce motion
// and the sidebar's width. Reads omega.settings when the bridge has it (Rust owns settings.json);
// until then, and in a plain browser without it, keeps the values in localStorage. A copy of the
// last values always goes to localStorage so index.html can set the theme before the first paint.

import { useSyncExternalStore } from "react";
import { omega } from "../omega";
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

function normalize(a: Appearance): Appearance {
  return {
    theme: a.theme === "light" || a.theme === "dark" ? a.theme : "system",
    density: a.density === "compact" ? "compact" : "comfortable",
    reduceMotion: !!a.reduceMotion,
    sidebarWidth: clampWidth(Number(a.sidebarWidth) || DEFAULT_SETTINGS.appearance.sidebarWidth),
  };
}

let current: Appearance = typeof localStorage !== "undefined" ? read() : { ...DEFAULT_SETTINGS.appearance };
const listeners = new Set<() => void>();

function publish(next: Appearance) {
  next = normalize(next);
  if (
    next.theme === current.theme &&
    next.density === current.density &&
    next.reduceMotion === current.reduceMotion &&
    next.sidebarWidth === current.sidebarWidth
  )
    return;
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

/** Writes the appearance onto <html>: data-theme, data-density, data-reduce-motion, --side-w. */
function apply() {
  if (typeof document === "undefined") return;
  const d = document.documentElement;
  const theme = isDark() ? "dark" : "light";
  const changed = d.dataset.theme !== theme;
  d.dataset.theme = theme;
  d.dataset.density = current.density;
  if (current.reduceMotion) d.dataset.reduceMotion = "true";
  else delete d.dataset.reduceMotion;
  d.style.setProperty("--side-w", `${current.sidebarWidth}px`);
  // Pages that draw with CSS colours on a canvas (CAD) redraw on this.
  if (changed) window.dispatchEvent(new Event("omega:theme"));
}

/** Change appearance: through omega.settings when present, else locally. */
export function setAppearance(patch: Partial<Appearance>) {
  const s = api();
  publish({ ...current, ...patch });
  if (s) s.set({ appearance: patch }).then((v) => v?.appearance && publish(v.appearance), () => {});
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
