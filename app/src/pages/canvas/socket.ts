// The window's end of a canvas room (src-tauri/src/canvas_ws.rs): Rust holds the WebSocket and the
// key; this sends and hears base64 y-websocket frames by socket id, in order.

import { asConnectError } from "../../omega/connect";

export interface SocketHandlers {
  open(): void;
  message(b64: string): void;
  closed(code: number, reason: string): void;
}

export interface RoomSocket {
  send(b64: string): void;
  close(): void;
}

/** Opens a socket to one canvas's room; handlers hear it until `closed`. */
export type SocketFactory = (canvasId: string, h: SocketHandlers) => RoomSocket;

export interface WsEvent {
  socket: string;
  kind: "open" | "message" | "closed";
  b64?: string;
  code?: number;
  reason?: string;
}

const live = new Map<string, SocketHandlers>();
let listening: Promise<unknown> | null = null;

/** One `canvas_ws` event to its socket's handlers. */
export function dispatch(ev: WsEvent) {
  const h = live.get(ev.socket);
  if (!h) return;
  if (ev.kind === "open") h.open();
  else if (ev.kind === "message") {
    if (ev.b64) h.message(ev.b64);
  } else {
    live.delete(ev.socket);
    h.closed(ev.code ?? 1006, ev.reason ?? "");
  }
}

function listenOnce(): Promise<unknown> {
  listening ??= import("@tauri-apps/api/event").then(({ listen }) => listen<WsEvent>("canvas_ws", (e) => dispatch(e.payload)));
  listening.catch(() => (listening = null));
  return listening;
}

type Invoke = (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
const tauriInvoke: Invoke = (cmd, args) => import("@tauri-apps/api/core").then(({ invoke }) => invoke(cmd, args));

let seq = 0;

/** Frames queue while a send is in flight and go together next, so they reach Rust in order. */
export function createSender(socket: string, invoke: Invoke, ready: Promise<unknown>) {
  let queue: string[] = [];
  let busy: Promise<unknown> = ready;
  let waiting = false;
  return (b64: string) => {
    queue.push(b64);
    if (waiting) return;
    waiting = true;
    busy = busy.then(() => {
      const frames = queue;
      queue = [];
      waiting = false;
      return invoke("canvas_ws_send", { socket, frames }).catch(() => {});
    });
  };
}

/** The desktop socket factory. */
export function tauriSocket(invoke: Invoke = tauriInvoke): SocketFactory {
  return (canvasId, h) => {
    const socket = `cs${Date.now().toString(36)}${(++seq).toString(36)}`;
    live.set(socket, h);
    const opened = listenOnce().then(() => invoke("canvas_ws_open", { socket, canvas: canvasId }));
    opened.catch((e) => live.delete(socket) && h.closed(1006, asConnectError(e).message));
    const send = createSender(socket, invoke, opened.catch(() => {}));
    let closed = false;
    return {
      send: (b64) => !closed && send(b64),
      close: () => {
        if (closed) return;
        closed = true;
        live.delete(socket);
        void opened.then(() => invoke("canvas_ws_close", { socket })).catch(() => {});
      },
    };
  };
}
