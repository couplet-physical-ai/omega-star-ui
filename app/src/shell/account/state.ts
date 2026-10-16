// The Bingo link's state (Settings › Account › Profile picture from Bingo; ./identity.ts borrows its
// picture). Everything is read off Rust's AccountStatus; in a browser it is signed out (or
// `?account=fake`).

import { useSyncExternalStore } from "react";
import { isDesktop } from "../../omega";
import { accountApi, fakeFromQuery, SIGNED_OUT, type AccountStatus } from "./api";

let status: AccountStatus = SIGNED_OUT;
/** Faked in a browser: sign in/out only changes this copy. */
let faked = false;
let started = false;
const listeners = new Set<() => void>();
const set = (s: AccountStatus) => {
  status = s;
  listeners.forEach((l) => l());
};

function start() {
  if (started) return;
  started = true;
  const fake = !isDesktop && typeof window !== "undefined" ? fakeFromQuery(window.location.search) : null;
  if (fake) {
    faked = true;
    status = fake;
    return;
  }
  accountApi.status().then(set, () => {});
  accountApi.onStatus(set);
}

export function useAccount(): AccountStatus {
  start();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => status,
  );
}

/** Whether signing in can happen here (the desktop app, or a fake for screenshots). */
export const canSignIn = () => isDesktop || faked;

/** Connect Bingo from the Omegastar sign-in (desktop; Rust also does it on its own after sign-in). `quiet`: never a window. */
export async function signIn(quiet = false): Promise<void> {
  if (faked) return set(fakeFromQuery("?account=fake")!);
  set(await accountApi.signIn(quiet));
}

export async function signOut(): Promise<void> {
  if (faked) return set({ ...SIGNED_OUT, note: "Signed out of Bingo." });
  set(await accountApi.signOut());
}

export async function refresh(): Promise<void> {
  if (faked) return;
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
