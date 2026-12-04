// Sockets for the ChangeWatch stream, one per way this window reaches Omegastar:
// - desktop: Rust holds the WebSocket and the sign-in's Bearer (src-tauri/src/changewatch_ws.rs),
//   the window hears `changewatch_ws` events, as the canvas rooms do;
// - the web build (/app/): the browser's WebSocket on this origin, signed in by the SSO cookie;
// - `npm run dev:web`: the browser's WebSocket through the Vite proxy (/os-api, dev key added there);
// - the devbox's dev proxy (no WebSocket): GET /changewatch?after= polled, framed like the socket.

import { isDesktop } from "../index";
import { asConnectError, devProxy } from "../connect";
import { data } from "../data";
import { isWebDeploy } from "../platform";
import { isDemoMode } from "../../demo/mode";
import type { CwConnect, CwSocket, CwSocketHandlers } from "./stream";
import { listQuery, parsePage, type SubscribeFrame } from "./types";

export const WS_PATH = "/api/v1/changewatch/ws";
export const DEV_WS_PATH = "/os-api/changewatch/ws";

/** ws(s)://this host + path. */
export function sameOriginWs(path: string, loc: Pick<Location, "protocol" | "host"> = location): string {
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}${path}`;
}

// ---------- the browser's WebSocket ----------

type WsCtor = new (url: string) => WebSocket;

export function browserConnect(url: string, Ctor: WsCtor = WebSocket): CwConnect {
  return (h) => {
    let done = false;
    const end = (code: number, reason: string) => {
      if (done) return;
      done = true;
      h.closed(code, reason);
    };
    let ws: WebSocket;
    try {
      ws = new Ctor(url);
    } catch (e) {
      queueMicrotask(() => end(1006, e instanceof Error ? e.message : String(e)));
      return { send() {}, close() {} };
    }
    ws.onopen = () => !done && h.open();
    ws.onmessage = (ev) => !done && typeof ev.data === "string" && h.message(ev.data);
    ws.onclose = (ev) => end(ev.code || 1006, ev.reason || (ev.code === 1006 || !ev.code ? "the connection dropped" : ""));
    ws.onerror = () => {
      /* onclose follows with the code */
    };
    return {
      send: (t) => ws.readyState === 1 && ws.send(t),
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

// ---------- desktop: Rust's socket ----------

export interface CwWsEvent {
  socket: string;
  kind: "open" | "message" | "closed";
  text?: string;
  code?: number;
  reason?: string;
}

type Invoke = (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
const tauriInvoke: Invoke = (cmd, args) => import("@tauri-apps/api/core").then(({ invoke }) => invoke(cmd, args));

const live = new Map<string, CwSocketHandlers>();
let listening: Promise<unknown> | null = null;
let ids = 0;

/** One `changewatch_ws` event to its socket's handlers. */
export function dispatchCw(ev: CwWsEvent) {
  const h = live.get(ev.socket);
  if (!h) return;
  if (ev.kind === "open") h.open();
  else if (ev.kind === "message") {
    if (typeof ev.text === "string") h.message(ev.text);
  } else {
    live.delete(ev.socket);
    h.closed(ev.code ?? 1006, ev.reason ?? "");
  }
}

function listenOnce(): Promise<unknown> {
  listening ??= import("@tauri-apps/api/event").then(({ listen }) => listen<CwWsEvent>("changewatch_ws", (e) => dispatchCw(e.payload)));
  listening.catch(() => (listening = null));
  return listening;
}

export function tauriConnect(invoke: Invoke = tauriInvoke, listen: () => Promise<unknown> = listenOnce): CwConnect {
  return (h) => {
    const socket = `cw${Date.now().toString(36)}${(++ids).toString(36)}`;
    live.set(socket, h);
    const opened = listen().then(() => invoke("changewatch_ws_open", { socket }));
    opened.catch((e) => {
      if (live.delete(socket)) h.closed(1006, asConnectError(e).message);
    });
    let queue: string[] = [];
    let busy: Promise<unknown> = opened.catch(() => {});
    let closed = false;
    const sock: CwSocket = {
      send: (text) => {
        if (closed) return;
        queue.push(text);
        if (queue.length > 1) return;
        busy = busy.then(() => {
          const frames = queue;
          queue = [];
          return invoke("changewatch_ws_send", { socket, frames }).catch(() => {});
        });
      },
      close: () => {
        if (closed) return;
        closed = true;
        live.delete(socket);
        void opened.then(() => invoke("changewatch_ws_close", { socket })).catch(() => {});
      },
    };
    return sock;
  };
}

// ---------- REST polling (the dev proxy has no WebSocket) ----------

export interface PollOpts {
  /** GET /changewatch with these params; the parsed JSON. */
  get?: (q: Record<string, string | number>) => Promise<unknown>;
  intervalMs?: number;
}

const restGet = (q: Record<string, string | number>) => data.query("/changewatch", q, { networkOnly: true });

/** Speaks the socket protocol over GET /changewatch: backfill newest-first, then after=<seq> every interval. */
export function pollConnect(opts: PollOpts = {}): CwConnect {
  const get = opts.get ?? restGet;
  const every = opts.intervalMs ?? 1500;
  return (h) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let done = false;
    let last: number | null = null;
    let sub: SubscribeFrame | null = null;
    const fail = (e: unknown) => {
      if (done) return;
      done = true;
      const err = asConnectError(e);
      const status = (e as { status?: number })?.status ?? err.status;
      h.closed(status ? 4000 + Math.min(999, status) : 1006, err.message);
    };
    const emit = (frame: unknown) => !done && h.message(JSON.stringify(frame));
    const tick = async () => {
      if (done || !sub) return;
      try {
        if (last === null) {
          const p = parsePage(await get(listQuery({ ...sub.filters, limit: Math.max(1, sub.backfill || 50) })));
          emit({ type: "hello", head: p.head });
          last = p.items.reduce((m, e) => Math.max(m, e.seq), p.head);
          emit({ type: "events", items: [...p.items].sort((a, b) => a.seq - b.seq) });
        } else {
          const p = parsePage(await get(listQuery({ ...sub.filters, after: last, limit: 500 })));
          const from = last;
          last = p.items.reduce((m, e) => Math.max(m, e.seq), Math.max(last, p.cursor ?? last));
          if (p.items.length) emit({ type: "events", items: p.items });
          if (p.more && last > from) return void (timer = setTimeout(tick, 0));
        }
      } catch (e) {
        return fail(e);
      }
      timer = setTimeout(tick, every);
    };
    queueMicrotask(() => !done && h.open());
    return {
      send: (text) => {
        try {
          const f = JSON.parse(text) as SubscribeFrame;
          if (f.type !== "subscribe") return;
          sub = f;
          last = f.after;
          if (timer) clearTimeout(timer);
          if (f.after !== null) emit({ type: "hello", head: f.after });
          void tick();
        } catch {
          /* not a frame */
        }
      },
      close: () => {
        done = true;
        if (timer) clearTimeout(timer);
      },
    };
  };
}

// ---------- which one ----------

export type TransportKind = "desktop" | "web" | "dev" | "poll";

export function transportKind(): TransportKind {
  // The offline demo has no server: Activity polls the demo backend's GET /changewatch.
  if (isDemoMode()) return "poll";
  if (isDesktop) return "desktop";
  if (devProxy()) return "poll";
  return isWebDeploy ? "web" : "dev";
}

/** The socket for this window. */
export function liveConnect(kind: TransportKind = transportKind()): CwConnect {
  switch (kind) {
    case "desktop":
      return tauriConnect();
    case "poll":
      return pollConnect();
    case "web":
      return browserConnect(sameOriginWs(WS_PATH));
    case "dev":
      return browserConnect(sameOriginWs(DEV_WS_PATH));
  }
}
