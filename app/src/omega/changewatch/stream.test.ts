import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockServer, MOCK_ACTORS, matchesFilters, type Draft } from "./__tests__/mockServer";
import { ChangeStream, type CwConnect, type CwSocketHandlers, type StreamState } from "./stream";
import { browserConnect, dispatchCw, pollConnect, tauriConnect } from "./transport";
import { listQuery, parseEvent, parseFrame, type ChangeEvent } from "./types";

const draft = (i: number, over: Partial<Draft> = {}): Draft => ({
  op: "edit", action: "serial.updated", entity_type: "serial", entity_id: `e${i % 7}`, label: `P3-${i}`, summary: `change ${i}`,
  changes: [{ field: "n", from: i - 1, to: i }], actor: MOCK_ACTORS.felipe, scenario: null, link: { type: "serial", id: `e${i % 7}` }, ...over,
});

let written = 0;
const write = (s: MockServer, n: number) => s.write(Array.from({ length: n }, () => draft(++written)));

function collect() {
  const got: ChangeEvent[] = [];
  const backfill: number[] = [];
  const resets: string[] = [];
  const states: StreamState[] = [];
  return {
    got,
    backfill,
    resets,
    states,
    sink: {
      events: (items: ChangeEvent[], info: { backfill: boolean }) => {
        got.push(...items);
        if (info.backfill) backfill.push(...items.map((e) => e.seq));
      },
      reset: (_h: number, why: "behind" | "filters") => void resets.push(why),
      state: (s: StreamState) => void states.push(s),
    },
  };
}

/** Records every subscribe frame a connection sends. */
function spyConnect(inner: CwConnect, subs: unknown[]): CwConnect {
  return (h) => {
    const s = inner(h);
    return { send: (t) => (subs.push(JSON.parse(t)), s.send(t)), close: () => s.close() };
  };
}

const seqs = (es: ChangeEvent[]) => es.map((e) => e.seq);
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

beforeEach(() => {
  vi.useFakeTimers();
  written = 0;
});
afterEach(() => vi.useRealTimers());

