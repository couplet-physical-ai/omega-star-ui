import { describe, expect, it } from "vitest";
import { MirrorStore } from "./mirror";
import { decodeMirror } from "./desktop";
import { fakeData, signedInStatus } from "./fake";
import { subscribe } from "../storeEvents";
import type { OsMirror, Row } from "./types";

const part = (id: string, name = id) => ({ id, part_number: `PN-${id}`, name }) as unknown as Row;
const flush = () => new Promise((r) => setTimeout(r, 0));

async function started(m: OsMirror = { seq: 5, entities: { parts: [part("a"), part("b")], sites: [{ id: "s1" }] } }) {
  const fake = fakeData({ status: signedInStatus(), mirror: m });
  const store = new MirrorStore(fake);
  store.start();
  await store.ready();
  return { fake, store };
}

describe("MirrorStore", () => {
  it("loads os_mirror on start and indexes rows by id", async () => {
    const { store } = await started();
    expect(store.meta.loaded).toBe(true);
    expect(store.seq).toBe(5);
    expect(store.rows("parts").map((r) => r.id)).toEqual(["a", "b"]);
    expect(store.row("sites", "s1")).toEqual({ id: "s1" });
    expect(store.counts()).toEqual({ parts: 2, sites: 1 });
  });

  it("applies a delta to its rows only and bumps only the types it changed", async () => {
    const { fake, store } = await started();
    const sitesBefore = store.rows("sites");
    const partsV = store.version("parts");
    const hits: string[] = [];
    store.subscribe("parts", () => hits.push("parts"));
    store.subscribe("sites", () => hits.push("sites"));
    const b = store.row("parts", "b");
    fake.emitDelta({ seq: 6, upserts: { parts: [part("a", "renamed"), part("c")] }, removed: {}, touched: {} });
    expect(hits).toEqual(["parts"]);
    expect(store.version("parts")).toBe(partsV + 1);
    expect(store.rows("sites")).toBe(sitesBefore);
    expect(store.row("parts", "b")).toBe(b);
    expect(store.rows("parts").map((r) => (r as unknown as { name: string }).name)).toEqual(["renamed", "b", "c"]);
    fake.emitDelta({ seq: 7, removed: { parts: ["a"] } });
    expect(store.rows("parts").map((r) => r.id)).toEqual(["b", "c"]);
    expect(store.seq).toBe(7);
  });

  it("returns the same rows array until the type changes", async () => {
    const { fake, store } = await started();
    const a = store.rows("parts");
    expect(store.rows("parts")).toBe(a);
    fake.emitDelta({ seq: 6, touched: { serials: ["x"] } });
    expect(store.rows("parts")).toBe(a);
    expect(store.version("serials")).toBe(1);
  });

  it("ignores deltas it has already seen", async () => {
    const { fake, store } = await started();
    fake.emitDelta({ seq: 5, upserts: { parts: [part("zz")] } });
    expect(store.row("parts", "zz")).toBeNull();
  });

  it("os_reset re-reads the mirror and replays deltas that arrive while it loads", async () => {
    const { fake, store } = await started();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fake.mirror = async () => (await gate, { seq: 10, entities: { parts: [part("n")] } });
    fake.emitReset();
    fake.emitDelta({ seq: 9, upserts: { parts: [part("old")] } }); // already in the new mirror's seq
    fake.emitDelta({ seq: 11, upserts: { parts: [part("new")] } });
    expect(store.row("parts", "a")).not.toBeNull(); // the old mirror stays until the new one lands
    release();
    await flush();
    expect(store.rows("parts").map((r) => r.id)).toEqual(["n", "new"]);
    expect(store.rows("sites")).toEqual([]);
    expect(store.seq).toBe(11);
  });

  it("local changes roll back unless the server replaced the row meanwhile", async () => {
    const { fake, store } = await started();
    const before = store.row("parts", "a");
    const { undo } = store.local([{ type: "parts", row: part("a", "optimistic") as never }, { type: "parts", row: part("tmp") as never }]);
    expect((store.row("parts", "a") as unknown as { name: string }).name).toBe("optimistic");
    undo();
    expect(store.row("parts", "a")).toBe(before);
    expect(store.row("parts", "tmp")).toBeNull();

    const { undo: undo2 } = store.local([{ type: "parts", row: part("a", "optimistic") as never }]);
    fake.emitDelta({ seq: 6, upserts: { parts: [part("a", "server")] } });
    undo2();
    expect((store.row("parts", "a") as unknown as { name: string }).name).toBe("server");
  });

  it("keeps pending local rows across a mirror reload", async () => {
    const { fake, store } = await started();
    const { undo } = store.local([{ type: "parts", row: part("p", "pending") as never }]);
    fake.emitReset({ seq: 9, entities: { parts: [part("a")] } });
    await flush();
    expect(store.row("parts", "p")).not.toBeNull();
    undo();
    expect(store.row("parts", "p")).toBeNull();
    expect(store.row("parts", "a")).not.toBeNull();
  });

  it("announces server changes on the store bus as os/<type>, origin server", async () => {
    const { fake } = await started();
    const seen: string[] = [];
    const off = subscribe("os/", (c) => seen.push(`${c.key}:${c.origin}`));
    fake.emitDelta({ seq: 6, upserts: { parts: [part("q")] }, touched: { serials: ["s"] } });
    off();
    expect(seen).toEqual(["os/parts:server", "os/serials:server"]);
  });

  it("tracks the status", async () => {
    const { fake, store } = await started();
    expect(store.meta.statusKnown).toBe(true);
    fake.setStatus({ online: false });
    expect(store.status.online).toBe(false);
  });
});

