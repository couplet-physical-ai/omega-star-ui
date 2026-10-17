// Words and tones for the Omegastar account and sync state, shared by the top-bar pill, the
// sign-in gate and Settings › Account so they always say the same thing.

import type { OsStatus } from "../omega/data";
import { cellTime, timeOfDay } from "../ui/human";

export type SyncTone = "live" | "offline" | "out";

export const syncTone = (s: OsStatus): SyncTone => (!s.signedIn ? "out" : s.online ? "live" : "offline");

/** The sync state in words people use: "Up to date", "Syncing…", "Offline: showing saved data", "Signed out". */
export function syncLabel(s: OsStatus): string {
  if (!s.signedIn) return "Signed out";
  if (!s.online) return "Offline: showing saved data";
  return s.syncing ? "Syncing…" : "Up to date";
}

/** "14:05" today, "Oct 14, 10:42" otherwise (the kit's 24-hour clock, as every other time); "never" for null. */
export function clock(iso: string | null, now = new Date()): string {
  if (!iso) return "never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toDateString() === now.toDateString() ? timeOfDay(iso) : cellTime(iso);
}

/** "Ada Lovelace" → "AL"; "ada@exowatt.com" → "A". */
export function initials(name: string | undefined, email: string | undefined): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (email ?? "?").slice(0, 1).toUpperCase();
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** "Via" in words. */
export const viaLabel = (via: string | null) =>
  ({ oauth: "Google (Exowatt)", oauthkey: "Google (Exowatt)", oauth_key: "Google (Exowatt)", personal: "A personal key", dev: "this dev build's key", session: "Google (Exowatt)" })[(via ?? "").toLowerCase()] ?? via ?? "—";

/** Asked before signing out (Settings › Account and the account menu), in the app's own dialog. */
export const SIGN_OUT_TITLE = "Sign out?";
export const SIGN_OUT_CONFIRM = "Your tabs stay. You'll need to sign in again to see Exowatt data.";

/** Open Settings at the Account section (App listens for this). */
export const openAccountSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "account" }, cancelable: true }));

/** "just now", "3 min ago", "2 hours ago", else the clock ("Oct 14, 10:42"); "not yet" for null. */
export function agoWords(iso: string | null, now = Date.now()): string {
  if (!iso) return "not yet";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "not yet";
  const min = Math.round((now - t) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 12 ? `${h} ${h === 1 ? "hour" : "hours"} ago` : clock(iso);
}
