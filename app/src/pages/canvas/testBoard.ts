// Test doubles shared by the canvas tests: canvas.html's board (a Y.Doc plus a y-websocket provider on
// the bridge socket), an in-memory store and a y-websocket room. Imported by tests only.

import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import type { BlobStore, CopperCanvasApi } from "./canvasHost";
import type { SocketFactory, SocketHandlers } from "./socket";
import { fromB64, readFrame, toB64 } from "./yframes";

export function syncFrame(write: (e: encoding.Encoder) => void): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, 0);
  write(e);
  return encoding.toUint8Array(e);
}

/** canvas.html's side: a Y.Doc and a y-websocket provider on the bridge socket. */
export class FakeBoard implements CopperCanvasApi {
  doc = new Y.Doc();
  connected = false;
  post: (msg: object) => void = () => {};

  constructor() {
    this.doc.on("update", (u: Uint8Array, origin: unknown) => {
      if (origin === "provider" || origin === "host") return;
      this.post({ type: "update", b64: toB64(u) });
      if (this.connected) this.send(syncFrame((e) => syncProtocol.writeUpdate(e, u)));
    });
  }

  private send(frame: Uint8Array) {
    this.post({ type: "ws", b64: toB64(frame) });
  }

  init(cfg: unknown) {
    const c = cfg as { state: string | null; online: boolean };
    if (c.state) Y.applyUpdate(this.doc, fromB64(c.state), "host");
    if (c.online) this.post({ type: "wsOpen" });
  }
  applyUpdate(b64: string) {
    Y.applyUpdate(this.doc, fromB64(b64), "host");
  }
  exportState() {
    return toB64(Y.encodeStateAsUpdate(this.doc));
  }
  wsState(s: "open" | "closed") {
    this.connected = s === "open";
    if (this.connected) this.send(syncFrame((e) => syncProtocol.writeSyncStep1(e, this.doc)));
  }
  wsMessage(b64: string) {
    const d = decoding.createDecoder(fromB64(b64));
    if (decoding.readVarUint(d) !== 0) return;
    const reply = encoding.createEncoder();
    encoding.writeVarUint(reply, 0);
    syncProtocol.readSyncMessage(d, reply, this.doc, "provider");
    if (encoding.length(reply) > 1) this.send(encoding.toUint8Array(reply));
  }
  /** The provider's backoff fired: a new bridge socket. */
  reconnect() {
    this.post({ type: "wsOpen" });
  }
  map() {
    return this.doc.getMap("shapes").toJSON();
  }
  /** Adds a shape the way the board does: a Y.Map under `shapes`. */
  add(id: string, fields: Record<string, unknown>) {
    const m = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(fields)) m.set(k, v);
    this.doc.getMap("shapes").set(id, m);
  }
}

export function memStore(): BlobStore & { data: Map<string, unknown>; delete(k: string): Promise<void>; keys(p: string): Promise<string[]> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async <T,>(k: string) => data.get(k) as T | undefined,
    set: async (k, v) => void data.set(k, structuredClone(v)),
    delete: async (k) => void data.delete(k),
    keys: async (p) => [...data.keys()].filter((k) => k.startsWith(p)),
  };
}

/** A y-websocket server: one doc, step 1 + awareness on connect, updates fanned out to the others. */
export class MockServer {
  doc = new Y.Doc();
  online = true;
  conns = new Map<object, SocketHandlers>();
  connects = 0;
  /** The room's answer to an update that would add these shape ids: a close (code, reason) refuses it. */
  refuse: ((ids: string[]) => [number, string] | null) | null = null;
  /** An upgrade refused before it opens (the desktop relay's 4000 + HTTP status). */
  upgrade: (() => [number, string] | null) | null = null;

  /** `canvasId`: the only canvas it answers for (a socket for another one is a test bug). */
  constructor(readonly canvasId?: string) {
    this.doc.on("update", (u: Uint8Array, origin: unknown) => {
      for (const [conn, h] of this.conns) if (conn !== origin) h.message(toB64(syncFrame((e) => syncProtocol.writeUpdate(e, u))));
    });
  }

  connect: SocketFactory = (canvasId, h) => {
    if (this.canvasId && canvasId !== this.canvasId) throw new Error(`socket for ${canvasId}, not ${this.canvasId}`);
    const conn = {};
    this.connects++;
    const no = this.upgrade?.();
    if (no) {
      setTimeout(() => h.closed(no[0], no[1]));
    } else if (!this.online) {
      setTimeout(() => h.closed(1006, "offline"));
    } else {
      setTimeout(() => this.accept(conn, h));
    }
    return { send: (b64) => this.receive(conn, fromB64(b64)), close: () => this.conns.delete(conn) };
  };

  private accept(conn: object, h: SocketHandlers) {
    this.conns.set(conn, h);
    h.open();
    h.message(toB64(syncFrame((e) => syncProtocol.writeSyncStep1(e, this.doc))));
    const aw = new awarenessProtocol.Awareness(new Y.Doc());
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, 1);
    encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(aw, [aw.clientID]));
    h.message(toB64(encoding.toUint8Array(e)));
  }

  private receive(conn: object, frame: Uint8Array) {
    const h = this.conns.get(conn);
    if (!h) return;
    const no = this.refused(frame);
    if (no) {
      this.conns.delete(conn);
      h.closed(no[0], no[1]);
      return;
    }
    const d = decoding.createDecoder(frame);
    if (decoding.readVarUint(d) !== 0) return;
    const reply = encoding.createEncoder();
    encoding.writeVarUint(reply, 0);
    syncProtocol.readSyncMessage(d, reply, this.doc, conn);
    if (encoding.length(reply) > 1) h.message(toB64(encoding.toUint8Array(reply)));
  }

  private refused(frame: Uint8Array): [number, string] | null {
    if (!this.refuse) return null;
    const probe = new Y.Doc();
    Y.applyUpdate(probe, Y.encodeStateAsUpdate(this.doc));
    const before = new Set(probe.getMap("shapes").keys());
    for (const u of readFrame(frame).updates) Y.applyUpdate(probe, u);
    return this.refuse([...probe.getMap("shapes").keys()].filter((k) => !before.has(k)));
  }

  /** Drops every connection the way a network failure does. */
  drop(code = 1006) {
    const all = [...this.conns.values()];
    this.conns.clear();
    for (const h of all) h.closed(code, "dropped");
  }
}