describe("ChangeStream over the mock server", () => {
  it("backfills, goes live, and resumes by seq across drops with no gaps or duplicates", async () => {
    const srv = new MockServer({ historyMinutes: 0, latencyMs: 5 });
    write(srv, 30);
    const c = collect();
    const subs: unknown[] = [];
    const st = new ChangeStream({ connect: spyConnect(srv.connect, subs), sink: c.sink, backfill: 10, backoff: () => 50 });
    st.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(st.state.status).toBe("live");
    expect(seqs(c.got)).toEqual(range(21, 30));
    expect(c.backfill).toEqual(range(21, 30));

    for (let round = 0; round < 6; round++) {
      write(srv, 3); // live
      await vi.advanceTimersByTimeAsync(10);
      srv.dropAll();
      write(srv, 4 + round); // lands while the tab is away
      await vi.advanceTimersByTimeAsync(200);
      expect(st.state.status).toBe("live");
    }
    write(srv, 2);
    await vi.advanceTimersByTimeAsync(20);

    const all = seqs(c.got);
    expect(all).toEqual(range(21, srv.head));
    expect(new Set(all).size).toBe(all.length);
    expect(c.resets).toEqual([]);
    // Every reconnect resumed after the last seq it had seen (never from scratch, never a dupe).
    const afters = subs.map((s) => (s as { after: number | null }).after);
    expect(afters[0]).toBeNull();
    for (const a of afters.slice(1)) expect(typeof a).toBe("number");
    expect(afters.slice(1)).toEqual([...afters.slice(1)].sort((a, b) => (a as number) - (b as number)));
    st.stop();
  });

  it("drops duplicates and out-of-order repeats the server sends, delivering ascending", async () => {
    let h: CwSocketHandlers | null = null;
    const connect: CwConnect = (hh) => {
      h = hh;
      queueMicrotask(() => hh.open());
      return { send() {}, close() {} };
    };
    const c = collect();
    const st = new ChangeStream({ connect, sink: c.sink, after: 4 });
    st.start();
    await vi.advanceTimersByTimeAsync(0);
    const ev = (seq: number) => ({ ...draft(seq), seq, id: `a${seq}`, at: "2026-10-16T08:00:00Z", recorded_at: null });
    h!.message(JSON.stringify({ type: "hello", head: 9 }));
    h!.message(JSON.stringify({ type: "events", items: [ev(6), ev(5), ev(4), ev(6), ev(3)] }));
    h!.message(JSON.stringify({ type: "events", items: [ev(5), ev(7)] }));
    h!.message("not json");
    h!.message(JSON.stringify({ type: "events", items: [{ seq: "x" }, ev(8)] }));
    expect(seqs(c.got)).toEqual([5, 6, 7, 8]);
    expect(st.state.lastSeq).toBe(8);
    st.stop();
  });

  it("too far behind: the server says reset, the sink hears it, and the stream re-backfills", async () => {
    const srv = new MockServer({ historyMinutes: 0, latencyMs: 1, resumeCap: 5 });
    write(srv, 8);
    const c = collect();
    const st = new ChangeStream({ connect: srv.connect, sink: c.sink, backfill: 3, backoff: () => 10 });
    st.start();
    await vi.advanceTimersByTimeAsync(20);
    expect(seqs(c.got)).toEqual([6, 7, 8]);
    srv.dropAll();
    write(srv, 20); // 20 > the resume cap of 5
    await vi.advanceTimersByTimeAsync(50);
    expect(c.resets).toEqual(["behind"]);
    expect(seqs(c.got)).toEqual([6, 7, 8, 26, 27, 28]);
    expect(st.state.lastSeq).toBe(28);
    st.stop();
  });

  it("4401 is signed out (no retry); 4404 is a server without ChangeWatch (retried in 30 s); others back off to offline", async () => {
    const attempts: number[] = [];
    let code = 4401;
    const connect: CwConnect = (h) => {
      attempts.push(Date.now());
      queueMicrotask(() => h.closed(code, "refused"));
      return { send() {}, close() {} };
    };
    const c = collect();
    const st = new ChangeStream({ connect, sink: c.sink, backoff: () => 100 });
    st.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(st.state.status).toBe("unauthorized");
    expect(attempts.length).toBe(1);

    st.stop();
    code = 4404;
    st.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(st.state.status).toBe("unavailable");
    expect(attempts.length).toBe(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(attempts.length).toBe(3);

    st.stop();
    code = 1006;
    st.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(st.state.status).toBe("offline");
    st.retry();
    expect(attempts.length).toBeGreaterThan(5);
    st.stop();
  });

  it("an error frame for an ended sign-in stops; silence past the stale limit reconnects", async () => {
    const opened: CwSocketHandlers[] = [];
    const connect: CwConnect = (h) => {
      opened.push(h);
      queueMicrotask(() => h.open());
      return { send() {}, close() {} };
    };
    const c = collect();
    const st = new ChangeStream({ connect, sink: c.sink, backoff: () => 10, staleMs: 1000 });
    st.start();
    await vi.advanceTimersByTimeAsync(0);
    opened[0].message('{"type":"hello","head":0}');
    expect(st.state.status).toBe("live");
    await vi.advanceTimersByTimeAsync(1100);
    expect(opened.length).toBe(2);
    opened[1].message('{"type":"error","error":{"code":"unauthorized","message":"key revoked"}}');
    expect(st.state).toMatchObject({ status: "unauthorized", error: "key revoked" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(opened.length).toBe(2);
    st.stop();
  });

  it("server-side filters: the subscribe carries them and the mock honours them", async () => {
    const srv = new MockServer({ historyMinutes: 0, latencyMs: 1 });
    srv.write([draft(1), draft(2, { op: "add", entity_type: "lot" }), draft(3, { actor: MOCK_ACTORS.qrSim })]);
    const c = collect();
    const subs: unknown[] = [];
    const st = new ChangeStream({ connect: spyConnect(srv.connect, subs), sink: c.sink, filters: { op: ["add"], q: "" } });
    st.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(subs[0]).toMatchObject({ type: "subscribe", after: null, filters: { op: ["add"] } });
    expect(c.got.map((e) => e.entity_type)).toEqual(["lot"]);
    st.setFilters({ actor_kind: ["sim"] });
    await vi.advanceTimersByTimeAsync(10);
    expect(c.resets).toEqual(["filters"]);
    expect(c.got.map((e) => e.seq)).toEqual([2, 3]);
    st.stop();
    expect(matchesFilters(c.got[1], { q: "QR-SIM" })).toBe(true);
    expect(matchesFilters(c.got[1], { q: "orb-cut" })).toBe(false);
  });
});

describe("the mock's scenarios", () => {
  it("writes realistic, parseable events from people, agents and sims", async () => {
    const srv = new MockServer({ historyMinutes: 30, latencyMs: 0 });
    expect(srv.head).toBeGreaterThan(30);
    const kinds = new Set(srv.log.map((e) => e.actor.kind));
    const types = new Set(srv.log.map((e) => e.entity_type));
    for (const k of ["person", "sim"]) expect(kinds.has(k as never)).toBe(true);
    for (const t of ["serial", "commissioning", "work_order"]) expect(types.has(t)).toBe(true);
    expect(srv.log.some((e) => e.scenario?.startsWith("omega-demo/QRSIM-"))).toBe(true);
    expect(srv.log.every((e) => e.label !== "P3-QRSIM-0012")).toBe(true); // the demo's hero stays untouched
    for (const e of srv.log) expect(parseEvent(JSON.parse(JSON.stringify(e)))).toEqual(e);
    const seq = srv.log.map((e) => e.seq);
    expect(seq).toEqual(range(1, srv.head));
    const page = srv.list({ limit: 5 });
    expect(page.items.map((e) => e.seq)).toEqual(range(srv.head - 4, srv.head).reverse());
    expect(page.more).toBe(true);
    expect(srv.list({ after: srv.head - 2 }).items.map((e) => e.seq)).toEqual([srv.head - 1, srv.head]);
  });
});

describe("transports", () => {
  it("desktop: Rust's socket through Tauri events and invokes, batched sends, only its own events", async () => {
    vi.useRealTimers();
    const invoke = vi.fn(async (_cmd: string, _args?: unknown) => true);
    const listen = vi.fn(async () => {});
    const listener = (e: { payload: unknown }) => dispatchCw(e.payload as never);
    const h = { open: vi.fn(), message: vi.fn(), closed: vi.fn() };
    const sock = tauriConnect(invoke as never, listen as never)(h);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("changewatch_ws_open", expect.objectContaining({ socket: expect.any(String) })));
    expect(listen).toHaveBeenCalled();
    const socket = (invoke.mock.calls[0][1] as { socket: string }).socket;
    listener({ payload: { socket: "someone-else", kind: "open" } });
    expect(h.open).not.toHaveBeenCalled();
    listener({ payload: { socket, kind: "open" } });
    expect(h.open).toHaveBeenCalled();
    sock.send("a");
    sock.send("b");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("changewatch_ws_send", { socket, frames: ["a", "b"] }));
    listener({ payload: { socket, kind: "message", text: '{"type":"ping"}' } });
    expect(h.message).toHaveBeenCalledWith('{"type":"ping"}');
    listener({ payload: { socket, kind: "closed", code: 4403, reason: "revoked" } });
    expect(h.closed).toHaveBeenCalledWith(4403, "revoked");
    sock.close();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("changewatch_ws_close", { socket }));
  });

  it("web: the browser WebSocket, text frames, close codes passed through", async () => {
    vi.useRealTimers();
    const made: FakeWs[] = [];
    class FakeWs {
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onclose: ((e: { code: number; reason: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      sent: string[] = [];
      readyState = 0;
      constructor(public url: string) {
        made.push(this);
      }
      send(t: string) {
        this.sent.push(t);
      }
      close() {
        this.onclose?.({ code: 1000, reason: "" });
      }
    }
    const h = { open: vi.fn(), message: vi.fn(), closed: vi.fn() };
    const sock = browserConnect("wss://os.test/api/v1/changewatch/ws", FakeWs as never)(h);
    const ws = made[0];
    expect(ws.url).toBe("wss://os.test/api/v1/changewatch/ws");
    ws.readyState = 1;
    ws.onopen?.();
    expect(h.open).toHaveBeenCalled();
    sock.send('{"type":"subscribe"}');
    expect(ws.sent).toEqual(['{"type":"subscribe"}']);
    ws.onmessage?.({ data: '{"type":"ping"}' });
    expect(h.message).toHaveBeenCalledWith('{"type":"ping"}');
    ws.onclose?.({ code: 1006, reason: "gone" });
    expect(h.closed).toHaveBeenCalledWith(1006, "gone");
  });

  it("poll (the dev proxy has no WebSocket): the same frames from GET /changewatch", async () => {
    const srv = new MockServer({ historyMinutes: 0, latencyMs: 0 });
    write(srv, 12);
    const get = vi.fn(async (q: Record<string, string | number>) => srv.list({ after: q.after != null ? Number(q.after) : null, limit: Number(q.limit ?? 100) }));
    const c = collect();
    const st = new ChangeStream({ connect: pollConnect({ get, intervalMs: 100 }), sink: c.sink, backfill: 5 });
    st.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(seqs(c.got)).toEqual(range(8, 12));
    write(srv, 3);
    await vi.advanceTimersByTimeAsync(150);
    expect(seqs(c.got)).toEqual(range(8, 15));
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ after: 12 }));
    st.stop();
  });

  it("poll follows the server's cursor past filtered-out pages instead of asking again", async () => {
    const pages = [
      { items: [], head: 900, more: false, cursor: null },
      { items: [], head: 900, more: true, cursor: 500 },
      { items: [], head: 900, more: false, cursor: 900 },
    ];
    const get = vi.fn(async () => pages.shift() ?? { items: [], head: 900, more: false, cursor: 900 });
    const c = collect();
    const st = new ChangeStream({ connect: pollConnect({ get, intervalMs: 1000 }), sink: c.sink, after: 0, filters: { op: ["remove"] } });
    st.start();
    await vi.advanceTimersByTimeAsync(1500);
    const afters = get.mock.calls.map((a) => (a as unknown[])[0] as { after?: number });
    expect(afters.slice(0, 3).map((q) => q.after)).toEqual([0, 0, 500]);
    expect(afters.slice(0, 3).every((q) => (q as { op?: string }).op === "remove")).toBe(true);
    expect(c.got).toEqual([]);
    st.stop();
  });
});

describe("wire types", () => {
  it("parses frames leniently and derives op from the action when it's missing", () => {
    expect(parseFrame('{"type":"hello","head":5}')).toEqual({ type: "hello", head: 5 });
    expect(parseFrame('{"type":"wat"}')).toBeNull();
    const e = parseEvent({ seq: 3, id: "a", at: "2026-10-16T08:00:00Z", action: "serial.created", entity_type: "serial", entity_id: "x", actor: { kind: "person", name: "a@b" } });
    expect(e).toMatchObject({ seq: 3, op: "add", changes: [], scenario: null, link: null, label: null });
    expect(parseEvent({ seq: 1.5 })).toBeNull();
    expect(listQuery({ op: ["add", "edit"], entity_type: [], q: "  lot ", limit: 9000, after: 4 })).toEqual({ after: 4, limit: 500, op: "add,edit", q: "lot" });
  });
});
