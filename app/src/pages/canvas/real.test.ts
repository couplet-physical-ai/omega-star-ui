// @vitest-environment node

// Against a real Omegastar (native PostgreSQL): set OMEGASTAR_TEST_URL and two SSO'd people's verified
// keys in OMEGASTAR_TEST_KEY_A / _B. Skipped otherwise, so CI never needs a server.

import { describe, expect, it, vi } from "vitest";
import { canvasApi, type Transport } from "./api";
import { CanvasLog, createCanvasHost } from "./canvasHost";
import { pickable } from "./people";
import { joinFlow } from "./JoinView";
import { finishMigration, readIds, serverKey, startMigration, verifyUpload } from "./migrate";
import type { RoomStatus } from "./room";
import type { SocketFactory, SocketHandlers } from "./socket";
import { FakeBoard, memStore } from "./testBoard";
import { fromB64, toB64 } from "./yframes";

vi.mock("../../omega/connect", () => ({ request: () => Promise.reject(new Error("this test talks to the server itself")) }));
vi.mock("../../omega/store", () => ({ store: memStore() }));

vi.stubGlobal("addEventListener", () => {}); // the host follows the app's theme on window
vi.stubGlobal("removeEventListener", () => {});

const URL_ = process.env.OMEGASTAR_TEST_URL ?? "";
const KEYS = [process.env.OMEGASTAR_TEST_KEY_A ?? "", process.env.OMEGASTAR_TEST_KEY_B ?? ""];

