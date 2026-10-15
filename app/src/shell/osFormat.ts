// Words and tones for the Omegastar account and sync state, shared by the top-bar pill, the
// sign-in gate and Settings › Account so they always say the same thing.

import type { OsStatus } from "../omega/data";

export type SyncTone = "live" | "offline" | "out";

export const syncTone = (s: OsStatus): SyncTone => (!s.signedIn ? "out" : s.online ? "live" : "offline");

export function syncLabel(s: OsStatus): string {
  if (!s.signedIn) return "Signed out";
  if (!s.online) return "Offline";
  return s.syncing ? "Syncing…" : "Live";
}

/** "10:42" today, "Oct 14, 10:42" otherwise; "never" for null. */
export function clock(iso: string | null, now = new Date()): string {
  if (!iso) return "never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return time;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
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
  ({ oauth: "Exowatt sign-in", oauthkey: "Exowatt sign-in", oauth_key: "Exowatt sign-in", personal: "API key", dev: "Dev server key", session: "Exowatt sign-in" })[(via ?? "").toLowerCase()] ?? via ?? "—";

/** Asked before signing out of Omegastar (Settings › Account and the account menu). */
export const SIGN_OUT_CONFIRM = "Sign out of Omegastar on this machine? The key is revoked, and Omega Star waits at the sign-in until you sign in again.";

/** Open Settings at the Account section (App listens for this). */
export const openAccountSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "account" }, cancelable: true }));
