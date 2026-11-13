// A page's live document: a Y.Doc kept on disk (y-indexeddb, so it opens instantly and takes edits offline) and
// synced with the page's room (GET /pages/{id}/live, the y-websocket protocol) over this window's socket: the
// browser's WebSocket on the web, the Rust relay on desktop. Reconnects with backoff; view and comment callers
// get a read-only room (the server drops their document updates) but still show up in presence.

import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import * as sync from "y-protocols/sync";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import type { RoomSocket, SocketFactory } from "./transport";

export const FRAGMENT = "default";

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const MSG_AUTH = 2;
const MSG_QUERY_AWARENESS = 3;

/**
 * Close codes after which the room stays shut until someone acts (API.md §9; the desktop relay maps a refused
 * upgrade to 4000+HTTP): 4401 waits for a new sign-in (retry()), 4403 and 4404 for good.
 */
export const TERMINAL: ReadonlyMap<number, string> = new Map([
  [4401, "Your sign-in ended. Sign in again to keep editing."],
  [4403, "You no longer have access to this page."],
  [4404, "This page was moved to the trash or deleted."],
]);
/** The viewer's level changed: refetch it, then rejoin at once. */
export const LEVEL_CHANGED = 4409;

export const RETRY_MS = [500, 1_000, 2_000, 4_000, 8_000, 15_000, 30_000];
/** A hidden page lets go of its room after this long (the 8 kept-mounted tabs don't hold 8 rooms). */
export const IDLE_HIDDEN_MS = 120_000;

export type LiveStatus = "connecting" | "live" | "offline" | "gone";

export interface LiveState {
  status: LiveStatus;
  /** The room's first full sync since this provider started. */
  synced: boolean;
  readOnly: boolean;
  /** Local edits the room hasn't confirmed (sent while offline, or since the last sync). */
  unsent: boolean;
  /** Set once the server shut the room for good (a TERMINAL code). */
  gone: number | null;
  /** Failed attempts since the last good connection. */
  attempt: number;
  /** Rejoining after a hidden tab let its room go: hold edits until the room's state is in (or the room fails). */
  resyncing: boolean;
}

export interface ProviderOptions {
  connect: SocketFactory;
  readOnly?: boolean;
  /** Timers (tests swap them). */
  /** 4409: the page's my_level changed (refetch the page; setReadOnly follows). */
  onLevelChanged?(): void;
  wait?(ms: number, fn: () => void): ReturnType<typeof setTimeout>;
  clear?(h: ReturnType<typeof setTimeout>): void;
  random?(): number;
}

export class LiveProvider {
  readonly awareness: Awareness;
  private socket: RoomSocket | null = null;
  private open = false;
  private handshake = { answered: false, received: false };
  private pending = new Set<() => void>();
  private state: LiveState;
  private fns = new Set<(s: LiveState) => void>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private wait: NonNullable<ProviderOptions["wait"]>;
  private clear: NonNullable<ProviderOptions["clear"]>;
  private random: () => number;

  constructor(
    readonly pageId: string,
    readonly doc: Y.Doc,
    private o: ProviderOptions,
  ) {
    this.awareness = new Awareness(doc);
    this.state = { status: "connecting", synced: false, readOnly: !!o.readOnly, unsent: false, gone: null, attempt: 0, resyncing: false };
    this.wait = o.wait ?? ((ms, fn) => setTimeout(fn, ms));
    this.clear = o.clear ?? ((h) => clearTimeout(h));
    this.random = o.random ?? Math.random;
    doc.on("update", this.onDocUpdate);
    this.awareness.on("update", this.onAwareness);
  }

  get current(): LiveState {
    return this.state;
  }

  onState(fn: (s: LiveState) => void): () => void {
    this.fns.add(fn);
    return () => void this.fns.delete(fn);
  }

  private set(p: Partial<LiveState>) {
    const next = { ...this.state, ...p };
    if (Object.keys(p).every((k) => next[k as keyof LiveState] === this.state[k as keyof LiveState])) return;
    this.state = next;
    for (const f of [...this.fns]) f(next);
  }

  setReadOnly(readOnly: boolean) {
    this.set({ readOnly });
  }

  connect() {
    this.stopped = false;
    if (this.socket || this.state.gone !== null) return;
    this.cancelRetry();
    this.set({ status: "connecting" });
    const s: RoomSocket = this.o.connect(this.pageId, {
      open: () => s === this.socket && this.opened(),
      message: (f) => s === this.socket && this.received(f),
      closed: (code, reason) => s === this.socket && this.closed(code, reason),
    });
    this.socket = s;
  }

  /** Close the room (it stays closed until connect()). */
  disconnect() {
    this.stopped = true;
    this.cancelRetry();
    this.drop();
    this.set({ status: this.state.gone !== null ? "gone" : "offline" });
  }

  /** The page was shown or hidden: a hidden page lets its room go after IDLE_HIDDEN_MS, a shown one rejoins. */
  setVisible(visible: boolean) {
    if (this.idleTimer) this.clear(this.idleTimer);
    this.idleTimer = null;
    if (visible) {
      if (!this.socket && this.state.gone === null) this.connect();
      return;
    }
    this.idleTimer = this.wait(IDLE_HIDDEN_MS, () => {
      this.idleTimer = null;
      void this.release();
    });
  }

