// The shipped canvas.html itself, run in jsdom and hosted the way Board.tsx hosts it: typing next to emoji
// and other surrogate pairs keeps every character (here, at a peer, on disk, and at a fresh join), and a
// refused update stops the page's own provider from reconnecting. CANVAS_HTML=<path> runs it on another build.

import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { canvasApi, type Transport } from "./api";
import { addStickies, openRealBoard, pageDoc, storedDoc, textOf, typeInto, until } from "./realBoard";
import type { SocketFactory } from "./socket";
import { MockServer } from "./testBoard";
import { fromB64, toB64 } from "./yframes";

const ID = "0190a000-0000-7000-8000-0000000000e1";
const FFFD = "\uFFFD";

/** What people do in a sticky: the textarea's value before and after one input event. */
const ROWS: [string, string, string][] = [
  ["select 😀, type 😁", "a😀b", "a😁b"],
  ["paste-replace 😀 with 😁", "x😀y", "x😁y"],
  ["replace 😀 with 🤖", "a😀b", "a🤖b"],
  ["replace 𠮷 with 𠮶", "a𠮷b", "a𠮶b"],
  ["backspace the second of 😁😀", "😁😀", "😁"],
  ["backspace the first of 😁😀", "😁😀", "😀"],
  ["forward-delete the first of 😀😀😁", "😀😀😁", "😀😁"],
  ["backspace a ZWJ family", "a👨‍👩‍👧b", "ab"],
  ["backspace the last member of a ZWJ family", "👨‍👩‍👧", "👨‍👩‍"],
  ["backspace one flag of 🇺🇸🇬🇧", "🇺🇸🇬🇧", "🇬🇧"],
  ["backspace the skin tone of 👍🏽", "👍🏽", "👍"],
  ["backspace the first of 👍🏽👍🏿", "👍🏽👍🏿", "👍🏿"],
  ["backspace the first of 𠮷𠮶", "𠮷𠮶", "𠮶"],
  ["type x between 😀😀", "😀😀", "😀x😀"],
  ["type 😁 between 😀😀", "😀😀", "😀😁😀"],
  ["type 😀 between 😁😁", "😁😁", "😁😀😁"],
  ["type x inside a ZWJ family", "👨‍👩‍👧", "👨x‍👩‍👧"],
  ["type 👦 after a ZWJ family", "👨‍👩‍👧", "👨‍👩‍👧👦"],
  ["IME commits 日本 after 😀", "😀", "😀日本"],
  ["IME commits に before 😀", "😀", "に😀"],
  ["emoji picker re-pick 😀 → 😁", "😀", "😁"],
];
const before = Object.fromEntries(ROWS.map(([, b], i) => [`r${i}`, b]));
const after = Object.fromEntries(ROWS.map(([, , a], i) => [`r${i}`, a]));
const texts = (d: Y.Doc) => Object.fromEntries(ROWS.map((_, i) => [`r${i}`, textOf(d, `r${i}`)]));

async function typeRows(page: Parameters<typeof typeInto>[0]) {
  for (const [i, [, , next]] of ROWS.entries()) await typeInto(page, `r${i}`, next);
}

describe("the real canvas.html", () => {
  it("keeps every character when a person types next to emoji: in the page and in what it stores and sends", { timeout: 30_000 }, async () => {
    const b = await openRealBoard({ docId: ID });
    addStickies(b.page, before);
    await until(() => textOf(storedDoc(b.log), "r0") !== undefined);
    await typeRows(b.page);
    await until(() => JSON.stringify(texts(storedDoc(b.log))) === JSON.stringify(after));
    expect(texts(pageDoc(b.page))).toEqual(after);
    // The log holds the page's updates as they went over the bridge: what a peer and the server get.
    expect(texts(storedDoc(b.log))).toEqual(after);
    const strings = b.log.doc.updates.flatMap((u) => Y.decodeUpdate(fromB64(u)).structs.map((s) => (s as { content?: { str?: string } }).content?.str ?? ""));
    expect(strings.some((t) => t.includes(FFFD))).toBe(false);
    expect(b.page.errors).toEqual([]);
    b.page.close();
  });

  it("two pages on one room converge on what was typed, and a fresh join reads it", { timeout: 30_000 }, async () => {
    const server = new MockServer(ID);
    const a = await openRealBoard({ docId: ID, connect: server.connect });
    const b = await openRealBoard({ docId: ID, connect: server.connect });
    expect(await until(() => !!a.last()?.synced && !!b.last()?.synced)).toBe(true);
    addStickies(a.page, before);
    expect(await until(() => textOf(pageDoc(b.page), `r${ROWS.length - 1}`) !== undefined)).toBe(true);
    await typeRows(a.page);
    const done = () => JSON.stringify(texts(pageDoc(b.page))) === JSON.stringify(after);
    expect(await until(done)).toBe(true);
    expect(texts(server.doc)).toEqual(after);
    const c = await openRealBoard({ docId: ID, connect: server.connect });
    expect(await until(() => JSON.stringify(texts(pageDoc(c.page))) === JSON.stringify(after))).toBe(true);
    for (const x of [a, b, c]) x.page.close();
  });

  it("stops reconnecting once the room refuses an update, keeping the board on screen", { timeout: 30_000 }, async () => {
    const server = new MockServer(ID);
    server.refuse = (ids) => (ids.includes("deep") ? [1008, "room_too_deep"] : null);
    const a = await openRealBoard({ docId: ID, connect: server.connect });
    expect(await until(() => !!a.last()?.synced)).toBe(true);
    const tries = server.connects;
    addStickies(a.page, { deep: "nested too far" });
    // The page's provider retries 0.2-0.4 s after each close: about ten tries in this window if nothing held it.
    await new Promise((r) => setTimeout(r, 4000));
    expect(server.connects - tries, "sockets opened after the refusal").toBe(0);
    expect(a.last()?.refused).toBe("room_too_deep");
    expect(textOf(pageDoc(a.page), "deep")).toBe("nested too far");
    expect(a.last()).toMatchObject({ synced: false, refused: "room_too_deep" });
    a.page.close();
  });
});

