// Docs' data layer against the in-memory server (./fake.ts): the cache, optimistic writes and rollback, the tree,
// the event stream and its reconnects, and the live provider (sync, read-only rooms, close codes, backoff).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { ConnectError } from "../../omega/connect";
import { DocsCache, mutate } from "./cache";
import { paths } from "./client";
import { DocsEvents, parseEvent, staleKeys } from "./events";
import { FakeDocsServer } from "./fake";
import { unsentChanges } from "../editor/unsent";
import { acquireLiveDoc, releaseAllLiveDocs } from "./liveDoc";
import { wouldWarn } from "./leave";
import { LiveProvider, RETRY_MS } from "./live";
import { BUSY_RETRY_MS, REFUSED_RETRY_MS, TOO_MANY } from "./liveCodes";
import * as decoding from "lib0/decoding";
import { BOUND_MS, QUIET_MS } from "./saved";
import { cache, docs, setDocsTransport } from "./store";
import { createPage, movePage, renamePage, setStar, trashPage } from "./actions";
import { ancestorsOf, indexTree, isWithin, positionBetween, visibleRows } from "./tree";
import type { SpaceTree } from "./types";
import { timed, WALL_SLACK } from "./cpuClock";
import type { SocketFactory } from "./transport";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("positions", () => {
  it("always lands strictly between two keys, and at the ends", () => {
    const keys: string[] = [positionBetween(null, null)];
    for (let i = 0; i < 300; i++) {
      const at = i % 3;
      if (at === 0) keys.unshift(positionBetween(null, keys[0]));
      else if (at === 1) keys.push(positionBetween(keys.at(-1)!, null));
      else {
        const j = Math.floor(keys.length / 2);
        keys.splice(j, 0, positionBetween(keys[j - 1], keys[j]));
      }
    }
    for (let i = 1; i < keys.length; i++) expect(keys[i - 1] < keys[i], `${keys[i - 1]} < ${keys[i]}`).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("repeated inserts between the same neighbours stay ordered", () => {
    let lo = "V";
    const hi = "W";
    for (let i = 0; i < 100; i++) {
      const m = positionBetween(lo, hi);
      expect(lo < m && m < hi).toBe(true);
      lo = m;
    }
  });
});

describe("tree", () => {
  it("indexes, flattens what is expanded, and knows ancestry", () => {
    const s = new FakeDocsServer();
    s.addSpace("ENG", "Engineering");
    const a = s.addPage("ENG", "A");
    const b = s.addPage("ENG", "B");
    const a1 = s.addPage("ENG", "A1", a.id);
    const a1x = s.addPage("ENG", "A1x", a1.id);
    const nodes = [...s.pages.values()].map((p) => ({ id: p.meta.id, parent_id: p.meta.parent_id, position: p.meta.position, title: p.meta.title, icon: null, child_count: 0, restricted: false }));
    const ix = indexTree(nodes);
    expect(visibleRows(ix, new Set()).map((r) => r.node.title)).toEqual(["A", "B"]);
    expect(visibleRows(ix, new Set([a.id, a1.id])).map((r) => `${r.depth}${r.node.title}`)).toEqual(["0A", "1A1", "2A1x", "0B"]);
    expect(ancestorsOf(ix, a1x.id).map((n) => n.title)).toEqual(["A", "A1"]);
    expect(isWithin(ix, a1x.id, a.id)).toBe(true);
    expect(isWithin(ix, b.id, a.id)).toBe(false);
  });

  it("flattens 10,000 pages fast", () => {
    const s = new FakeDocsServer();
    s.addSpace("BIG", "Big");
    s.bulk("BIG", 10_000, 25);
    const nodes = [...s.pages.values()].map((p) => ({ id: p.meta.id, parent_id: p.meta.parent_id, position: p.meta.position, title: p.meta.title, icon: null, child_count: 0, restricted: false }));
    const t = timed(() => visibleRows(indexTree(nodes), new Set(nodes.map((n) => n.id))));
    expect(t.value.length).toBe(10_000);
    expect(t.cpu).toBeLessThan(250);
    expect(t.wall).toBeLessThan(250 * WALL_SLACK);
  }, 20_000);
});

describe("cache", () => {
  it("dedupes loads, serves what it has, and revalidates when stale", async () => {
    const c = new DocsCache();
    let n = 0;
    const load = () => Promise.resolve(++n);
    await Promise.all([c.fetch("/x", load), c.fetch("/x", load)]);
    expect(n).toBe(1);
    expect(c.peek("/x")).toBe(1);
    expect(c.due("/x")).toBe(false);
    c.subscribe("/x", () => {});
    c.invalidate("/x");
    await flush();
    expect(c.peek("/x")).toBe(2);
  });

  it("rolls back exactly the touched keys when a write fails", async () => {
    const c = new DocsCache();
    c.set("/a", { v: 1 });
    c.set("/b", { v: 1 });
    await expect(
      mutate(c, {
        touches: ["/a"],
        apply: () => {
          c.set("/a", { v: 2 });
        },
        run: () => Promise.reject(new ConnectError({ status: 409, code: "conflict", message: "no", hint: "" })),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(c.peek("/a")).toEqual({ v: 1 });
    expect(c.peek("/b")).toEqual({ v: 1 });
  });
});

describe("optimistic writes against the server", () => {
  let s: FakeDocsServer;
  beforeEach(async () => {
    s = new FakeDocsServer();
    s.addSpace("ENG", "Engineering");
    setDocsTransport(s);
    await cache.fetch(paths.tree("ENG"), () => docs().tree("ENG"));
  });
  afterEach(() => setDocsTransport(null));
  const tree = () => cache.peek<SpaceTree>(paths.tree("ENG"))!;

  it("a new page is in the tree before the server answers, with the id the server keeps", async () => {
    s.latency = 5;
    const p = createPage({ space: "ENG", parent: null, title: "Runbook" });
    expect(tree().nodes.map((n) => n.title)).toEqual(["Runbook"]);
    const page = await p;
    expect(s.pages.has(page.id)).toBe(true);
    expect(tree().nodes[0].id).toBe(page.id);
  });

  it("rename, move and trash show at once; a refused move rolls back", async () => {
    const a = await createPage({ space: "ENG", parent: null, title: "A" });
    const b = await createPage({ space: "ENG", parent: null, title: "B" });
    await cache.fetch(paths.tree("ENG"), () => docs().tree("ENG"));
    void renamePage("ENG", a.id, "Alpha");
    expect(tree().nodes.find((n) => n.id === a.id)?.title).toBe("Alpha");
    await flush();
    expect(s.pages.get(a.id)!.meta.title).toBe("Alpha");

    s.failNext = { match: /move/, error: new ConnectError({ status: 409, code: "docs_move_cycle", message: "no", hint: "" }) };
    const moving = movePage({ id: b.id, from: "ENG", parent: a.id, after: null });
    expect(tree().nodes.find((n) => n.id === b.id)?.parent_id).toBe(a.id);
    await expect(moving).rejects.toMatchObject({ code: "docs_move_cycle" });
    expect(tree().nodes.find((n) => n.id === b.id)?.parent_id).toBe(null);

    await movePage({ id: b.id, from: "ENG", parent: a.id, after: null });
    expect(s.pages.get(b.id)!.meta.parent_id).toBe(a.id);

    const t = trashPage("ENG", a.id);
    expect(tree().nodes.some((n) => n.id === a.id || n.id === b.id)).toBe(false);
    await t;
    expect(s.pages.get(b.id)!.meta.deleted_at).toBeTruthy();
  });

  it("a move carries the parents' child counts, and a client id is kept", async () => {
    const a = await createPage({ id: "0190a000-0000-7000-8000-0000000000aa", space: "ENG", parent: null, title: "A" });
    expect(a.id).toBe("0190a000-0000-7000-8000-0000000000aa");
    const b = await createPage({ space: "ENG", parent: null, title: "B" });
    const c = await createPage({ space: "ENG", parent: a.id, title: "C" });
    await cache.fetch(paths.tree("ENG"), () => docs().tree("ENG"));
    const count = (id: string) => tree().nodes.find((n) => n.id === id)?.child_count;
    expect([count(a.id), count(b.id)]).toEqual([1, 0]);
    s.latency = 5;
    const moving = movePage({ id: c.id, from: "ENG", parent: b.id, after: null });
    expect([count(a.id), count(b.id)]).toEqual([0, 1]);
    await moving;
    void trashPage("ENG", c.id);
    expect(count(b.id)).toBe(0);
  });

  it("starring updates the starred list at once", async () => {
    const a = await createPage({ space: "ENG", parent: null, title: "A" });
    await cache.fetch(paths.starred(), () => docs().starred());
    const summary = s.summary(s.pages.get(a.id)!.meta);
    const p = setStar(summary, true);
    expect(cache.peek<{ items: unknown[] }>(paths.starred())!.items).toHaveLength(1);
    await p;
    expect(s.stars.has(a.id)).toBe(true);
  });
});

describe("events", () => {
  it("parses docs frames and names the reads they make stale", () => {
    const e = parseEvent("docs", JSON.stringify({ type: "tree", op: "moved", space_key: "ENG", page_id: "p1" }))!;
    expect(e.type).toBe("tree");
    expect(staleKeys(e)).toContain(paths.tree("ENG"));
    expect(parseEvent("ready", "")).toEqual({ type: "ready" });
    expect(parseEvent("docs", "not json")).toBeNull();
    const content = staleKeys({ type: "page", op: "content", page_id: "p1" });
    expect(content).toEqual([paths.versions("p1")]);
  });

  it("reconnects with backoff and refetches what is shown after a gap", async () => {
    const s = new FakeDocsServer();
    const c = new DocsCache();
    const waits: number[] = [];
    let fire: (() => void) | null = null;
    const ev = new DocsEvents(c, () => s.stream, (ms, fn) => {
      waits.push(ms);
      fire = fn;
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });
    let loads = 0;
    c.subscribe("/spaces", () => {});
    await c.fetch("/spaces", () => Promise.resolve(++loads));
    const release = ev.use();
    await flush();
    expect(ev.status).toBe("live");
    s.dropStreams();
    expect(ev.status).toBe("retrying");
    expect(waits[0]).toBeGreaterThanOrEqual(1000);
    fire!();
    await flush();
    expect(ev.status).toBe("live");
    await flush();
    expect(loads).toBe(2); // the second `ready` refetched what was on screen
    release();
    expect(ev.status).toBe("off");
  });
});

describe("live provider", () => {
  let s: FakeDocsServer;
  let pageId: string;
  beforeEach(() => {
    s = new FakeDocsServer();
    s.addSpace("ENG", "Engineering");
    pageId = s.addPage("ENG", "Doc").id;
  });

  const text = (d: Y.Doc) => d.getXmlFragment("default").toString();
  const write = (d: Y.Doc, t: string) => {
    const p = new Y.XmlElement("paragraph");
    p.insert(0, [new Y.XmlText(t)]);
    d.getXmlFragment("default").push([p]);
  };

  it("two editors converge through the room", async () => {
    const a = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket });
    const b = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket });
    a.connect();
    b.connect();
    await flush();
    await flush();
    expect(a.current.status).toBe("live");
    write(a.doc, "hello");
    await flush();
    expect(text(b.doc)).toContain("hello");
    expect(text(s.docOf(pageId)!)).toContain("hello");
    a.destroy();
    b.destroy();
  });

  it("a read-only peer never changes the room", async () => {
    const ro = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket, readOnly: true });
    ro.connect();
    await flush();
    await flush();
    write(ro.doc, "sneaky");
    await flush();
    expect(text(s.docOf(pageId)!)).not.toContain("sneaky");
    ro.destroy();
  });

  it("a view-only peer still receives the page", async () => {
    write(s.docOf(pageId)!, "policy text");
    s.pages.get(pageId)!.meta.my_level = "view";
    const ro = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket, readOnly: true });
    ro.connect();
    await flush();
    await flush();
    expect(text(ro.doc)).toContain("policy text");
    write(ro.doc, "sneaky");
    await flush();
    expect(text(s.docOf(pageId)!)).not.toContain("sneaky");
    ro.destroy();
  });

  it("stays shut on 4403/4404 and backs off on drops", async () => {
    const waits: number[] = [];
    const p = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket, wait: (ms) => (waits.push(ms), 0 as unknown as ReturnType<typeof setTimeout>), clear: () => {}, random: () => 0 });
    p.connect();
    await flush();
    s.kick(pageId, 1006);
    expect(p.current.status).toBe("offline");
    expect(waits).toEqual([RETRY_MS[0]]);
    p.connect();
    await flush();
    s.kick(pageId, 4403);
    expect(p.current).toMatchObject({ status: "gone", gone: 4403 });
    p.connect();
    expect(p.current.status).toBe("gone");
    p.destroy();
  });

  it("4429 (a 17th tab of one person): offline with the reason, edits kept, never a retry at once; live again once a place frees", async () => {
    let refuse = 2;
    const t = manual();
    const connect: SocketFactory = (id, h) => {
      if (refuse-- > 0) {
        t.frames.opens++;
        queueMicrotask(() => h.closed(TOO_MANY, "the server answered 429 Too Many Requests"));
        return { send() {}, close() {} };
      }
      return t.opts.connect(id, h);
    };
    const p = new LiveProvider(pageId, new Y.Doc(), { ...t.opts, connect });
    p.connect();
    await settle();
    expect(p.current).toMatchObject({ status: "offline", busy: true });
    write(p.doc, "typed in the 17th tab");
    await t.advance(BUSY_RETRY_MS[0] - 1);
    expect(t.frames.opens).toBe(1);
    await t.advance(1);
    await settle();
    expect(t.frames.opens).toBe(2);
    await t.advance(BUSY_RETRY_MS[1] - 1);
    expect(t.frames.opens).toBe(2);
    await t.advance(1);
    await settle();
    expect(p.current).toMatchObject({ status: "live", busy: false });
    expect(text(s.docOf(pageId)!)).toContain("typed in the 17th tab");
    p.destroy();
  });

  it("1008 (a refused update): read-only and Not saved with its text; the refused part is never sent again; the ladder keeps climbing across joins", async () => {
    const t = manual();
    let content = 0;
    const connect: SocketFactory = (id, h) => {
      const sock = s.socket(id, h);
      return {
        send: (f) => {
          const d = decoding.createDecoder(f);
          if (decoding.readVarUint(d) === 0 && decoding.readVarUint(d) !== 0 && decoding.readVarUint8Array(d).length > 2) content++;
          sock.send(f);
        },
        close: () => sock.close(),
      };
    };
    const waits: number[] = [];
    const wait = (ms: number, fn: () => void) => (waits.push(ms), t.opts.wait(ms, fn));
    const p = new LiveProvider(pageId, new Y.Doc(), { ...t.opts, connect, wait });
    p.connect();
    await settle();
    s.dropWrites = 1;
    write(p.doc, "nested too deep");
    await settle();
    s.kick(pageId, 1008, "room_too_deep");
    expect(p.current).toMatchObject({ readOnly: true, refused: "room_too_deep", saving: "lost", status: "offline" });
    expect(waits.at(-1)).toBe(RETRY_MS[1]);
    content = 0;
    await t.advance(RETRY_MS[1]);
    await settle();
    expect(p.current.status).toBe("live");
    expect(content).toBe(0);
    expect(text(s.docOf(pageId)!)).not.toContain("nested too deep");
    expect(unsentChanges(p.doc, p.serverState()!).text).toContain("nested too deep");
    expect(p.current.saving).toBe("lost");
    // A plain drop after the refusal: the next wait starts above the first rung.
    s.kick(pageId, 1006);
    expect(waits.at(-1)).toBe(RETRY_MS[1]);
    await t.advance(RETRY_MS.at(-1)! * 2);
    await settle();
    // Upgrades refused after repeated refusals (429 room_update_refused, as the relay passes it): the server's ladder.
    s.kick(pageId, 4429, "room_update_refused");
    expect(p.current.busy).toBeFalsy();
    expect(waits.at(-1)).toBe(REFUSED_RETRY_MS[1]);
    expect(content).toBe(0);
    p.destroy();
  });

  it("rejoins at once on 4409 and asks for the new level", async () => {
    const onLevelChanged = vi.fn();
    const p = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket, onLevelChanged });
    p.connect();
    await flush();
    s.kick(pageId, 4409);
    expect(onLevelChanged).toHaveBeenCalledOnce();
    await flush();
    await flush();
    expect(p.current.status).toBe("live");
    p.destroy();
  });

  const counting = (factory: SocketFactory) => {
    const calls = { n: 0 };
    const connect: SocketFactory = (id, h) => (calls.n++, factory(id, h));
    return { calls, connect };
  };
  const noWait = { wait: () => 0 as unknown as ReturnType<typeof setTimeout>, clear: () => {}, random: () => 0 };

  it("4403: read-only at once and zero further socket attempts (drops, nudges, visibility, retry)", async () => {
    const { calls, connect } = counting(s.socket);
    const p = new LiveProvider(pageId, new Y.Doc(), { connect, ...noWait });
    p.connect();
    await flush();
    expect(p.current.readOnly).toBe(false);
    s.kick(pageId, 4403);
    expect(p.current).toMatchObject({ status: "gone", gone: 4403, readOnly: true });
    p.connect();
    p.nudge();
    p.setVisible(true);
    p.retry();
    await flush();
    expect(calls.n).toBe(1);
    p.destroy();
  });

  it("a refused upgrade (closed before opening, no code) asks REST once and never loops; the network backs off", async () => {
    const never: SocketFactory = (_id, h) => (queueMicrotask(() => h.closed(1006, "")), { send() {}, close() {} });
    const refused = counting(never);
    const probe = vi.fn(async () => 4404);
    const p = new LiveProvider(pageId, new Y.Doc(), { connect: refused.connect, probe, ...noWait });
    p.connect();
    await flush();
    await flush();
    expect(probe).toHaveBeenCalledOnce();
    expect(p.current).toMatchObject({ status: "gone", gone: 4404, readOnly: true });
    p.nudge();
    await flush();
    expect(refused.calls.n).toBe(1);
    p.destroy();

    const waits: number[] = [];
    const lost = counting(never);
    const q = new LiveProvider(pageId, new Y.Doc(), { connect: lost.connect, probe: async () => null, wait: (ms) => (waits.push(ms), 0 as unknown as ReturnType<typeof setTimeout>), clear: () => {}, random: () => 0.5 });
    q.connect();
    await flush();
    await flush();
    expect(q.current.gone).toBeNull();
    expect(waits).toEqual([RETRY_MS[0] + Math.round(RETRY_MS[0] * 0.125)]);
    q.destroy();
  });

  it("4409: read-only before anything is awaited, then the level is re-read and the room rejoined at it", async () => {
    let answer: (ro: boolean) => void = () => {};
    const onLevelChanged = vi.fn(() => new Promise<boolean>((r) => (answer = r)));
    const p = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket, onLevelChanged });
    p.connect();
    await flush();
    await flush();
    expect(p.current.readOnly).toBe(false);
    s.kick(pageId, 4409);
    expect(p.current.readOnly).toBe(true);
    expect(onLevelChanged).toHaveBeenCalledOnce();
    await flush();
    expect(p.current.status).not.toBe("live");
    s.pages.get(pageId)!.meta.my_level = "view";
    answer(true);
    await flush();
    await flush();
    await flush();
    expect(p.current).toMatchObject({ status: "live", readOnly: true });
    expect(p.levelReadOnly).toBe(true);
    p.destroy();
  });

  it("presence: re-announced with a new clock on every open, so the room shows it right after a reconnect", async () => {
    const me = { id: s.me.id, name: "Ada" };
    const a = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket, ...noWait });
    const b = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket, ...noWait });
    a.awareness.setLocalStateField("user", me);
    a.connect();
    b.connect();
    await flush();
    await flush();
    const seen = () => [...b.awareness.getStates().values()].some((st) => (st as { user?: { id: string } }).user?.id === me.id);
    expect(seen()).toBe(true);
    s.kick(pageId, 1006);
    expect(seen()).toBe(false);
    a.connect();
    b.connect();
    await flush();
    await flush();
    await flush();
    expect(seen()).toBe(true);
    const stranger = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket, ...noWait });
    stranger.awareness.setLocalStateField("user", { id: "someone-else", name: "Mallory" });
    stranger.connect();
    await flush();
    await flush();
    expect([...b.awareness.getStates().values()].some((st) => (st as { user?: { id: string } }).user?.id === "someone-else")).toBe(false);
    a.destroy();
    b.destroy();
    stranger.destroy();
  });

  it("edits the room never took are counted after a downgrade; edits it took are not", async () => {
    const doc = new Y.Doc();
    const p = new LiveProvider(pageId, doc, { connect: s.socket, onLevelChanged: async () => true, ...noWait });
    p.connect();
    await flush();
    await flush();
    write(doc, "saved words");
    await flush();
    s.kick(pageId, 1006);
    write(doc, "typed offline");
    s.pages.get(pageId)!.meta.my_level = "view";
    p.connect();
    await flush();
    await flush();
    await flush();
    await flush();
    expect(p.current.readOnly).toBe(true);
    expect(text(s.docOf(pageId)!)).not.toContain("typed offline");
    const u = unsentChanges(doc, p.serverState()!);
    expect(u.blocks).toBeGreaterThan(0);
    expect(u.text).toContain("typed offline");
    expect(u.text).not.toContain("saved words");
    p.destroy();
  });

  /** Timers the test runs by hand (the provider's wait/clear), with a frame counter on the socket. */
  const manual = () => {
    let now = 0;
    let n = 0;
    const q: { at: number; fn: () => void; id: number }[] = [];
    const frames = { n: 0, opens: 0 };
    const connect: SocketFactory = (id, h) => {
      frames.opens++;
      const sock = s.socket(id, h);
      return { send: (f) => (frames.n++, sock.send(f)), close: () => sock.close() };
    };
    return {
      frames,
      opts: {
        connect,
        random: () => 0,
        wait: (ms: number, fn: () => void) => (q.push({ at: now + ms, fn, id: ++n }), n as unknown as ReturnType<typeof setTimeout>),
        clear: (h: ReturnType<typeof setTimeout>) => void q.splice(q.findIndex((t) => t.id === (h as unknown as number)) >>> 0, q.some((t) => t.id === (h as unknown as number)) ? 1 : 0),
      },
      async advance(ms: number) {
        const end = now + ms;
        for (;;) {
          q.sort((x, y) => x.at - y.at);
          if (!q.length || q[0].at > end) break;
          const t = q.shift()!;
          now = t.at;
          t.fn();
          await flush();
          await flush();
        }
        now = end;
      },
    };
  };
  const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
  };

  it("Saved only when the room confirms it; idle sends nothing; a server dropping writes: behind, one resync, lost", async () => {
    const t = manual();
    const doc = new Y.Doc();
    const p = new LiveProvider(pageId, doc, t.opts);
    p.connect();
    await settle();
    write(doc, "kept");
    expect(p.current.saving).toBe("pending");
    await t.advance(QUIET_MS);
    expect(p.current.saving).toBe("saved");
    const quiet = t.frames.n;
    await t.advance(120_000);
    expect(t.frames.n).toBe(quiet);
    s.dropWrites = Infinity;
    write(doc, "dropped");
    await t.advance(QUIET_MS);
    expect(p.current.saving).toBe("pending");
    await t.advance(BOUND_MS);
    expect(p.current.saving).toBe("behind");
    expect(t.frames.opens).toBe(2);
    await settle();
    await t.advance(BOUND_MS);
    expect(p.current.saving).toBe("lost");
    expect(t.frames.opens).toBe(2);
    expect(text(s.docOf(pageId)!)).not.toContain("dropped");
    expect(unsentChanges(doc, p.serverState()!).text).toBe("dropped");
    p.destroy();
  });

  it("a write the server dropped once is saved by the one resync", async () => {
    const t = manual();
    const doc = new Y.Doc();
    const p = new LiveProvider(pageId, doc, t.opts);
    p.connect();
    await settle();
    const states: unknown[] = [];
    p.onState((x) => states.push(x.saving));
    s.dropWrites = 1;
    write(doc, "second try");
    await t.advance(QUIET_MS);
    expect(p.current.saving).toBe("pending");
    await t.advance(BOUND_MS + QUIET_MS);
    expect(states).toContain("behind");
    expect(p.current.saving).toBe("saved");
    expect(t.frames.opens).toBe(2);
    expect(text(s.docOf(pageId)!)).toContain("second try");
    p.destroy();
  });

  it("4403 right after typing: the confirmed edit counts as saved, the unconfirmed one as not saved", async () => {
    const t = manual();
    const doc = new Y.Doc();
    const p = new LiveProvider(pageId, doc, t.opts);
    p.connect();
    await settle();
    write(doc, "confirmed");
    await t.advance(QUIET_MS);
    expect(p.current.saving).toBe("saved");
    s.dropWrites = 1;
    write(doc, "just now");
    s.kick(pageId, 4403);
    expect(unsentChanges(doc, p.serverState()!).text).toBe("just now");
    p.destroy();
  });

  it("unsent deletions: a block the person removed counts; one a peer removed (the room's delete set) does not", async () => {
    const t = manual();
    const doc = new Y.Doc();
    const p = new LiveProvider(pageId, doc, t.opts);
    const peer = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket });
    p.connect();
    peer.connect();
    await settle();
    write(doc, "mine to remove");
    write(doc, "theirs to remove");
    await t.advance(QUIET_MS);
    await settle();
    expect(p.current.saving).toBe("saved");
    const frag = peer.doc.getXmlFragment("default");
    const at = frag.toArray().findIndex((x) => x.toString().includes("theirs to remove"));
    peer.doc.transact(() => frag.delete(at, 1));
    await settle();
    expect(unsentChanges(doc, p.serverState()!).unsent).toBe(false);
    s.dropWrites = 1;
    const mine = doc.getXmlFragment("default");
    doc.transact(() => mine.delete(mine.toArray().findIndex((x) => x.toString().includes("mine to remove")), 1));
    s.kick(pageId, 4403);
    expect(unsentChanges(doc, p.serverState()!)).toMatchObject({ unsent: true, blocks: 1 });
    peer.destroy();
    p.destroy();
  });

  it("leaving the window: presence goes out of the room at once and comes back from the cache; a tab close asks while unconfirmed", async () => {
    const held = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "me", noLocal: true });
    const p = held.provider;
    p.awareness.setLocalStateField("user", { id: s.me.id, name: "Ada" });
    const bob = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket });
    p.connect();
    bob.connect();
    await settle();
    const seesAda = () => bob.awareness.getStates().has(held.doc.clientID);
    expect(seesAda()).toBe(true);
    dispatchEvent(new Event("pagehide"));
    await settle();
    expect(seesAda()).toBe(false);
    dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await settle();
    expect(seesAda()).toBe(true);
    expect(wouldWarn()).toBe(false);
    write(held.doc, "not yet confirmed");
    expect(wouldWarn()).toBe(true);
    await new Promise((r) => setTimeout(r, QUIET_MS + 50));
    await settle();
    expect(p.current.saving).toBe("saved");
    expect(wouldWarn()).toBe(false);
    bob.destroy();
    held.release();
    releaseAllLiveDocs();
  });

  it("hidden or going with an unconfirmed edit: one last send on the open socket gets it to the room", async () => {
    const held = acquireLiveDoc(pageId, { connect: s.socket, readOnly: false, owner: "me", noLocal: true });
    held.provider.connect();
    await settle();
    s.dropWrites = 1;
    write(held.doc, "typed just before closing");
    await settle();
    expect(text(s.docOf(pageId)!)).not.toContain("typed just before closing");
    const vis = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(text(s.docOf(pageId)!)).toContain("typed just before closing");
    if (vis) Object.defineProperty(document, "visibilityState", vis);
    else delete (document as { visibilityState?: string }).visibilityState;
    s.dropWrites = 1;
    write(held.doc, "and at pagehide");
    await settle();
    dispatchEvent(new Event("pagehide"));
    await settle();
    expect(text(s.docOf(pageId)!)).toContain("and at pagehide");
    held.release();
    releaseAllLiveDocs();
  });

  it("the last flush: nothing when all is confirmed, once per set of edits however often the tab hides, again after a new edit", async () => {
    let sent = 0;
    const connect: SocketFactory = (id, h) => {
      const sock = s.socket(id, h);
      // Document updates only (sync, update): presence frames on pagehide don't count.
      return { send: (f) => (f[0] === 0 && f[1] === 2 && sent++, sock.send(f)), close: () => sock.close() };
    };
    const held = acquireLiveDoc(pageId, { connect, readOnly: false, owner: "me", noLocal: true });
    await settle();
    const vis = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    const hide = () => document.dispatchEvent(new Event("visibilitychange"));
    try {
      write(held.doc, "confirmed");
      await new Promise((r) => setTimeout(r, QUIET_MS + 50));
      await settle();
      expect(held.provider.current.saving).toBe("saved");
      let before = sent;
      hide();
      expect(sent).toBe(before);
      s.dropWrites = Infinity;
      write(held.doc, "the room drops this");
      await settle();
      before = sent;
      hide();
      hide();
      dispatchEvent(new Event("pagehide"));
      expect(sent - before).toBe(1);
      write(held.doc, "and this");
      before = sent;
      hide();
      expect(sent - before).toBe(1);
    } finally {
      s.dropWrites = 0;
      if (vis) Object.defineProperty(document, "visibilityState", vis);
      else delete (document as { visibilityState?: string }).visibilityState;
      held.release();
      releaseAllLiveDocs();
    }
  });

  it("edits made offline reach the room on reconnect", async () => {
    const p = new LiveProvider(pageId, new Y.Doc(), { connect: s.socket, wait: () => 0 as unknown as ReturnType<typeof setTimeout>, clear: () => {} });
    p.connect();
    await flush();
    await flush();
    s.kick(pageId, 1006);
    write(p.doc, "offline edit");
    expect(p.current.unsent).toBe(true);
    p.connect();
    await flush();
    await flush();
    expect(text(s.docOf(pageId)!)).toContain("offline edit");
    expect(p.current.unsent).toBe(false);
    p.destroy();
  });
});

describe("hidden tabs", () => {
  it("let the room go only after it has every edit, and hold edits on return until resynced", async () => {
    const s = new FakeDocsServer();
    s.addSpace("ENG", "Engineering");
    const id = s.addPage("ENG", "Doc").id;
    const doc = new Y.Doc();
    const p = new LiveProvider(id, doc, { connect: s.socket });
    p.connect();
    await flush();
    await flush();
    const para = new Y.XmlElement("paragraph");
    para.insert(0, [new Y.XmlText("last words")]);
    doc.getXmlFragment("default").push([para]);
    await p.release();
    expect(s.docOf(id)!.getXmlFragment("default").toString()).toContain("last words");
    expect(p.current).toMatchObject({ status: "offline", resyncing: true });
    p.setVisible(true);
    expect(p.current.resyncing).toBe(true);
    await flush();
    await flush();
    expect(p.current).toMatchObject({ status: "live", resyncing: false });
    p.destroy();
  });
});
