// How Docs reaches Omegastar, one way per window: the web build (/app/) on its own origin with the SSO cookie, the
// desktop app through Rust (the keychain key never reaches the window), `npm run dev:web` through the Vite proxy.
// REST goes through omega/connect `request`; the page socket and the event stream have their own paths here.

import { isDesktop } from "../../omega";
import { asConnectError, ConnectError, devProxy, failure, request, type Method, type Reply } from "../../omega/connect";
import { isWebDeploy } from "../../omega/platform";
import type { Attachment } from "./types";

export const API = "/api/v1/docs";

export interface SocketHandlers {
  open(): void;
  message(frame: Uint8Array): void;
  closed(code: number, reason: string): void;
}

export interface RoomSocket {
  send(frame: Uint8Array): void;
  close(): void;
}

/** Opens the live socket of one page (GET /pages/{id}/live, the y-websocket protocol). */
export type SocketFactory = (pageId: string, h: SocketHandlers) => RoomSocket;

export interface StreamHandlers {
  open(): void;
  event(type: string, data: string, id: string | null): void;
  closed(code: number, reason: string): void;
}

/** Opens GET /events (SSE); returns close. */
export type StreamFactory = (h: StreamHandlers, lastId: string | null) => () => void;

export interface UploadMeta {
  name: string;
  type: string;
}

export interface DocsTransport {
  /** `path` is under /api/v1/docs ("/spaces"); resolves the JSON answer, rejects with a ConnectError. */
  request<T>(method: Method, path: string, body?: unknown): Promise<T>;
  /** Attaches the bytes to the page (POST /pages/{id}/attachments, raw body). */
  upload(page: string, bytes: Uint8Array, meta: UploadMeta): Promise<Attachment>;
  socket: SocketFactory;
  stream: StreamFactory;
  /** Which way this window talks (for status and tests). */
  kind: "desktop" | "web" | "dev" | "fake";
}

// ---------- the browser's own WebSocket and EventSource ----------