describe("os_mirror decode + apply speed", () => {
  // The bounds were 40 ms (decode + load) and 5 ms (a 100-row delta) of wall time: they failed whenever the box was
  // busy. What they protected: loading costs nothing per row beyond the parse (rows aren't copied or transformed)
  // and a delta costs what changed, never the table (no rescan or rebuild). Field reads on the stored rows say both
  // without a clock; past the bound a read throws, so a quadratic change fails at once instead of running for minutes.
  it("loads a 50k-row os_mirror with no per-row work beyond its id index; a 100-row delta reads only what changed", () => {
    const N = 50_000;
    const rows = Array.from({ length: N }, (_, i) => ({
      id: `0192f0c4-${String(i).padStart(4, "0")}-7abc-8def-${String(i).padStart(12, "0")}`,
      part_id: "0192f0c4-0000-7abc-8def-000000000001",
      location_id: "0192f0c4-0000-7abc-8def-000000000002",
      lot_id: null,
      serial_id: null,
      qty: i % 17,
      last_move_id: "0192f0c4-0000-7abc-8def-000000000003",
      updated_at: "2026-10-15T10:42:00.123456Z",
    }));
    const bytes = new TextEncoder().encode(JSON.stringify({ seq: 1, entities: { stock_levels: rows } }));
    const t0 = performance.now();
    const parsed = decodeMirror(bytes.buffer) as { seq: number; entities: { stock_levels: Row[] } };
    const parseMs = performance.now() - t0;
    const reads = { n: 0, cap: 0 };
    const read = (o: Row, k: string | symbol, rc: unknown) => {
      if (++reads.n > reads.cap) throw new Error(`more than ${reads.cap} field reads: the work grows faster than what changed`);
      return Reflect.get(o, k, rc);
    };
    parsed.entities.stock_levels = parsed.entities.stock_levels.map((r) => new Proxy(r, { get: read }));
    const store = new MirrorStore(fakeData());
    const phase = (cap: number, fn: () => void) => ((reads.n = 0), (reads.cap = cap), fn(), reads.n);
    const load = phase(LOAD_READS_PER_ROW * N, () => store.replace(parsed));
    const index = phase(INDEX_READS_PER_ROW * N, () => store.table("stock_levels").index());
    const delta = phase(DELTA_READS, () => store.delta({ seq: 2, upserts: { stock_levels: rows.slice(-100).map((r) => ({ ...r, qty: 99 })) } }));
    const after = phase(DELTA_READS, () => store.rows("stock_levels"));
    console.log(`[perf] os_mirror 50k rows (${(bytes.length / 1e6).toFixed(1)} MB): parse ${parseMs.toFixed(1)} ms; field reads: load ${load}, id index ${index}, 100-row delta ${delta}, rows() after ${after}`);
    reads.cap = Infinity;
    expect(store.counts().stock_levels).toBe(N);
    expect(store.table("stock_levels").get(rows[N - 1].id)).toMatchObject({ qty: 99 });
    // Liveness only (a hang fails, a busy box doesn't).
    expect(performance.now() - t0).toBeLessThan(30_000);
  }, 60_000);
});

/** Today 0 (rows are kept as parsed); a per-row copy or transform reads every field (8+). */
const LOAD_READS_PER_ROW = 2;
/** Today 1 (the id). */
const INDEX_READS_PER_ROW = 2;
/** Today 0 (the index takes the new rows); a rescan or rebuild of the table reads 50,000. */
const DELTA_READS = 1_000;