// Against a real Omegastar: OMEGASTAR_TEST_URL and a verified key in OMEGASTAR_TEST_KEY_A (and _B for a second
// person, else both pages are the same person). Skipped otherwise. Sockets as canvas_ws.rs opens them.
const URL_ = process.env.OMEGASTAR_TEST_URL ?? "";
const KEY_A = process.env.OMEGASTAR_TEST_KEY_A ?? "";
const KEY_B = process.env.OMEGASTAR_TEST_KEY_B || KEY_A;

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

/** canvas_ws.rs in Node: the key in an Authorization header, close code and reason passed on. */
function relay(key: string): SocketFactory {
  return (canvas, h) => {
    const Ws = WebSocket as unknown as new (url: string, o: { headers: Record<string, string> }) => WebSocket;
    const ws = new Ws(`${URL_.replace(/^http/, "ws")}/api/v1/canvases/${canvas}/ws`, { headers: { authorization: `Bearer ${key}` } });
    ws.binaryType = "arraybuffer";
    ws.onopen = () => h.open();
    ws.onmessage = (e) => h.message(toB64(new Uint8Array(e.data as ArrayBuffer)));
    ws.onclose = (e) => h.closed(e.code, e.reason);
    return { send: (b64) => ws.readyState === ws.OPEN && ws.send(fromB64(b64) as Uint8Array<ArrayBuffer>), close: () => ws.close() };
  };
}

describe.skipIf(!URL_ || !KEY_A)("the real canvas.html on a real Omegastar room", () => {
  it("two pages type the rows, a fresh third join and the server's read both have them", { timeout: 120_000 }, async () => {
    const alice = canvasApi(transport(KEY_A));
    const c = await alice.create(`surrogate rows ${new Date().toISOString()}`);
    try {
      if (KEY_B !== KEY_A) {
        const link = await alice.createLink(c.id);
        await canvasApi(transport(KEY_B)).join(link.token);
      }
      const a = await openRealBoard({ docId: c.id, connect: relay(KEY_A) });
      const b = await openRealBoard({ docId: c.id, connect: relay(KEY_B) });
      expect(await until(() => !!a.last()?.synced && !!b.last()?.synced, 15_000)).toBe(true);
      addStickies(a.page, before);
      expect(await until(() => textOf(pageDoc(b.page), `r${ROWS.length - 1}`) !== undefined, 15_000)).toBe(true);
      await typeRows(a.page);
      expect(await until(() => JSON.stringify(texts(pageDoc(b.page))) === JSON.stringify(after), 15_000)).toBe(true);
      a.page.close();
      b.page.close();
      await new Promise((r) => setTimeout(r, 1500));
      const fresh = await openRealBoard({ docId: c.id, connect: relay(KEY_A) });
      expect(await until(() => JSON.stringify(texts(pageDoc(fresh.page))) === JSON.stringify(after), 15_000)).toBe(true);
      const read = JSON.stringify(await alice.read(c.id));
      for (const t of Object.values(after)) expect(read).toContain(JSON.stringify(t).slice(1, -1));
      expect(read).not.toContain(FFFD);
      fresh.page.close();
    } finally {
      await alice.remove(c.id).catch(() => {});
    }
  });
});
