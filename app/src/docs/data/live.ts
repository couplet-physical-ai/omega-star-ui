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
import { BOUND_MS, QUIET_MS, covers, endClocks, merge, probeVector, vectorOf, type Saving, type Vector } from "./saved";
import type { ServerState } from "../editor/unsent";
import { BUSY_RETRY_MS, INVALID_UPDATE, LEVEL_CHANGED, REFUSED_RETRY_MS, REFUSED_UPDATE, TERMINAL, TOO_MANY, UPDATE_REFUSED } from "./liveCodes";
export { GONE_ASKED_404, LEVEL_CHANGED, TERMINAL } from "./liveCodes";

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** An update's delete set alone (its structs dropped): how a room's deletions are kept without its content. */
const deletesOnly = (u: Uint8Array) => Y.diffUpdate(u, Y.encodeStateVectorFromUpdate(u));
export const FRAGMENT = "default";

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const MSG_AUTH = 2;
const MSG_QUERY_AWARENESS = 3;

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
  /** The socket was refused before it opened and REST named the reason (a 404 there also hides "no access"). */
  goneAsked?: boolean;
  /** Failed attempts since the last good connection. */
  attempt: number;
  /** Rejoining after a hidden tab let its room go: hold edits until the room's state is in (or the room fails). */
  resyncing: boolean;
  /** This window's changes against what the room is known to hold (saved.ts). */
  saving?: Saving;
  /** The room refused this tab: the page is open in too many sockets (4429); retried on a long backoff. */
  busy?: boolean;
  /** The room refused an update (1008/1007) with this reason: read-only from then on, nothing more is sent. */
  refused?: string;
}

export interface ProviderOptions {
  connect: SocketFactory;
  readOnly?: boolean;
  /** 4409: re-read the page's level; resolves to "read-only now" (the room rejoins after it). */
  onLevelChanged?(): Promise<boolean | void> | void;
  /** A socket that never opened (a refused upgrade looks like 1006 in a browser): ask REST once what it was.
   *  Resolves to 4401/4403/4404, or null for a network problem. */
  probe?(): Promise<number | null>;
  /** Timers (tests swap them). */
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
  /** Read-only from the person's level (setReadOnly), the server's word (auth message), a 4409 not yet re-read. */
  private levelRO: boolean;
  private serverRO = false;
  /** Refused updates on this provider: each one starts the reconnect ladder higher (never reset by a join). */
  private refusals = 0;
  private refusedWhy: string | null = null;
  private hold = false;
  /** What the room is known to hold (null before its first step 1): only what it sent says so. */
  private serverSV: Vector | null = null;
  /** The room's frames since its last step 2 (whose delete set is the room's whole one), folded every 64. */
  private heard: Uint8Array[] = [];
  private heardDS: Uint8Array | null = null;
  private quietTimer: ReturnType<typeof setTimeout> | null = null;
  private boundTimer: ReturnType<typeof setTimeout> | null = null;
  private resynced = false;
  private wait: NonNullable<ProviderOptions["wait"]>;
  private clear: NonNullable<ProviderOptions["clear"]>;
  private random: () => number;

