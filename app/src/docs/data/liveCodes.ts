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
