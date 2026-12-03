// The Bingo link's state (Settings › Account › Profile picture from Bingo; ./identity.ts borrows its
// picture). Everything is read off Rust's AccountStatus; in a browser it is signed out.

import { useSyncExternalStore } from "react";
import { isDemoMode } from "../../demo/mode";
import { isDesktop } from "../../omega";
import { accountApi, SIGNED_OUT, type AccountStatus } from "./api";

let status: AccountStatus = SIGNED_OUT;
/** Set only by tests (__setAccountForTest): sign in/out only changes this copy. */
let faked = false;
let started = false;
const listeners = new Set<() => void>();
const set = (s: AccountStatus) => {
  status = s;
  listeners.forEach((l) => l());
};

function start() {
  if (isDemoMode() || started) return;
  started = true;
  accountApi.status().then(set, () => {});
  accountApi.onStatus(set);
}

export function useAccount(): AccountStatus {
  const demo = isDemoMode();
  if (!demo) start();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => demo ? SIGNED_OUT : status,
  );
}

/** Whether signing in can happen here (the desktop app; tests may fake it). */
export const canSignIn = () => !isDemoMode() && (isDesktop || faked);

/** Connect Bingo from the Omegastar sign-in (desktop; Rust also does it on its own after sign-in). `quiet`: never a window. */
export async function signIn(quiet = false): Promise<void> {
  if (isDemoMode()) return;
  if (faked) return set({ ...status, signedIn: true });
  set(await accountApi.signIn(quiet));
}

export async function signOut(): Promise<void> {
  if (isDemoMode()) return;
  if (faked) return set({ ...SIGNED_OUT, note: "Signed out of Bingo." });
  set(await accountApi.signOut());
}

export async function refresh(): Promise<void> {
  if (isDemoMode() || faked) return;
  set(await accountApi.refresh());
}

/** Two letters for the avatar: first and last name's initials, else the email's first letter. */
export function initials(name: string | null, email: string | null): string {
  const words = (name ?? "").trim().split(/\s+/).filter((w) => /\p{L}|\p{N}/u.test(w));
  if (words.length >= 2) return (first(words[0]) + first(words[words.length - 1])).toUpperCase();
  if (words.length === 1) return first(words[0]).toUpperCase();
  const e = (email ?? "").trim();
  return e ? first(e).toUpperCase() : "?";
}

const first = (w: string) => [...w.replace(/^[^\p{L}\p{N}]+/u, "")][0] ?? "";

/** For tests. */
export function __setAccountForTest(s: AccountStatus, fake = true) {
  started = true;
  faked = fake;
  set(s);
}
