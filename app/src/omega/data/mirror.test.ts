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
  it("decodes a 50k-row os_mirror in ≤ 40 ms; deltas stay O(changed)", () => {
    const rows = Array.from({ length: 50_000 }, (_, i) => ({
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
    const store = new MirrorStore(fakeData());
    const ms = (fn: () => void) => {
      const t0 = performance.now();
      fn();
      return performance.now() - t0;
    };
    const runs = Array.from({ length: 5 }, () => ms(() => store.replace(decodeMirror(bytes.buffer)))).sort((a, b) => a - b);
    const index = ms(() => store.table("stock_levels").index());
    const delta = ms(() => store.delta({ seq: 2, upserts: { stock_levels: rows.slice(0, 100).map((r) => ({ ...r, qty: 99 })) } }));
    const first = ms(() => store.rows("stock_levels"));
    console.log(
      `[perf] os_mirror 50k rows (${(bytes.length / 1e6).toFixed(1)} MB): decode+load best ${runs[0].toFixed(1)} ms, median ${runs[2].toFixed(1)} ms; ` +
        `idle id index ${index.toFixed(1)} ms; 100-row delta ${delta.toFixed(2)} ms; rows() after delta ${first.toFixed(1)} ms`,
    );
    expect(store.counts().stock_levels).toBe(50_000);
    // Best of 5 (GC of earlier parses lands in the median). Shared CI runners get 4x headroom; the log keeps the number.
    const slack = process.env.CI ? 4 : 1;
    expect(runs[0]).toBeLessThanOrEqual(40 * slack);
    expect(delta).toBeLessThan(5 * slack);
  });
});
