// What the shell hands the lazy Docs chunks at startup. A leaf: importing it from Docs pulls no first-load module
// into a new chunk combination (Rolldown re-splits shared chunks when a lazy chunk imports part of one).

let owner: () => string | null = () => null;
/** The last person Docs was told about (null: nobody yet, or signed out since). */
let last: string | null = null;
const replaced = new Set<() => void>();
const seen = new Set<() => void>();

/** The signed-in person's id (Docs keeps one disk cache per person), or null before sign-in and in tests. */
export const docsOwner = (): string | null => owner();

export const setDocsOwner = (f: () => string | null) => void (owner = f);

/** Who the person is: the platform's answer (GET /platform/me). Only in the desktop app, and only while it is offline,
 *  the account it stays signed in with (its keychain). The web never falls back: a /me that fails (offline, 5xx, a
 *  timeout) means nobody is known. */
export function personOf(platform: string | null | undefined, s: { signedIn: boolean; online: boolean; account: { personId: string | null } | null }, desktop: boolean): string | null {
  return platform ?? (desktop && s.signedIn && !s.online ? (s.account?.personId ?? null) : null);
}

/** The shell calls this when the platform's person or sign-in may have changed. A person becoming known only tells
 *  `onDocsOwnerSeen`; another person, or a sign-out, also makes Docs let go of what it holds for the last one. */
export function checkDocsOwner(signedOut = false) {
  const id = signedOut ? null : owner();
  if (!signedOut && (!id || id === last)) return;
  if (signedOut && last === null) return;
  const had = last;
  last = id;
  seen.forEach((f) => f());
  if (had !== null) replaced.forEach((f) => f());
}

/** Another person signed in, or the computer signed out: drop caches, live docs and offers of the last person. */
export function onDocsPersonReplaced(fn: () => void): () => void {
  replaced.add(fn);
  return () => void replaced.delete(fn);
}

/** The person Docs knows of (for re-reading per-person caches once known), and a subscription to it. */
export const docsOwnerSeen = (): string | null => last;
export function onDocsOwnerSeen(fn: () => void): () => void {
  seen.add(fn);
  return () => void seen.delete(fn);
}

/** `base` + this person's id, or null while nobody is known (nothing is read or kept then). */
export function personKey(base: string): string | null {
  const id = owner();
  return id ? base + encodeURIComponent(id) : null;
}

/** Tests: nobody known. */
export function resetDocsOwner() {
  last = null;
  owner = () => null;
}
