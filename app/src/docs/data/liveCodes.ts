// How a page's room can end, in words: light enough for the page's first paint (no Yjs here; live.ts uses it).

/** Close codes after which the room stays shut and read-only (CONTRACT §6; the desktop relay maps a refused upgrade
 *  to 4000+HTTP): 4401 until a new sign-in (retry()), 4403 and 4404 for good. */
export const TERMINAL: ReadonlyMap<number, string> = new Map([
  [4401, "Your sign-in ended. Sign in again to keep editing."],
  [4403, "You no longer have access to this page."],
  [4404, "This page was moved to the trash or deleted."],
]);
/** A refused socket whose page answers 404: the server says that for "no access" too (no existence leak). */
export const GONE_ASKED_404 = "This page isn't available to you any more: it was deleted or your access was removed.";
/** The viewer's level changed: refetch it, then rejoin at once. */
export const LEVEL_CHANGED = 4409;
/** Too many sockets on the page (16 per person, 500 in all: an upgrade answered 429, as the desktop relay passes it). */
export const TOO_MANY = 4429;
/** Waits after a 4429: never at once; a tab closing elsewhere frees a place within a minute. */
export const BUSY_RETRY_MS = [10_000, 20_000, 40_000, 60_000];
/** The room refused an update (API.md §9, 1008 with a reason; 1007 unreadable): never stored or relayed, so this doc
 *  sends nothing more; its text is offered to copy. */
export const REFUSED_UPDATE = 1008;
export const INVALID_UPDATE = 1007;
/** Upgrades after repeated refusals: HTTP 429 with this error code (the desktop relay gives 4429 and it as the reason). */
export const UPDATE_REFUSED = "room_update_refused";
/** The server's Retry-After ladder for UPDATE_REFUSED. */
export const REFUSED_RETRY_MS = [5_000, 10_000, 20_000, 40_000, 60_000];
const REFUSED_WORDS: Readonly<Record<string, string>> = {
  room_too_deep: "Omega Star couldn't store them because they nest content deeper than a page allows.",
  room_update_unsupported: "Omega Star couldn't store them because they hold content a page can't keep.",
  "invalid message": "Omega Star couldn't store them because they didn't reach the server intact.",
};
/** Why a refused update can't be kept, then what to do (Object.hasOwn: the reason is the server's string). */
export const refusedWords = (reason: string) =>
  `${Object.hasOwn(REFUSED_WORDS, reason) ? REFUSED_WORDS[reason] : REFUSED_WORDS.room_update_unsupported} Copy them, then reload the page.`;