export function sameOriginWs(path: string, loc: Pick<Location, "protocol" | "host"> = location): string {
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}${path}`;
}

type WsCtor = new (url: string) => WebSocket;

export function browserSocket(base: string, Ctor: WsCtor = WebSocket): SocketFactory {
  return (pageId, h) => {
    let done = false;
    const end = (code: number, reason: string) => {
      if (done) return;
      done = true;
      h.closed(code, reason);
    };
    let ws: WebSocket;
    try {
      ws = new Ctor(sameOriginWs(`${base}/pages/${encodeURIComponent(pageId)}/live?ack=1`));
      ws.binaryType = "arraybuffer";
    } catch (e) {
      queueMicrotask(() => end(1006, e instanceof Error ? e.message : String(e)));
      return { send() {}, close() {} };
    }
    ws.onopen = () => !done && h.open();
    ws.onmessage = (ev) => !done && ev.data instanceof ArrayBuffer && h.message(new Uint8Array(ev.data));
    ws.onclose = (ev) => end(ev.code || 1006, ev.reason || "the connection dropped");
    ws.onerror = () => {
      /* onclose follows with the code */
    };
    return {
      send: (f) => ws.readyState === 1 && ws.send(f as Uint8Array<ArrayBuffer>),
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

type EsCtor = new (url: string, init?: EventSourceInit) => EventSource;

/** The event types the server sends (EventSource hears only named types it listens for, plus "message"). */
export const EVENT_TYPES = ["message", "ready", "docs", "resync"] as const;

export function browserStream(base: string, Ctor: EsCtor | undefined = typeof EventSource === "undefined" ? undefined : EventSource): StreamFactory {
  return (h) => {
    if (!Ctor) {
      queueMicrotask(() => h.closed(0, "no EventSource here"));
      return () => {};
    }
    // No replay (API.md §3): after a reconnect the server says `ready` and Docs refetches what it shows.
    const es = new Ctor(`${base}/events`, { withCredentials: true });
    let done = false;
    es.onopen = () => !done && h.open();
    const on = (ev: MessageEvent) => !done && h.event(ev.type, typeof ev.data === "string" ? ev.data : "", ev.lastEventId || null);
    for (const t of EVENT_TYPES) es.addEventListener(t, on as EventListener);
    es.onerror = () => {
      if (done || es.readyState !== 2) return; // 0 = reconnecting by itself
      done = true;
      h.closed(1006, "the event stream dropped");
    };
    return () => {
      done = true;
      es.close();
    };
  };
}

// ---------- desktop: Rust holds the socket and the stream (src-tauri docs_ws.rs, docs_events.rs) ----------

type Invoke = (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
const tauriInvoke: Invoke = (cmd, args) => import("@tauri-apps/api/core").then(({ invoke }) => invoke(cmd, args));

export const toB64 = (u: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromB64 = (b: string): Uint8Array => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));

interface WsEvent {
  socket: string;
  kind: "open" | "message" | "closed";
  b64?: string;
  code?: number;
  reason?: string;
}

const sockets = new Map<string, SocketHandlers>();
let wsListening: Promise<unknown> | null = null;

export function dispatchWs(ev: WsEvent) {
  const h = sockets.get(ev.socket);
  if (!h) return;
  if (ev.kind === "open") h.open();
  else if (ev.kind === "message") ev.b64 && h.message(fromB64(ev.b64));
  else {
    sockets.delete(ev.socket);
    h.closed(ev.code ?? 1006, ev.reason ?? "");
  }
}

function listen<T>(event: string, fn: (p: T) => void): Promise<unknown> {
  return import("@tauri-apps/api/event").then(({ listen }) => listen<T>(event, (e) => fn(e.payload)));
}

let seq = 0;
const newId = (p: string) => `${p}${Date.now().toString(36)}${(++seq).toString(36)}`;

/** Frames queue while a send is in flight and go together next, so they reach Rust in order; `drained` waits for them. */
function sender(socket: string, invoke: Invoke, ready: Promise<unknown>) {
  let queue: string[] = [];
  let busy = ready;
  let waiting = false;
  const send = (b64: string) => {
    queue.push(b64);
    if (waiting) return;
    waiting = true;
    busy = busy.then(() => {
      const frames = queue;
      queue = [];
      waiting = false;
      return invoke("docs_ws_send", { socket, frames }).catch(() => {});
    });
  };
  return { send, drained: () => busy };
}

export function tauriSocket(invoke: Invoke = tauriInvoke): SocketFactory {
  return (pageId, h) => {
    const socket = newId("ds");
    sockets.set(socket, h);
    wsListening ??= listen<WsEvent>("docs_ws", dispatchWs).catch((e) => ((wsListening = null), Promise.reject(e)));
    const opened = wsListening.then(() => invoke("docs_ws_open", { socket, page: pageId }));
    opened.catch((e) => sockets.delete(socket) && h.closed(1006, asConnectError(e).message));
    const out = sender(socket, invoke, opened.catch(() => {}));
    let closed = false;
    return {
      send: (f) => !closed && out.send(toB64(f)),
      close: () => {
        if (closed) return;
        closed = true;
        sockets.delete(socket);
        // Frames already handed over go out before the close.
        void opened.then(() => out.drained()).then(() => invoke("docs_ws_close", { socket })).catch(() => {});
      },
    };
  };
}

interface StreamEvent {
  stream: string;
  kind: "open" | "event" | "closed";
  event?: string;
  data?: string;
  id?: string;
  code?: number;
  reason?: string;
}

const streams = new Map<string, StreamHandlers>();
let esListening: Promise<unknown> | null = null;

export function dispatchStream(ev: StreamEvent) {
  const h = streams.get(ev.stream);
  if (!h) return;
  if (ev.kind === "open") h.open();
  else if (ev.kind === "event") h.event(ev.event || "message", ev.data ?? "", ev.id ?? null);
  else {
    streams.delete(ev.stream);
    h.closed(ev.code ?? 1006, ev.reason ?? "");
  }
}

export function tauriStream(invoke: Invoke = tauriInvoke): StreamFactory {
  return (h, lastId) => {
    const stream = newId("de");
    streams.set(stream, h);
    esListening ??= listen<StreamEvent>("docs_events", dispatchStream).catch((e) => ((esListening = null), Promise.reject(e)));
    const opened = esListening.then(() => invoke("docs_events_open", { stream, lastId }));
    opened.catch((e) => streams.delete(stream) && h.closed(0, asConnectError(e).message));
    return () => {
      streams.delete(stream);
      void opened.then(() => invoke("docs_events_close", { stream })).catch(() => {});
    };
  };
}

// ---------- which one ----------

/** Paths starting `__root__` are Omega Star routes outside /docs (records search for entity links). */
export const ROOT = "__root__";

function restRequest<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const full = path.startsWith(ROOT) ? path.slice(ROOT.length) : `${API}${path}`;
  return request("omegastar", method, full, body).then((r) => r.body as T);
}

/** 64 MiB over a VPN takes a while; JSON calls keep their 20 s. */
const UPLOAD_MS = 180_000;
const fileName = (name: string) => encodeURIComponent(name.slice(0, 255) || "file");

/** Browser builds: the raw bytes on this origin (`base` = /api/v1/docs, or the dev server's /os-api/docs). */
export function fetchUpload(base: string, f: typeof fetch = (u, i) => fetch(u, i)): DocsTransport["upload"] {
  return async (page, bytes, meta) => {
    const t0 = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), UPLOAD_MS);
    try {
      const headers = { Accept: "application/json", "Content-Type": meta.type || "application/octet-stream", "X-Filename": fileName(meta.name) };
      const res = await f(`${base}/pages/${encodeURIComponent(page)}/attachments`, { method: "POST", headers, body: bytes as BodyInit, credentials: "same-origin", signal: ctl.signal });
      const text = await res.text().catch(() => "");
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        /* not JSON */
      }
      if (!res.ok) throw failure(res.status, body, Date.now() - t0, "POST");
      return body as Attachment;
    } catch (e) {
      if (e instanceof ConnectError) throw e;
      throw new ConnectError({ code: ctl.signal.aborted ? "timeout" : "network", message: "The file didn't upload", hint: "Check your connection, then try again.", ms: Date.now() - t0 });
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Desktop: Rust sends the bytes with the keychain key (connections.rs docs_attachment_upload). */
export function tauriUpload(): DocsTransport["upload"] {
  return async (page, bytes, meta) => {
    const { invoke } = await import("@tauri-apps/api/core");
    const headers = { "x-page-id": page, "x-content-type": meta.type || "application/octet-stream", "x-filename": fileName(meta.name) };
    try {
      return ((await invoke<Reply>("docs_attachment_upload", bytes, { headers })).body ?? null) as Attachment;
    } catch (e) {
      throw asConnectError(e);
    }
  };
}

/** The transport for this window. */
export function liveTransport(): DocsTransport {
  if (isDesktop) return { kind: "desktop", request: restRequest, upload: tauriUpload(), socket: tauriSocket(), stream: tauriStream() };
  const base = isWebDeploy || devProxy() ? API : "/os-api/docs";
  return { kind: isWebDeploy ? "web" : "dev", request: restRequest, upload: fetchUpload(base), socket: browserSocket(base), stream: browserStream(base) };
}
