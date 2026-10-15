// "Continue without data": remembered in this browser profile, shared by every gate at once.

import { useSyncExternalStore } from "react";

const KEY = "omega-star.os.skip.v1";
const subs = new Set<() => void>();
let skipped = read();

function read() {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function set(v: boolean) {
  skipped = v;
  try {
    if (v) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: this run only */
  }
  subs.forEach((f) => f());
}

export const skipSignIn = () => set(true);
/** Show the sign-in card again (after an explicit sign-out). */
export const unskipSignIn = () => set(false);
export const isSignInSkipped = () => skipped;

export function useSignInSkipped(): boolean {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => skipped,
  );
}
