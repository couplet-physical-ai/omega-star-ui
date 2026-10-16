// The ChangeWatch stream: one subscription to /api/v1/changewatch/ws over any socket (the
// browser's WebSocket, Rust's on desktop, the REST poller, a test fake), resumed by seq so a dropped
// connection never loses or repeats an event. Protocol (./types.ts):
//   → {type:"subscribe", after, filters, backfill}
//   ← {type:"hello", head} · {type:"events", items:[oldest first]} · {type:"ping"} · {type:"reset", head}
// On a close it reconnects with backoff and subscribes with after = the last seq it handed out.

import type { ChangeEvent, ChangeFilters, ServerFrame, SubscribeFrame } from "./types";
import { parseFrame, wireFilters } from "./types";

export interface CwSocketHandlers {
  open(): void;
  message(text: string): void;
  closed(code: number, reason: string): void;
}

export interface CwSocket {
  send(text: string): void;
  close(): void;
}

/** Opens one socket; its handlers hear it until `closed` (called once). */
export type CwConnect = (h: CwSocketHandlers) => CwSocket;

export type StreamStatus = "idle" | "connecting" | "live" | "reconnecting" | "offline" | "unauthorized" | "unavailable";

export interface StreamState {
  status: StreamStatus;
  /** The server's head at the last hello / reset. */
  head: number | null;
  /** The newest seq handed to the sink: the resume cursor. */
  lastSeq: number | null;
  /** Failed connects in a row. */
  attempts: number;
  /** Why the last connection ended, in words. */
  error: string | null;
  /** When the next connect is due (ms epoch) while waiting to retry. */
  retryAt: number | null;
  /** Events delivered since start. */
  delivered: number;
}

export interface StreamSink {
  /** New events, oldest first, never one handed out before. `backfill`: history from a fresh subscribe (not live). */
  events(items: ChangeEvent[], info: { backfill: boolean }): void;
  /** The server can't resume (too far behind) or the filters changed: what follows doesn't continue what came before. */
  reset?(head: number, why: "behind" | "filters"): void;
  state?(s: StreamState): void;
}

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(t: unknown): void;
}

export interface StreamOpts {
  connect: CwConnect;
  sink: StreamSink;
  /** History to ask for on a fresh subscribe (default 200). */
  backfill?: number;
  filters?: ChangeFilters;
  /** Resume after this seq instead of backfilling. */
  after?: number | null;
  clock?: Clock;
  /** ms before reconnect attempt n (1-based). */
  backoff?: (attempt: number) => number;
  /** No frame for this long (pings come every 20 s) and the socket is presumed dead (default 50 s). */
  staleMs?: number;
}

const realClock: Clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

/** 300 ms, 600 ms, 1.2 s … capped at 15 s, with up to 250 ms of jitter. */
export const defaultBackoff = (n: number) => Math.min(15_000, 300 * 2 ** Math.max(0, n - 1)) + Math.floor(Math.random() * 250);

/** Close codes Rust uses for a refused upgrade: 4000 + the HTTP status. */
const UNAUTHORIZED = new Set([4401, 4403]);
const UNAVAILABLE = 4404;
const UNAVAILABLE_RETRY_MS = 30_000;
const OFFLINE_AFTER = 4;

export class ChangeStream {
  private o: Required<Omit<StreamOpts, "after" | "filters">> & { filters: ChangeFilters };
  private sock: CwSocket | null = null;
  private gen = 0;
  private opened = false;
  private stopped = true;
  private retryTimer: unknown = null;
  private staleTimer: unknown = null;
  /** Fresh subscribe (no cursor): items up to the hello head are backfill. */
  private fromScratch = false;
  private helloHead: number | null = null;
  private st: StreamState = { status: "idle", head: null, lastSeq: null, attempts: 0, error: null, retryAt: null, delivered: 0 };

  constructor(opts: StreamOpts) {
    this.o = {
      connect: opts.connect,
      sink: opts.sink,
      backfill: opts.backfill ?? 200,
      filters: opts.filters ?? {},
      clock: opts.clock ?? realClock,
      backoff: opts.backoff ?? defaultBackoff,
      staleMs: opts.staleMs ?? 50_000,
    };
    this.st.lastSeq = opts.after ?? null;
  }

  get state(): StreamState {
    return this.st;
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.gen++;
    this.o.clock.clearTimeout(this.retryTimer);
    this.o.clock.clearTimeout(this.staleTimer);
    this.retryTimer = this.staleTimer = null;
    const s = this.sock;
    this.sock = null;
    this.opened = false;
    s?.close();
    this.set({ status: "idle", retryAt: null });
  }

  /** Reconnect now (a Retry button, coming back online). */
  retry() {
    if (this.stopped) return this.start();
    this.o.clock.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.drop("retry");
    this.connect();
  }