  constructor(
    readonly pageId: string,
    readonly doc: Y.Doc,
    private o: ProviderOptions,
  ) {
    this.awareness = new Awareness(doc);
    this.levelRO = !!o.readOnly;
    this.state = { status: "connecting", synced: false, readOnly: this.levelRO, unsent: false, gone: null, attempt: 0, resyncing: false };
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

  /** The person's level allows writing or not (a 4409 hold ends only when the provider re-read the level). */
  setReadOnly(readOnly: boolean) {
    const changed = readOnly !== this.levelRO;
    this.levelRO = readOnly;
    const before = this.state;
    this.lock();
    // A level change is news even when read-only already held (a 4409 hold): listeners act on the level.
    if (changed && this.state === before) for (const f of [...this.fns]) f(this.state);
  }

  /** Read-only because of the level (not a passing hold or a closed room). */
  get levelReadOnly(): boolean {
    return this.levelRO;
  }

  /** The room's state vector as far as this window knows it (null before the first sync). */
  serverStateVector(): Uint8Array | null {
    return this.serverSV ? Y.encodeStateVector(this.serverSV) : null;
  }

  /** The room's vector and delete set as far as this window knows them, for unsentChanges (null before a sync). */
  serverState(): ServerState | null {
    const stateVector = this.serverStateVector();
    if (!stateVector) return null;
    const update = this.deleteSet();
    return update ? { stateVector, update } : { stateVector };
  }

  private hear(body: Uint8Array, whole: boolean) {
    if (whole) [this.heard, this.heardDS] = [[], null];
    this.heard.push(body);
    if (this.heard.length > 64) [this.heardDS, this.heard] = [this.deleteSet(), []];
  }

  private deleteSet(): Uint8Array | null {
    const parts = [...(this.heardDS ? [this.heardDS] : []), ...this.heard.map(deletesOnly)];
    return parts.length ? Y.mergeUpdates(parts) : null;
  }

  private lock(p: Partial<LiveState> = {}) {
    const gone = p.gone !== undefined ? p.gone : this.state.gone;
    this.set({ ...p, readOnly: this.levelRO || this.serverRO || this.hold || this.refusedWhy !== null || gone !== null });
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
    this.stopSaveTimers();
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
    this.lock({ gone: null, attempt: 0 });
    this.stopped = false;
    if (!this.socket) this.connect();
  }

  /** The network is back (window `online`) or the window came back: try now instead of waiting. */
  nudge() {
    if (this.stopped || this.socket || this.state.gone !== null) return;
    this.connect();
  }

  /** Edits this window made that the room hasn't confirmed (typing paused or not, a resync, a refusal). */
  get unconfirmed(): boolean {
    const s = this.state.saving;
    return s === "pending" || s === "behind" || s === "lost";
  }

  private away: Record<string, unknown> | null = null;

  /** The window is going (pagehide): others stop seeing this person now, not when the room times them out. */
  leave() {
    const mine = this.awareness.getLocalState();
    if (!mine) return;
    this.away = mine;
    this.awareness.setLocalState(null);
  }

  private flushed: Uint8Array | null = null;

  /** The window is going or hidden: one last send, on the open socket, of what the room hasn't confirmed. Only when
   *  something is unconfirmed and never twice for the same edits; the disk copy stays the guarantee. */
  flush() {
    if (!this.unconfirmed || this.state.readOnly || !this.serverSV) return;
    const mine = Y.encodeStateVector(this.doc);
    if (this.flushed && sameBytes(this.flushed, mine)) return;
    this.flushed = mine;
    const missing = Y.encodeStateAsUpdate(this.doc, Y.encodeStateVector(this.serverSV));
    this.send((e) => {
      encoding.writeVarUint(e, MSG_SYNC);
      sync.writeUpdate(e, missing);
    });
  }

  /** Back from the back-forward cache: present again. */
  back() {
    if (this.away && !this.stopped) this.awareness.setLocalState(this.away);
    this.away = null;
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
    // A 4409 whose level couldn't be read yet: try again now that the server answers.
    if (this.hold) this.reread();
    this.send((e) => {
      encoding.writeVarUint(e, MSG_SYNC);
      sync.writeSyncStep1(e, this.doc);
    });
    this.reannounce();
  }

  /** Our presence with a clock the room takes: closing the last socket removed our state under clock + 1 (the
   * room bumps it), so a plain re-send, or + 1, is ignored as old until the next renewal (~15 s). */
  private reannounce() {
    const mine = this.awareness.getLocalState();
    const meta = this.awareness.meta.get(this.doc.clientID);
    if (mine === null) return;
    if (meta) this.awareness.meta.set(this.doc.clientID, { ...meta, clock: meta.clock + 1 });
    this.awareness.setLocalState(mine);
  }

  private received(frame: Uint8Array) {
    const d = decoding.createDecoder(frame);
    const type = decoding.readVarUint(d);
    if (type === MSG_SYNC) return this.receivedSync(d);
    if (type === MSG_AWARENESS) return applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(d), this);
    if (type === MSG_QUERY_AWARENESS) return this.sendAwareness([...this.awareness.getStates().keys()]);
    if (type === MSG_AUTH && decoding.readVarUint(d) === 0) this.serverSaysReadOnly();
  }

