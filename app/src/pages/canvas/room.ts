// A board's live room. canvas.html's y-websocket provider talks through a bridge socket: it posts
// wsOpen / ws / wsClose, and the host answers with copperCanvas.wsState / wsMessage (Copper's host).

import { fromB64, readFrame, toB64 } from "./yframes";
import type { RoomSocket, SocketFactory } from "./socket";

// Not ../../omega: the board's host stays light enough for node tests (real.test.ts).
const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Close codes after which the room stays shut: signed out, removed from the canvas, deleted. */
export const TERMINAL: ReadonlyMap<number, string> = new Map([
  [4401, isDesktop ? "Omega Star didn't accept your sign-in. Sign in again under Settings › Account." : "Your sign-in expired. Reload the page to sign in again."],
  [4403, "You were removed from this canvas."],
  [4404, "This canvas was deleted, or you were removed from it."],
]);

/** The room refused one of this board's updates: 1008 with the server's reason, 1007 for one it couldn't read. It
 *  never stores what it refused, so the board stays shut: sending it again would only be refused again. */
export const REFUSED_CLOSE: ReadonlySet<number> = new Set([1007, 1008]);
const REFUSED_WORDS: Readonly<Record<string, string>> = {
  room_too_deep: "Omega Star couldn't store your latest changes because they nest content deeper than a canvas allows.",
  room_update_unsupported: "Omega Star couldn't store your latest changes because they hold content a canvas can't keep.",
  "invalid message": "Omega Star couldn't store your latest changes because they didn't reach the server intact.",
};
/** Why the room refused, then what to do (Object.hasOwn: the reason is the server's string). */
export const refusedWords = (reason: string) =>
  `${Object.hasOwn(REFUSED_WORDS, reason) ? REFUSED_WORDS[reason] : REFUSED_WORDS.room_update_unsupported} Copy them, then reload the canvas.`;

/** An upgrade the server answered 429 (both sockets close with 4000 + status): after repeated refusals. */
export const TOO_MANY = 4429;
/** The server's Retry-After ladder for those (the relay can't pass the header); each 429 in a row a rung higher. */
export const RETRY_LADDER_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

export type StatusMode = "local" | "personal-synced" | "shared-live" | "shared-offline";

export interface RoomStatus {
  mode: StatusMode;
  /** Local changes not yet known to reach the server. */
  pending: number;
  synced: boolean;
  /** Set once the server shut the room for good (a TERMINAL code). */
  gone: number | null;
  /** Set once the room refused an update (REFUSED_CLOSE): its reason; nothing more is sent. */
  refused?: string | null;
}

/** The page's bridge-socket API (Copper Canvas README › Window API). */
export interface PageSocketApi {
  wsState?(s: "open" | "closed"): void;
  wsMessage?(b64: string): void;
}

export interface RoomOptions {
  canvasId: string;
  kind: "personal" | "shared";
  connect: SocketFactory;
  /** A document update from the server (base64): keep it with the board. */
  onRemoteUpdate(b64: string): void;
  onStatus(s: RoomStatus): void;
}

export function statusMode(kind: RoomOptions["kind"], synced: boolean): StatusMode {
  if (kind === "shared") return synced ? "shared-live" : "shared-offline";
  return synced ? "personal-synced" : "local";
}

export function createRoom(o: RoomOptions, page: () => PageSocketApi | null, pendingAtStart = 0) {
  let socket: RoomSocket | null = null;
  let open = false;
  let synced = false;
  let pending = pendingAtStart;
  let gone: number | null = null;
  let refused: string | null = null;
  /** 429s in a row, and the earliest time the next connect may go. */
  let busy = 0;
  let notBefore = 0;
  let later: ReturnType<typeof setTimeout> | null = null;

  const status = (): RoomStatus => ({ mode: statusMode(o.kind, synced), pending: synced ? 0 : pending, synced, gone, refused });
  const tell = () => o.onStatus(status());

  function drop() {
    if (later !== null) clearTimeout(later);
    later = null;
    socket?.close();
    socket = null;
    open = false;
    synced = false;
  }

  function received(s: RoomSocket, b64: string) {
    if (s !== socket) return;
    const info = readFrame(fromB64(b64));
    for (const u of info.updates) o.onRemoteUpdate(toB64(u));
    page()?.wsMessage?.(b64);
    if (info.step2 && !synced) {
      synced = true;
      pending = 0;
      busy = 0;
      notBefore = 0;
      tell();
    }
  }

  function closed(s: RoomSocket, code: number, reason: string) {
    if (s !== socket) return;
    socket = null;
    open = false;
    synced = false;
    if (TERMINAL.has(code)) gone = code;
    else if (REFUSED_CLOSE.has(code)) refused = reason || (code === 1007 ? "invalid message" : "room_update_unsupported");
    else if (code === TOO_MANY) {
      const ms = RETRY_LADDER_MS[Math.min(busy, RETRY_LADDER_MS.length - 1)];
      busy++;
      notBefore = Date.now() + ms + Math.round(Math.random() * ms * 0.1);
    }
    page()?.wsState?.("closed");
    tell();
  }

  // A new bridge socket needs a fresh server socket (and the server's sync step 1 again). The page's provider
  // retries on its own backoff; a shut room never answers it, and a 429 makes it wait for the server's ladder.
  function wsOpen() {
    drop();
    if (gone !== null || refused !== null) return;
    const ahead = notBefore - Date.now();
    if (ahead > 0) {
      later = setTimeout(() => {
        later = null;
        connectNow();
      }, ahead);
      return;
    }
    connectNow();
  }

  function connectNow() {
    const s: RoomSocket = o.connect(o.canvasId, {
      open: () => {
        if (s !== socket) return;
        open = true;
        page()?.wsState?.("open");
      },
      message: (b64) => received(s, b64),
      closed: (code, reason) => closed(s, code, reason),
    });
    socket = s;
  }

  return {
    wsOpen,
    /** A frame from the page's provider. */
    send(b64: string) {
      if (open) socket?.send(b64);
    },
    wsClose() {
      drop();
      tell();
    },
    /** The page changed the board: counts as pending until the next sync. */
    localUpdate() {
      if (synced) return;
      pending++;
      tell();
    },
    status,
    dispose: drop,
  };
}

export type Room = ReturnType<typeof createRoom>;
