// Browsers keep some chords for themselves and never hand them to a page: ⌘/Ctrl+T, ⌘/Ctrl+⇧T, ⌘/Ctrl+W,
// Ctrl+Tab and Ctrl+⇧Tab (also ⌘N, ⌘⇧N, ⌘⇧W and ⌘Q, which Omega Star doesn't use). In a browser, each Omega
// Star shortcut on one of them has a twin that gets through: ⌥ (Alt) with the same key, and ⌥↓ / ⌥↑ for
// Ctrl+Tab / Ctrl+⇧Tab. Twins act only outside text fields, where ⌥ types characters and moves the caret.
// The chords themselves still work wherever they arrive (the desktop app, a browser that passes them on).

import { keys } from "../ui/human";

export type TwinAction = "palette" | "reopen" | "close" | "next" | "previous";

/** Each reserved chord's twin, as `keys()` combos. */
export const BROWSER_TWINS: Readonly<Record<string, string>> = {
  "mod+t": "alt+t",
  "mod+shift+t": "alt+shift+t",
  "mod+w": "alt+w",
  "ctrl+tab": "alt+down",
  "ctrl+shift+tab": "alt+up",
};

/** This build runs in a browser (omega's isDesktop, read here so a page's omega mock doesn't hide it). */
export const inBrowser = !(typeof window !== "undefined" && "__TAURI_INTERNALS__" in window);

/** A shortcut as this build shows it: its twin in a browser, the chord itself in the desktop app. */
export const shownCombo = (combo: string, browser = inBrowser): string => (browser ? (BROWSER_TWINS[combo] ?? combo) : combo);

/** `keys()` for what this build shows ("⌥W" in a browser on a Mac, "⌘W" in the desktop app). */
export const shownKeys = (combo: string, browser = inBrowser, mac?: boolean): string => keys(shownCombo(combo, browser), mac);

const TEXT_INPUT = /^(INPUT|TEXTAREA|SELECT)$/;

/** Text the person types into, where a twin must stay the character or caret move it is. */
export const isEditable = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || TEXT_INPUT.test(t.tagName) || !!t.closest(EDITABLE));
const EDITABLE = '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

const BY_CODE: Record<string, [TwinAction | null, TwinAction | null]> = {
  KeyT: ["palette", "reopen"],
  KeyW: ["close", null],
  ArrowDown: ["next", null],
  ArrowUp: ["previous", null],
};

/** The twin pressed (by `e.code`: ⌥T types "†" on a Mac), or null. */
export function twinOf(e: Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "code" | "target" | "isComposing">): TwinAction | null {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.isComposing || isEditable(e.target)) return null;
  const pair = BY_CODE[e.code];
  return pair ? pair[e.shiftKey ? 1 : 0] : null;
}
