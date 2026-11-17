// The window's end of a canvas room. Desktop: Rust holds the WebSocket and the key (src-tauri/src/canvas_ws.rs)
// and this sends and hears base64 y-websocket frames by socket id, in order. Web: the browser's own
// WebSocket on this origin, signed in by the session cookie (server src/canvas/ws.rs), with the same frames.

import { isDesktop } from "../../omega";
import { asConnectError } from "../../omega/connect";
import { fromB64, toB64 } from "./yframes";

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

// ---------- the browser's own WebSocket (the web app) ----------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A canvas UUID or `personal` (canvas_ws.rs valid_canvas); nothing else reaches the URL. */
export const validCanvas = (id: string) => UUID.test(id) || id === "personal";

/** `/api/v1/canvases/{id}/ws`, the room's path on the server. */
export const roomPath = (canvasId: string) => `/api/v1/canvases/${canvasId}/ws`;

/** `wss://<this host>/api/v1/canvases/{id}/ws` (`ws://` on plain http). */
export function roomUrl(canvasId: string, loc: Pick<Location, "protocol" | "host"> = location): string {
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}${roomPath(canvasId)}`;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * A browser hides why an upgrade was refused (it reports 1006). The room's address fetched as a plain GET gets
 * the same answer the upgrade did, so this closes as the desktop relay does: 4000 + the status, the error code.
 * 400 means the upgrade itself would have gone through: the network failed, and that stays 1006.
 */
export async function refusal(canvasId: string, f: Fetch): Promise<[number, string] | null> {
  try {
    const res = await f(roomPath(canvasId), { method: "GET", headers: { Accept: "application/json" }, credentials: "same-origin", cache: "no-store" });
    if (res.ok || res.status === 400) return null;
    const body = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
    const code = typeof body?.error?.code === "string" ? body.error.code : `the server answered ${res.status}`;
    return [4000 + Math.min(res.status, 999), code];
  } catch {
    return null;
  }
}

type WsCtor = new (url: string) => WebSocket;

const browserFetch: Fetch = (url, init) => fetch(url, init);

/** The web app's socket factory: frames go out in order (queued until the socket opens). */
export function browserSocket(Ctor: WsCtor = WebSocket, f: Fetch = browserFetch, loc: Pick<Location, "protocol" | "host"> = location): SocketFactory {
  return (canvasId, h) => {
    let done = false;
    let opened = false;
    const end = (code: number, reason: string) => {
      if (done) return;
      done = true;
      h.closed(code, reason);
    };
    if (!validCanvas(canvasId)) {
      queueMicrotask(() => end(1006, "that isn't a canvas id"));
      return { send() {}, close: () => void (done = true) };
    }
    let ws: WebSocket;
    try {
      ws = new Ctor(roomUrl(canvasId, loc));
      ws.binaryType = "arraybuffer";
    } catch (e) {
      queueMicrotask(() => end(1006, e instanceof Error ? e.message : String(e)));
      return { send() {}, close: () => void (done = true) };
    }
    let queue: Uint8Array[] = [];
    ws.onopen = () => {
      if (done) return;
      opened = true;
      for (const frame of queue) ws.send(frame as Uint8Array<ArrayBuffer>);
      queue = [];
      h.open();
    };
    ws.onmessage = (ev) => !done && ev.data instanceof ArrayBuffer && h.message(toB64(new Uint8Array(ev.data)));
    ws.onclose = (ev) => {
      const code = ev.code || 1006;
      const reason = ev.reason || "the connection ended";
      if (opened || code !== 1006) return end(code, reason);
      void refusal(canvasId, f).then((r) => end(...(r ?? [code, reason])));
    };
    ws.onerror = () => {
      /* onclose follows with the code */
    };
    return {
      send: (b64) => {
        if (done) return;
        if (ws.readyState === 1) ws.send(fromB64(b64) as Uint8Array<ArrayBuffer>);
        else if (ws.readyState === 0) queue.push(fromB64(b64));
      },
      close: () => {
        if (done) return;
        done = true;
        try {
          ws.close(1000, "closed");
        } catch {
          /* already closing */
        }
      },
    };
  };
}

/** This window's way to a room: Rust in the desktop app, the browser's WebSocket elsewhere. */
export const roomSocket = (): SocketFactory => (isDesktop ? tauriSocket() : browserSocket());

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