  private receivedSync(d: decoding.Decoder) {
    const theirs = this.learn(decoding.clone(d));
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_SYNC);
    const kind = this.state.readOnly ? this.readOnlySync(d, e) : sync.readSyncMessage(d, e, this.doc, this);
    if (encoding.length(e) > 1) this.socket?.send(encoding.toUint8Array(e));
    if (theirs && !this.state.readOnly) this.answered(theirs);
    // Live once both halves ran: we have the room's state, and it has ours (our reply to its step 1).
    if (kind === sync.messageYjsSyncStep1) this.handshake.answered = true;
    if (kind === sync.messageYjsSyncStep2) {
      this.handshake.received = true;
      for (const f of [...this.pending]) f();
    }
    if (this.handshake.answered && this.handshake.received && this.state.status !== "live")
      this.set({ status: "live", synced: true, unsent: false, attempt: 0, resyncing: false, busy: false });
    this.checkSaved();
  }

  /** Read-only: take the room's state, but answer its step 1 with nothing (what it refused is never sent again). */
  private readOnlySync(d: decoding.Decoder, e: encoding.Encoder): number {
    const kind = decoding.readVarUint(d);
    if (kind !== sync.messageYjsSyncStep1) {
      Y.applyUpdate(this.doc, decoding.readVarUint8Array(d), this);
      return kind;
    }
    decoding.readVarUint8Array(d);
    encoding.writeVarUint(e, sync.messageYjsSyncStep2);
    encoding.writeVarUint8Array(e, Y.encodeStateAsUpdate(new Y.Doc()));
    return kind;
  }

  /** What a sync frame says the room holds: its step 1 is its whole vector; a step 2 or update, at least its ends. */
  private learn(peek: decoding.Decoder): Vector | null {
    const kind = decoding.readVarUint(peek);
    const body = decoding.readVarUint8Array(peek);
    if (kind === sync.messageYjsSyncStep1) return (this.serverSV = Y.decodeStateVector(body));
    if (this.serverSV) merge(this.serverSV, endClocks(body));
    this.hear(body, kind === sync.messageYjsSyncStep2);
    return null;
  }

  // ---------- saved: confirmed by the room, never assumed ----------

  /** A local change went out: a probe once typing pauses, and a bound for the room to confirm it. */
  private changed() {
    const s = this.state.saving;
    this.set({ saving: s === "lost" || s === "behind" ? s : "pending" });
    if (this.quietTimer) this.clear(this.quietTimer);
    this.quietTimer = this.wait(QUIET_MS, () => ((this.quietTimer = null), this.probeSaved()));
    if (this.boundTimer) this.clear(this.boundTimer);
    this.boundTimer = this.wait(BOUND_MS, () => ((this.boundTimer = null), this.overdue()));
  }

  /** Our step 1, one clock short for what the room may lack: its step 2 back proves how far it is. */
  private probeSaved() {
    if (!this.serverSV || !this.open) return;
    const sv = probeVector(vectorOf(this.doc), this.serverSV);
    this.send((e) => {
      encoding.writeVarUint(e, MSG_SYNC);
      encoding.writeVarUint(e, sync.messageYjsSyncStep1);
      encoding.writeVarUint8Array(e, Y.encodeStateVector(sv));
    });
  }

  private checkSaved() {
    const s = this.state.saving;
    if (!s || s === "saved" || !this.serverSV || !covers(this.serverSV, vectorOf(this.doc))) return;
    this.stopSaveTimers();
    this.resynced = false;
    this.set({ saving: "saved" });
  }

  /** Unconfirmed past the bound: one reconnect with a full resync; still behind after it, the changes are lost. */
  private overdue() {
    if (!this.open || this.state.saving === "saved") return;
    if (this.resynced) return this.set({ saving: "lost" });
    this.resynced = true;
    this.set({ saving: "behind" });
    this.drop();
    this.connect();
    this.boundTimer = this.wait(BOUND_MS, () => ((this.boundTimer = null), this.overdue()));
  }

  private stopSaveTimers() {
    if (this.quietTimer) this.clear(this.quietTimer);
    if (this.boundTimer) this.clear(this.boundTimer);
    this.quietTimer = this.boundTimer = null;
  }

  private closed(code: number, _reason: string) {
    const opened = this.open;
    this.socket = null;
    this.open = false;
    this.stopSaveTimers();
    this.forgetOthers();
    if (TERMINAL.has(code)) return this.shut(code);
    if (code === LEVEL_CHANGED) return this.levelChanged();
    if (code === REFUSED_UPDATE || code === INVALID_UPDATE) return this.refusedUpdate(code, _reason);
    if (code === TOO_MANY && _reason === UPDATE_REFUSED) return this.later(REFUSED_RETRY_MS);
    if (code === TOO_MANY) return this.tooMany();
    this.set({ status: "offline", resyncing: false });
    if (this.stopped) return;
    if (!opened && this.o.probe) return this.probe();
    this.scheduleRetry();
  }

  private serverSaysReadOnly() {
    this.serverRO = true;
    this.lock();
  }

  /** Shut for good (or until a new sign-in): read-only at once, no more attempts. */
  private shut(code: number, asked = false) {
    this.cancelRetry();
    this.stopSaveTimers();
    this.lock({ status: "gone", gone: code, goneAsked: asked });
  }

  /** 4409: read-only before anything else, then the level is re-read and the room rejoined at it. */
  private levelChanged() {
    this.hold = true;
    this.serverRO = false;
    this.lock({ status: "offline", resyncing: false });
    const rejoin = () => !this.stopped && !this.socket && this.state.gone === null && this.connect();
    void this.reread().then(rejoin);
  }

  /** The level, read again: the hold ends with an answer (no reader: with the rejoin); a failure keeps it. */
  private reread(): Promise<void> {
    return Promise.resolve(this.o.onLevelChanged?.()).then(
      (ro) => {
        this.hold = false;
        this.setReadOnly(typeof ro === "boolean" ? ro : this.levelRO);
      },
      () => {},
    );
  }

  /** A socket that never opened: refusal (REST says 401/403/404) shuts the room; anything else backs off. */
  private probe() {
    void this.o.probe!().then(
      (code) => {
        if (this.stopped || this.socket || this.state.gone !== null) return;
        if (code !== null && TERMINAL.has(code)) return this.shut(code, true);
        this.scheduleRetry();
      },
      () => !this.stopped && !this.socket && this.scheduleRetry(),
    );
  }

  /** 4429: offline with the reason, edits kept here; never a retry at once, a long backoff instead. */
  private tooMany() {
    this.set({ busy: true });
    this.later(BUSY_RETRY_MS);
  }

  /** Offline, then a retry on `ladder` (refusals start it higher); never at once. */
  private later(ladder: readonly number[]) {
    const n = this.state.attempt + this.refusals;
    this.set({ status: "offline", resyncing: false, attempt: this.state.attempt + 1 });
    if (this.stopped) return;
    const ms = ladder[Math.min(n, ladder.length - 1)];
    this.retryTimer = this.wait(ms + Math.round(this.random() * ms * 0.25), () => {
      this.retryTimer = null;
      if (!this.stopped) this.connect();
    });
  }

  /** 1008/1007: the room will never store what it refused, so this doc sends nothing more (read-only, "Not saved",
   *  its text to copy); it rejoins to show others' edits, each refusal starting the ladder higher. */
  private refusedUpdate(code: number, reason: string) {
    this.refusals++;
    this.refusedWhy = reason || (code === INVALID_UPDATE ? "invalid message" : "room_update_unsupported");
    this.lock({ status: "offline", resyncing: false, refused: this.refusedWhy, ...(this.unconfirmed ? { saving: "lost" as const } : {}) });
    if (!this.stopped) this.scheduleRetry();
  }

  private scheduleRetry() {
    const n = this.state.attempt + this.refusals;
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
    if (sent) this.changed();
    else this.set({ unsent: true });
  };

  /** Our reply to the room's step 1 carried what it lacked (offline edits): the room confirms it like any change,
   * and the level is read again, since a room whose level for us dropped meanwhile drops them without a word. */
  private answered(theirs: Vector) {
    if (covers(theirs, vectorOf(this.doc))) return;
    this.changed();
    if (this.o.onLevelChanged) void this.reread();
  }

  private onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === this) return;
    this.sendAwareness([...added, ...updated, ...removed]);
  };
}

/** Whether the page's fragment holds anything (a restored local copy, or a synced room). */
export const hasContent = (doc: Y.Doc) => doc.getXmlFragment(FRAGMENT).length > 0;

