// Two boards on one canvas through the real host path (canvasHost → room → socket) and a mock
// y-websocket server: live convergence, offline edits merging on reconnect, and the on-disk log.

import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { CanvasLog, createCanvasHost } from "./canvasHost";
import { syncState } from "./chrome";
import { refusedWords, RETRY_LADDER_MS, type RoomStatus } from "./room";
import type { SocketFactory, SocketHandlers } from "./socket";
import { FakeBoard, memStore, syncFrame } from "./testBoard";
import { fromB64, readFrame, toB64 } from "./yframes";

const ID = "0190a000-0000-7000-8000-00000000000c";
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() {
  for (let i = 0; i < 20; i++) await tick();
}

/** A y-websocket server: one doc, step 1 + awareness on connect, updates fanned out to the others. */
class MockServer {
  doc = new Y.Doc();
  online = true;
  conns = new Map<object, SocketHandlers>();
  connects = 0;
  /** The room's answer to an update that would add these shape ids: a close (code, reason) refuses it. */
  refuse: ((ids: string[]) => [number, string] | null) | null = null;
  /** An upgrade refused before it opens (the desktop relay's 4000 + HTTP status). */
  upgrade: (() => [number, string] | null) | null = null;

  constructor() {
    this.doc.on("update", (u: Uint8Array, origin: unknown) => {
      for (const [conn, h] of this.conns) if (conn !== origin) h.message(toB64(syncFrame((e) => syncProtocol.writeUpdate(e, u))));
    });
  }

