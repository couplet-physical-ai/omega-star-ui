// The Bingo link (it lends the Omegastar account its profile picture and page, ./identity.ts;
// Rust connects it from the Omegastar sign-in, no second sign-in) and
// how it reaches Rust (app/src-tauri/src/account.rs over crates/omega-account): the account_*
// commands and the `account` event. In a plain browser there is no Rust: Connect is disabled.

import { isDesktop } from "../../omega";

/** Exactly what omega-account's `AccountStatus` serialises. Never the key. */
export interface AccountStatus {
  signedIn: boolean;
  name: string | null;
  email: string | null;
  role: string | null;
  personId: string | null;
  /** The cached picture as a data: URL (Rust fetched it). */
  picture: string | null;
  /** The person's page on Bingo. */
  profileUrl: string | null;
  /** "Omega Star · <hostname>", as it shows in Bingo › Keys. */
  keyName: string | null;
  keyPrefix: string | null;
  signedInAt: string | null;
  checkedAt: string | null;
  /** The fallback "Sign in to Bingo" window is open. */
  signingIn: boolean;
  /** Connecting from the Omegastar sign-in right now (no window). */
  connecting?: boolean;
  /** A gentle line for the person (why it signed out, …). */
  note: string | null;
  /** The last check failed without signing out (offline, Bingo down). */
  error: string | null;
  bingoUrl: string;
}

export const BINGO_URL = "https://bingo.apps.exowatt.com";

export const SIGNED_OUT: AccountStatus = {
  signedIn: false, name: null, email: null, role: null, personId: null, picture: null, profileUrl: null,
  keyName: null, keyPrefix: null, signedInAt: null, checkedAt: null, signingIn: false, note: null, error: null, bingoUrl: BINGO_URL,
};

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

const needsDesktop = () => Promise.reject(new Error("Signing in to Bingo needs the Omega Star desktop app."));

export const accountApi = {
  status: (): Promise<AccountStatus> => (isDesktop ? invoke<AccountStatus>("account_status") : Promise.resolve(SIGNED_OUT)),
  /** Connects from the Omegastar sign-in (after a disconnect); opens "Sign in to Bingo" only when Bingo won't hand out a key that way. `quiet`: never a window. */
  signIn: (quiet = false): Promise<AccountStatus> => (isDesktop ? invoke<AccountStatus>("account_sign_in", { quiet }) : needsDesktop()),
  signOut: (): Promise<AccountStatus> => (isDesktop ? invoke<AccountStatus>("account_sign_out") : Promise.resolve(SIGNED_OUT)),
  refresh: (): Promise<AccountStatus> => (isDesktop ? invoke<AccountStatus>("account_refresh") : Promise.resolve(SIGNED_OUT)),
  onStatus(fn: (s: AccountStatus) => void): () => void {
    if (!isDesktop) return () => {};
    let off: (() => void) | null = null;
    let dead = false;
    import("@tauri-apps/api/event").then((e) =>
      e.listen<AccountStatus>("account", (ev) => fn(ev.payload)).then((u) => (dead ? u() : (off = u))),
    );
    return () => {
      dead = true;
      off?.();
    };
  },
};
