// A board's live room. canvas.html's y-websocket provider talks through a bridge socket: it posts
// wsOpen / ws / wsClose, and the host answers with copperCanvas.wsState / wsMessage (Copper's host).

import { fromB64, readFrame, toB64 } from "./yframes";
import type { RoomSocket, SocketFactory } from "./socket";

/** Close codes after which the room stays shut: signed out, removed from the canvas, deleted. */
export const TERMINAL: ReadonlyMap<number, string> = new Map([
  [4401, "Omegastar refused the sign-in. Sign in again under Settings › Account."],
  [4403, "You are no longer a member of this canvas."],
  [4404, "This canvas was deleted, or you never had access to it."],
]);

export type StatusMode = "local" | "personal-synced" | "shared-live" | "shared-offline";

export interface RoomStatus {
  mode: StatusMode;
  /** Local changes not yet known to reach the server. */
  pending: number;
  synced: boolean;
  /** Set once the server shut the room for good (a TERMINAL code). */
  gone: number | null;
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

  const status = (): RoomStatus => ({ mode: statusMode(o.kind, synced), pending: synced ? 0 : pending, synced, gone });
  const tell = () => o.onStatus(status());

  function drop() {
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
      tell();
    }
  }

  function closed(s: RoomSocket, code: number) {
    if (s !== socket) return;
    socket = null;
    open = false;
    synced = false;
    if (TERMINAL.has(code)) gone = code;
    page()?.wsState?.("closed");
    tell();
  }

  // A new bridge socket needs a fresh server socket (and the server's sync step 1 again).
  function wsOpen() {
    drop();
    if (gone !== null) return;
    const s: RoomSocket = o.connect(o.canvasId, {
      open: () => {
        if (s !== socket) return;
        open = true;
        page()?.wsState?.("open");
      },
      message: (b64) => received(s, b64),
      closed: (code) => closed(s, code),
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