  connect: SocketFactory = (canvasId, h) => {
    expect(canvasId).toBe(ID);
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

async function openClient(server: MockServer, store = memStore()) {
  const board = new FakeBoard();
  const log = new CanvasLog(store, `canvas/os/${ID}`);
  const statuses: RoomStatus[] = [];
  const host = createCanvasHost(
    { api: () => board, log, docId: ID, name: "Plan", me: { id: "me", name: "Me", color: "#000" }, online: { kind: "shared", connect: server.connect, onStatus: (s) => statuses.push(s) } },
    log.load(),
  );
  board.post = (m) => void host.handle(JSON.stringify(m));
  await host.handle('{"type":"ready"}');
  await settle();
  return { board, log, host, store, statuses, last: () => statuses[statuses.length - 1] };
}

describe("two boards on one canvas", () => {
  it("converge live through the server", async () => {
    const server = new MockServer();
    const a = await openClient(server);
    const b = await openClient(server);
    expect(a.last()).toMatchObject({ mode: "shared-live", synced: true, pending: 0 });
    a.board.doc.getMap("shapes").set("s1", { type: "note", text: "from A" });
    b.board.doc.getMap("shapes").set("s2", { type: "rect" });
    await settle();
    expect(a.board.map()).toEqual({ s1: { type: "note", text: "from A" }, s2: { type: "rect" } });
    expect(b.board.map()).toEqual(a.board.map());
    expect(server.doc.getMap("shapes").toJSON()).toEqual(a.board.map());
  });

  it("merge offline edits on reconnect, counting them as pending meanwhile", async () => {
    const server = new MockServer();
    server.doc.getMap("shapes").set("s0", { type: "note", text: "already there" });
    const a = await openClient(server);
    const b = await openClient(server);
    expect(a.board.map()).toHaveProperty("s0");

    server.online = false;
    server.drop();
    await settle();
    expect(a.last()).toMatchObject({ mode: "shared-offline", synced: false });
    a.board.doc.getMap("shapes").set("a-off", { type: "note", text: "written offline" });
    a.board.doc.getMap("shapes").delete("s0");
    b.board.doc.getMap("shapes").set("b-off", { type: "rect" });
    await settle();
    expect(a.last().pending).toBe(2);
    expect(a.log.doc.pending).toBe(2); // kept on disk across restarts
    expect(b.board.map()).not.toHaveProperty("a-off");

    server.online = true;
    a.board.reconnect();
    b.board.reconnect();
    await settle();
    const want = { "a-off": { type: "note", text: "written offline" }, "b-off": { type: "rect" } };
    expect(a.board.map()).toEqual(want);
    expect(b.board.map()).toEqual(want);
    expect(server.doc.getMap("shapes").toJSON()).toEqual(want);
    expect(a.last()).toMatchObject({ mode: "shared-live", synced: true, pending: 0 });
    expect(a.log.doc.pending).toBeUndefined();
  });

  it("keep remote updates on disk, so a restart offline shows them", async () => {
    const server = new MockServer();
    const a = await openClient(server);
    const b = await openClient(server);
    b.board.doc.getMap("shapes").set("from-b", { type: "note" });
    await settle();
    await a.log.flush();
    // A restarts with the server unreachable: everything comes from A's own log.
    server.online = false;
    const again = await openClient(server, a.store);
    expect(again.board.map()).toEqual({ "from-b": { type: "note" } });
    expect(again.last()).toMatchObject({ mode: "shared-offline" });
  });

  it("stay shut after the server removes the member (4403), keeping local edits", async () => {
    const server = new MockServer();
    const a = await openClient(server);
    server.drop(4403);
    await settle();
    expect(a.last()).toMatchObject({ gone: 4403, synced: false });
    a.board.reconnect();
    await settle();
    expect(server.conns.size).toBe(0);
    a.board.doc.getMap("shapes").set("kept", { type: "note" });
    expect(a.log.doc.updates.length).toBeGreaterThan(0);
  });
});

describe("an update the room refuses (1008 / 1007)", () => {
  const deep = (ids: string[]): [number, string] | null => (ids.some((k) => k.startsWith("deep")) ? [1008, "room_too_deep"] : null);

  it("stops the board reconnecting, keeps it on screen, forgets the disk copy and says why", async () => {
    const server = new MockServer();
    server.refuse = deep;
    const a = await openClient(server);
    const b = await openClient(server);
    a.board.doc.getMap("shapes").set("deep", { type: "note", text: "nested too far" });
    await settle();
    expect(a.last()).toMatchObject({ refused: "room_too_deep", synced: false, gone: null });
    const tries = server.connects;
    for (let i = 0; i < 20; i++) {
      a.board.reconnect();
      await settle();
    }
    expect(server.connects).toBe(tries);
    expect(a.board.map()).toHaveProperty("deep");
    expect(server.doc.getMap("shapes").toJSON()).not.toHaveProperty("deep");
    a.board.doc.getMap("shapes").set("after", { type: "rect" });
    await settle();
    await a.log.flush();
    expect(a.store.data.get(`canvas/os/${ID}`)).toEqual({ v: 1, snapshot: null, updates: [] });
    expect(syncState(a.last(), { waited: true })).toMatchObject({ tone: "bad", short: "Not saved", hint: refusedWords("room_too_deep") });
    expect(refusedWords("room_too_deep")).toMatch(/deeper than a canvas allows\. Copy them, then reload the canvas\.$/);
    // The other board is not affected.
    b.board.doc.getMap("shapes").set("fine", { type: "rect" });
    await settle();
    expect(server.doc.getMap("shapes").toJSON()).toHaveProperty("fine");
    expect(b.last()).toMatchObject({ synced: true, refused: null });
  });

  it("opens again from the server's copy, without the refused part", async () => {
    const server = new MockServer();
    server.refuse = deep;
    server.doc.getMap("shapes").set("s0", { type: "note" });
    const a = await openClient(server);
    a.board.doc.getMap("shapes").set("deep", { type: "note" });
    await settle();
    await a.log.flush();
    a.host.dispose();
    const again = await openClient(server, a.store);
    expect(again.board.map()).toEqual({ s0: { type: "note" } });
    expect(again.last()).toMatchObject({ synced: true, refused: null });
  });

  it("treats 1007 (unreadable) the same, and names it", async () => {
    const server = new MockServer();
    server.refuse = (ids) => (ids.length ? [1007, ""] : null);
    const a = await openClient(server);
    a.board.doc.getMap("shapes").set("x", { type: "rect" });
    await settle();
    expect(a.last().refused).toBe("invalid message");
    expect(refusedWords("invalid message")).toMatch(/didn't reach the server intact/);
    expect(refusedWords("something new")).toBe(refusedWords("room_update_unsupported"));
  });
});

describe("an upgrade answered 429 (4429)", () => {
  afterEach(() => vi.useRealTimers());

  it("waits the server's ladder before each new try, and starts over once synced", async () => {
    const server = new MockServer();
    const answers: ([number, string] | null)[] = [[4429, "room_update_refused"], [4429, "the server answered 429 Too Many Requests"], null];
    server.upgrade = () => answers.shift() ?? null;
    const a = await openClient(server);
    expect(server.connects).toBe(1);
    vi.useFakeTimers();
    const seen = [];
    for (const rung of RETRY_LADDER_MS.slice(0, 2)) {
      a.board.reconnect(); // the provider's own backoff is short: the room holds it to the rung
      await vi.advanceTimersByTimeAsync(rung * 0.8);
      seen.push(server.connects);
      await vi.advanceTimersByTimeAsync(rung * 0.3 + 50);
      seen.push(server.connects);
    }
    expect(seen).toEqual([1, 2, 2, 3]);
    expect(a.last()).toMatchObject({ synced: true });
    server.drop();
    await vi.advanceTimersByTimeAsync(10);
    a.board.reconnect();
    await vi.advanceTimersByTimeAsync(10);
    expect(server.connects).toBe(4);
  });
});

describe("readFrame", () => {
  it("finds the updates in step 2 and update messages, skipping awareness and empty updates", () => {
    const doc = new Y.Doc();
    doc.getMap("m").set("k", 1);
    const full = Y.encodeStateAsUpdate(doc);
    const step2 = syncFrame((e) => syncProtocol.writeSyncStep2(e, doc));
    const empty = syncFrame((e) => syncProtocol.writeSyncStep2(e, doc, Y.encodeStateVector(doc)));
    const aw = new Uint8Array([1, 3, 9, 9, 9]);
    const step1 = syncFrame((e) => syncProtocol.writeSyncStep1(e, doc));
    const both = new Uint8Array([...aw, ...step2, ...step1]);
    const info = readFrame(both);
    expect(info.step2).toBe(true);
    expect(info.updates).toHaveLength(1);
    expect(Y.encodeStateAsUpdate(applied(info.updates[0]))).toEqual(full);
    expect(readFrame(empty)).toEqual({ updates: [], step2: true });
    expect(readFrame(step1)).toEqual({ updates: [], step2: false });
    expect(readFrame(new Uint8Array([0, 2, 200]))).toEqual({ updates: [], step2: false }); // cut short
    expect(readFrame(new Uint8Array([7, 1, 2]))).toEqual({ updates: [], step2: false }); // unknown type
  });

  it("round-trips base64", () => {
    const big = new Uint8Array(100_000).map((_, i) => i % 251);
    expect(fromB64(toB64(big))).toEqual(big);
    expect(fromB64("%%%")).toEqual(new Uint8Array());
  });
});

function applied(u: Uint8Array) {
  const d = new Y.Doc();
  Y.applyUpdate(d, u);
  return d;
}