  /** New server-side filters: history again from scratch with them (the sink hears a reset). */
  setFilters(f: ChangeFilters) {
    this.o.filters = f;
    this.st.lastSeq = null;
    this.o.sink.reset?.(this.st.head ?? 0, "filters");
    if (this.sock && this.opened) this.subscribe();
  }

  private set(p: Partial<StreamState>) {
    this.st = { ...this.st, ...p };
    this.o.sink.state?.(this.st);
  }

  private connect() {
    const gen = ++this.gen;
    this.opened = false;
    this.set({ status: this.st.attempts > 0 ? (this.st.attempts >= OFFLINE_AFTER ? "offline" : "reconnecting") : "connecting", retryAt: null });
    const mine = () => gen === this.gen && !this.stopped;
    try {
      this.sock = this.o.connect({
        open: () => mine() && this.onOpen(),
        message: (t) => mine() && this.onMessage(t),
        closed: (code, reason) => mine() && this.onClosed(code, reason),
      });
    } catch (e) {
      this.onClosed(1006, e instanceof Error ? e.message : String(e));
    }
  }

  /** Forget the current socket without hearing its close. */
  private drop(_why: string) {
    this.gen++;
    const s = this.sock;
    this.sock = null;
    this.opened = false;
    this.o.clock.clearTimeout(this.staleTimer);
    s?.close();
  }

  private onOpen() {
    this.opened = true;
    this.subscribe();
    this.touch();
  }

  private subscribe() {
    const after = this.st.lastSeq;
    this.fromScratch = after === null;
    this.helloHead = null;
    const frame: SubscribeFrame = { type: "subscribe", after, filters: wireFilters(this.o.filters), backfill: this.o.backfill };
    this.sock?.send(JSON.stringify(frame));
  }

  /** Any frame proves the socket alive; silence past staleMs reconnects. */
  private touch() {
    this.o.clock.clearTimeout(this.staleTimer);
    const gen = this.gen;
    this.staleTimer = this.o.clock.setTimeout(() => {
      if (gen !== this.gen || this.stopped) return;
      this.drop("stale");
      this.onClosed(1006, "no word from the server for " + Math.round(this.o.staleMs / 1000) + " s");
    }, this.o.staleMs);
  }

  private onMessage(text: string) {
    this.touch();
    const f = parseFrame(text);
    if (f) this.onFrame(f);
  }

  private onFrame(f: ServerFrame) {
    switch (f.type) {
      case "hello":
        this.helloHead = f.head;
        return this.set({ status: "live", head: f.head, attempts: 0, error: null });
      case "events":
        return this.deliver(f.items);
      case "reset":
        this.st.lastSeq = null;
        this.set({ head: f.head });
        this.o.sink.reset?.(f.head, "behind");
        return this.subscribe();
      case "error":
        return this.refuse(f.code, f.message);
      case "ping":
        return;
    }
  }

  private refuse(code: string, message: string) {
    const auth = code === "unauthorized" || code === "forbidden";
    this.drop("error");
    if (auth) return this.set({ status: "unauthorized", error: message });
    this.onClosed(1011, message);
  }

  private deliver(items: ChangeEvent[]) {
    const last = this.st.lastSeq;
    const seen = new Set<number>();
    const fresh = items
      .filter((e) => (last === null || e.seq > last) && !seen.has(e.seq) && (seen.add(e.seq), true))
      .sort((a, b) => a.seq - b.seq);
    if (this.st.status !== "live") this.set({ status: "live", attempts: 0, error: null });
    if (!fresh.length) return;
    const top = fresh[fresh.length - 1].seq;
    const head = Math.max(this.st.head ?? 0, top);
    const hh = this.helloHead;
    const backfill = this.fromScratch && hh !== null ? fresh.filter((e) => e.seq <= hh) : [];
    const live = backfill.length ? fresh.slice(backfill.length) : fresh;
    this.st = { ...this.st, lastSeq: top, head, delivered: this.st.delivered + fresh.length };
    if (backfill.length) this.o.sink.events(backfill, { backfill: true });
    if (live.length) this.o.sink.events(live, { backfill: false });
    this.o.sink.state?.(this.st);
  }

  private onClosed(code: number, reason: string) {
    this.sock = null;
    this.opened = false;
    this.o.clock.clearTimeout(this.staleTimer);
    if (this.stopped) return;
    const error = reason || `closed (${code})`;
    if (UNAUTHORIZED.has(code)) return this.set({ status: "unauthorized", error });
    const attempts = this.st.attempts + 1;
    const wait = code === UNAVAILABLE ? UNAVAILABLE_RETRY_MS : this.o.backoff(attempts);
    const status: StreamStatus = code === UNAVAILABLE ? "unavailable" : attempts >= OFFLINE_AFTER ? "offline" : "reconnecting";
    this.set({ status, attempts, error, retryAt: this.o.clock.now() + wait });
    this.retryTimer = this.o.clock.setTimeout(() => {
      this.retryTimer = null;
      if (!this.stopped) this.connect();
    }, wait);
  }
}
