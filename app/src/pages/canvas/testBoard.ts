// Test doubles shared by the canvas tests: canvas.html's board (a Y.Doc plus a y-websocket provider on
// the bridge socket) and an in-memory store. Imported by tests only.

import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import type { BlobStore, CopperCanvasApi } from "./canvasHost";
import { fromB64, toB64 } from "./yframes";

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