/** omegastar_request's contract over fetch: the body, or `{status, code, message, hint}` thrown. */
function transport(key: string): Transport {
  return async (method, path, body) => {
    const res = await fetch(URL_ + path, {
      method,
      headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = res.status === 204 ? null : await res.json();
    if (!res.ok) throw { status: res.status, ...json.error };
    return json;
  };
}

/** What canvas_ws.rs does, with a kill switch standing in for the network going away. */
function nodeSockets(key: string) {
  const live = new Set<WebSocket>();
  let online = true;
  const connect: SocketFactory = (canvas, h: SocketHandlers) => {
    const ws = new WebSocket(`${URL_.replace(/^http/, "ws")}/api/v1/canvases/${canvas}/ws?token=${encodeURIComponent(key)}`);
    ws.binaryType = "arraybuffer";
    live.add(ws);
    ws.onopen = () => (online ? h.open() : ws.close());
    ws.onmessage = (e) => h.message(toB64(new Uint8Array(e.data as ArrayBuffer)));
    ws.onclose = (e) => (live.delete(ws), h.closed(online ? e.code : 1006, e.reason));
    return { send: (b64) => ws.readyState === ws.OPEN && ws.send(fromB64(b64) as Uint8Array<ArrayBuffer>), close: () => ws.close() };
  };
  const setOnline = (on: boolean) => {
    online = on;
    if (!on) for (const ws of live) ws.close();
  };
  return { connect, setOnline };
}

async function openBoard(canvas: string, connect: SocketFactory, store = memStore()) {
  const board = new FakeBoard();
  const log = new CanvasLog(store, serverKey(canvas));
  const statuses: RoomStatus[] = [];
  const host = createCanvasHost(
    { api: () => board, log, docId: canvas, name: "real", online: { kind: "shared", connect, onStatus: (s) => statuses.push(s) } },
    log.load(),
  );
  board.post = (m) => void host.handle(JSON.stringify(m));
  await host.handle('{"type":"ready"}');
  const last = () => statuses[statuses.length - 1];
  await expect.poll(() => last()?.synced, { timeout: 5000 }).toBe(true);
  return { board, log, store, last, host };
}

const ids = (b: FakeBoard) => Object.keys(b.map()).sort();

describe.skipIf(!URL_ || KEYS.some((k) => !k))("against a real Omegastar", () => {
  const alice = canvasApi(transport(KEYS[0]));
  const bob = canvasApi(transport(KEYS[1]));

  it("shares, joins, converges, merges offline edits, migrates, and shuts removed members out", { timeout: 60_000 }, async () => {
    const c = await alice.create(`c-canvas real ${Date.now()}`);
    const aliceId = c.owner.id;

    const found = await alice.people("bob.cc");
    const bobPerson = found.items.find((p) => p.email === "bob.cc@exowatt.com")!;
    expect(bobPerson).toBeTruthy();
    const members = (await alice.members(c.id)).items;
    expect(pickable([...found.items, { ...bobPerson, person_id: aliceId }], { meId: aliceId, members, invites: [] }).map((p) => p.email)).toContain("bob.cc@exowatt.com");
    const sent = await alice.invite(c.id, { person_id: bobPerson.person_id });
    expect(sent.status).toBe("pending");
    const mine = (await bob.myInvites()).items.find((i) => i.canvas_id === c.id)!;
    await bob.declineInvite(mine.id);

    const link = await alice.createLink(c.id);
    expect(link.app_url).toMatch(/\/c\/join\/[A-Za-z0-9_-]{43}$/);
    const preview = await bob.preview(link.token);
    expect(preview).toMatchObject({ canvas_id: c.id, member: false });
    expect(await joinFlow(bob, link.token, preview)).toBe(c.id);
    expect((await bob.list()).items.find((x) => x.id === c.id)?.role).toBe("editor");

    const netA = nodeSockets(KEYS[0]);
    const a = await openBoard(c.id, netA.connect);
    const b = await openBoard(c.id, nodeSockets(KEYS[1]).connect);
    a.board.add("s1", { type: "sticky", text: "from Alice", x: 0, y: 0 });
    await expect.poll(() => ids(b.board)).toEqual(["s1"]);
    b.board.add("s2", { type: "sticky", text: "from Bob", x: 300, y: 0 });
    await expect.poll(() => ids(a.board)).toEqual(["s1", "s2"]);

    netA.setOnline(false);
    await expect.poll(() => a.last().mode).toBe("shared-offline");
    a.board.add("a-off", { type: "text", text: "offline", x: 0, y: 300 });
    a.board.doc.getMap("shapes").delete("s1");
    b.board.add("b-on", { type: "sticky", text: "meanwhile", x: 300, y: 300 });
    await expect.poll(() => a.last().pending).toBe(2);
    netA.setOnline(true);
    a.board.reconnect();
    const want = ["a-off", "b-on", "s2"];
    await expect.poll(() => ids(a.board)).toEqual(want);
    await expect.poll(() => ids(b.board)).toEqual(want);
    expect(a.last()).toMatchObject({ mode: "shared-live", pending: 0 });
    const read = await alice.read(c.id);
    expect([...readIds(JSON.stringify(read))].sort()).toEqual(want);

    const toBob = await alice.mention(c.id, { message_id: "msg-2", user_ids: [bobPerson.person_id], excerpt: "@Bob look" });
    expect(toBob).toBeTruthy();
    expect((await bob.mentions()).items.some((m) => m.message_id === "msg-2" && m.canvas.id === c.id)).toBe(true);

    await alice.removeMember(c.id, bobPerson.person_id);
    await expect.poll(() => b.last().gone).toBe(4403);
    b.board.reconnect();
    await new Promise((r) => setTimeout(r, 300));
    expect(b.last().gone).toBe(4403);

    await alice.remove(c.id);
    await expect.poll(() => a.last().gone).toBe(4404);
    a.host.dispose();
  });

  it("renames, lists and revokes invites and links, accepts, and marks mentions read", { timeout: 30_000 }, async () => {
    const c = await alice.create("before");
    expect((await alice.rename(c.id, "after")).name).toBe("after");
    expect((await bob.get(c.id).catch((e) => e)).status).toBe(404);
    const bobId = (await alice.people("bob.cc")).items[0].person_id;
    const inv = await alice.invite(c.id, { person_id: bobId });
    expect((await alice.invites(c.id)).items.map((i) => i.id)).toContain(inv.id);
    await alice.revokeInvite(c.id, inv.id);
    expect((await bob.myInvites()).items.some((i) => i.canvas_id === c.id)).toBe(false);
    const again = await alice.invite(c.id, { person_id: bobId });
    expect((await bob.acceptInvite(again.id)).id).toBe(c.id);
    expect((await bob.get(c.id)).role).toBe("editor");

    const l1 = await alice.createLink(c.id);
    const l2 = await bob.createLink(c.id);
    expect((await alice.links(c.id)).items.map((l) => l.id).sort()).toEqual([l1.id, l2.id].sort());
    expect((await bob.links(c.id).catch((e) => e)).status).toBe(403);
    await alice.revokeLink(c.id, l1.id);
    expect((await bob.preview(l1.token).catch((e) => e)).status).toBe(404);
    await alice.revokeAllLinks(c.id);
    expect((await alice.links(c.id)).items).toEqual([]);

    await alice.mention(c.id, { message_id: "m-read", user_ids: [bobId], excerpt: "hey" });
    expect((await bob.mentions()).items.some((m) => m.message_id === "m-read")).toBe(true);
    await bob.markRead({ canvas_id: c.id });
    expect((await bob.mentions()).items.some((m) => m.canvas.id === c.id)).toBe(false);
    await alice.remove(c.id);
  });

  it("uploads a local board with nothing lost", { timeout: 60_000 }, async () => {
    const local = new FakeBoard();
    local.add("n1", { type: "sticky", text: "one", x: 0, y: 0 });
    local.add("n2", { type: "checklist", title: "Go/no-go", x: 200, y: 0 });
    local.add("n3", { type: "frame", title: "Area", x: 0, y: 200, w: 400, h: 300 });
    const store = memStore();
    store.data.set("canvas/t-local", { v: 1, snapshot: local.exportState(), updates: [] });

    const c = await startMigration(alice, store, "canvas/t-local", "Uploaded board");
    const up = await openBoard(c.id, nodeSockets(KEYS[0]).connect, store);
    expect(ids(up.board)).toEqual(["n1", "n2", "n3"]);
    const localRead = () => JSON.stringify({ shapes: ids(local).map((id) => ({ id })) });
    expect(await verifyUpload({ localRead, serverRead: () => alice.read(c.id) })).toBe(true);
    await finishMigration(store, c.id, { from: "canvas/t-local", at: Date.now() });
    expect(store.data.get("canvas/t-local")).toMatchObject({ migratedTo: c.id });
    expect(up.last()).toMatchObject({ pending: 0, synced: true });
    up.host.dispose();
    await alice.remove(c.id);
  });
});