  /**
   * Let the room go cleanly: local edits are already on disk (y-indexeddb writes each update); a sync round trip
   * proves the room has every frame sent before it, then the socket closes. Coming back resyncs before editing.
   */
  async release(timeoutMs = 10_000) {
    if (this.state.unsent || !this.open) {
      this.disconnect();
      this.set({ resyncing: this.state.synced });
      return;
    }
    await this.roundTrip(timeoutMs);
    if (this.stopped) return;
    this.disconnect();
    this.set({ resyncing: true });
  }

  /** Resolves when the room answers a SyncStep1 sent now (frames are ordered, so all earlier ones are in). */
  private roundTrip(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        this.pending.delete(done);
        resolve();
      };
      this.pending.add(done);
      this.wait(timeoutMs, done);
      const sent = this.send((e) => {
        encoding.writeVarUint(e, MSG_SYNC);
        sync.writeSyncStep1(e, this.doc);
      });
      if (!sent) done();
    });
  }

  /** After a new sign-in (4401) or by hand: forget a stop and join again. */
  retry() {
    if (this.state.gone === 4403 || this.state.gone === 4404) return;
    this.set({ gone: null, attempt: 0 });
    this.stopped = false;
    if (!this.socket) this.connect();
  }

  /** The network is back (window `online`) or the window came back: try now instead of waiting. */
  nudge() {
    if (this.stopped || this.socket || this.state.gone !== null) return;
    this.connect();
  }

  destroy() {
    this.disconnect();
    if (this.idleTimer) this.clear(this.idleTimer);
    this.doc.off("update", this.onDocUpdate);
    this.awareness.off("update", this.onAwareness);
    this.awareness.destroy();
    this.fns.clear();
  }

  // ---------- the protocol ----------

  private send(build: (e: encoding.Encoder) => void) {
    if (!this.open || !this.socket) return false;
    const e = encoding.createEncoder();
    build(e);
    this.socket.send(encoding.toUint8Array(e));
    return true;
  }

  private opened() {
    this.open = true;
    this.handshake = { answered: false, received: false };
    this.send((e) => {
      encoding.writeVarUint(e, MSG_SYNC);
      sync.writeSyncStep1(e, this.doc);
    });
    if (this.awareness.getLocalState() !== null) this.sendAwareness([this.doc.clientID]);
  }

  private received(frame: Uint8Array) {
    const d = decoding.createDecoder(frame);
    const type = decoding.readVarUint(d);
    if (type === MSG_SYNC) return this.receivedSync(d);
    if (type === MSG_AWARENESS) return applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(d), this);
    if (type === MSG_QUERY_AWARENESS) return this.sendAwareness([...this.awareness.getStates().keys()]);
    if (type === MSG_AUTH && decoding.readVarUint(d) === 0) this.set({ readOnly: true });
  }

  private receivedSync(d: decoding.Decoder) {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_SYNC);
    const kind = sync.readSyncMessage(d, e, this.doc, this);
    if (encoding.length(e) > 1) this.socket?.send(encoding.toUint8Array(e));
    // Live once both halves ran: we have the room's state, and it has ours (our reply to its step 1).
    if (kind === sync.messageYjsSyncStep1) this.handshake.answered = true;
    if (kind === sync.messageYjsSyncStep2) {
      this.handshake.received = true;
      for (const f of [...this.pending]) f();
    }
    if (this.handshake.answered && this.handshake.received && this.state.status !== "live")
      this.set({ status: "live", synced: true, unsent: false, attempt: 0, resyncing: false });
  }

  private closed(code: number, _reason: string) {
    this.socket = null;
    this.open = false;
    this.forgetOthers();
    if (TERMINAL.has(code)) {
      this.set({ status: "gone", gone: code });
      return;
    }
    this.set({ status: "offline", resyncing: false });
    if (code === LEVEL_CHANGED) {
      this.o.onLevelChanged?.();
      if (!this.stopped) this.connect();
      return;
    }
    if (!this.stopped) this.scheduleRetry();
  }

  private scheduleRetry() {
    const n = this.state.attempt;
    const ms = RETRY_MS[Math.min(n, RETRY_MS.length - 1)];
    this.set({ attempt: n + 1 });
    this.retryTimer = this.wait(ms + Math.round(this.random() * ms * 0.25), () => {
      this.retryTimer = null;
      if (!this.stopped) this.connect();
    });
  }

  private cancelRetry() {
    if (this.retryTimer) this.clear(this.retryTimer);
    this.retryTimer = null;
  }

  private drop() {
    const s = this.socket;
    this.socket = null;
    this.open = false;
    s?.close();
    this.forgetOthers();
  }

  /** Others' cursors go when the room does (they come back with the next sync). */
  private forgetOthers() {
    const others = [...this.awareness.getStates().keys()].filter((c) => c !== this.doc.clientID);
    if (others.length) removeAwarenessStates(this.awareness, others, this);
  }

  private sendAwareness(clients: number[]) {
    this.send((e) => {
      encoding.writeVarUint(e, MSG_AWARENESS);
      encoding.writeVarUint8Array(e, encodeAwarenessUpdate(this.awareness, clients));
    });
  }

  private onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this) return;
    // A read-only room drops document updates: keep them local (they never leave this window).
    if (this.state.readOnly) return;
    const sent = this.send((e) => {
      encoding.writeVarUint(e, MSG_SYNC);
      sync.writeUpdate(e, update);
    });
    if (!sent) this.set({ unsent: true });
  };

  private onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === this) return;
    this.sendAwareness([...added, ...updated, ...removed]);
  };
}

/** Whether the page's fragment holds anything (a restored local copy, or a synced room). */
export const hasContent = (doc: Y.Doc) => doc.getXmlFragment(FRAGMENT).length > 0;
