// What the shell hands the lazy Docs chunks at startup. A leaf: importing it from Docs pulls no first-load module
// into a new chunk combination (Rolldown re-splits shared chunks when a lazy chunk imports part of one).

/** Who is signed in, as Docs sees it; Docs (docs/data/person.ts) watches it, so the shell carries no more. */
export interface DocsWho {
  /** The person's id, or null before sign-in, while unknown, and in tests. */
  person(): string | null;
  /** Signed in (true), out (false), or not known yet (null). */
  signedIn(): boolean | null;
  /** Calls `fn` when either may have changed. */
  watch(fn: () => void): () => void;
}

let who: DocsWho = { person: () => null, signedIn: () => null, watch: () => () => {} };

export const docsWho = (): DocsWho => who;
export const setDocsWho = (w: DocsWho) => void (who = w);

/** The signed-in person's id (Docs keeps one disk cache per person), or null before sign-in and in tests. */
export const docsOwner = (): string | null => who.person();

/** Tests: the person is `f()`. */
export const setDocsOwner = (f: () => string | null) => void (who = { ...who, person: f });

/** Who the person is: the platform's answer (GET /platform/me). Only in the desktop app, and only while it is offline,
 *  the account it stays signed in with (its keychain). The web never falls back: a /me that fails (offline, 5xx, a
 *  timeout) means nobody is known. */
export function personOf(platform: string | null | undefined, s: { signedIn: boolean; online: boolean; account: { personId: string | null } | null }, desktop: boolean): string | null {
  return platform ?? (desktop && s.signedIn && !s.online ? (s.account?.personId ?? null) : null);
}

/** `base` + this person's id, or null while nobody is known (nothing is read or kept then). */
export function personKey(base: string): string | null {
  const id = who.person();
  return id ? base + encodeURIComponent(id) : null;
}
