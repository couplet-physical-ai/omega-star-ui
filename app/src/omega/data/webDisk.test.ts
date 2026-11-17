// The web build's mirror on disk (IndexedDB, faked here): the copy round-trips, a write is one transaction of
// the changed types, a damaged copy reads as none, and the writer is debounced, capped and cancellable.
import { IDBFactory, IDBKeyRange as FakeKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fromEntities, type Tables } from "./tables";
import { DiskWriter, idbDisk, MAX_ROWS, ownerKey, readAccount, writeAccount, type MirrorDisk } from "./webDisk";

const OWNER = ownerKey("https://omegastar.exowatt.com", "p1")!;

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", FakeKeyRange);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const write = (o: Partial<Parameters<MirrorDisk["save"]>[1]>) => ({ replace: false, seq: 1, savedAt: "2026-11-17T10:42:00.000Z", tables: {}, removed: [], types: [], ...o });

describe("idbDisk", () => {
  it("round-trips a snapshot, then a delta's types only, per server + person", async () => {
    const d = idbDisk();
    expect(await d.load(OWNER)).toBeNull();
    await d.save(OWNER, write({ replace: true, seq: 7, tables: { parts: [{ id: "a" }], sites: [{ id: "s" }] }, types: ["parts", "sites"] }));
    await d.save(OWNER, write({ seq: 9, tables: { parts: [{ id: "a" }, { id: "b" }] }, removed: ["sites"], types: ["parts"] }));
    expect(await d.load(OWNER)).toEqual({ seq: 9, savedAt: "2026-11-17T10:42:00.000Z", entities: { parts: [{ id: "a" }, { id: "b" }] } });
    // Another person, or the same person on another server, is another copy.
    expect(await d.load(ownerKey("https://omegastar.exowatt.com", "p2")!)).toBeNull();
    expect(await d.load(ownerKey("http://localhost:8080", "p1")!)).toBeNull();
    await d.drop(OWNER);
    expect(await d.load(OWNER)).toBeNull();
  });

  it("a snapshot replaces the whole copy; a copy missing a type's rows is no copy", async () => {
    const d = idbDisk();
    await d.save(OWNER, write({ replace: true, seq: 3, tables: { parts: [{ id: "a" }], faults: [{ id: "f" }] }, types: ["parts", "faults"] }));
    await d.save(OWNER, write({ replace: true, seq: 4, tables: { sites: [{ id: "s" }] }, types: ["sites"] }));
    expect((await d.load(OWNER))?.entities).toEqual({ sites: [{ id: "s" }] });
    await d.save(OWNER, write({ seq: 5, tables: {}, types: ["sites", "people"] }));
    expect(await d.load(OWNER)).toBeNull();
  });

  it("drops the person's offline plugin files with their mirror", async () => {
    const del = vi.fn(async () => true);
    vi.stubGlobal("caches", { delete: del });
    await idbDisk().drop(OWNER);
    expect(del).toHaveBeenCalledWith("omega-star-plugins");
  });

  it("without IndexedDB keeps nothing and never throws", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const d = idbDisk();
    await d.save(OWNER, write({ replace: true, seq: 1, tables: { parts: [] }, types: ["parts"] }));
    expect(await d.load(OWNER)).toBeNull();
  });
});

describe("DiskWriter", () => {
  function setup(tables: Tables, seq = 5) {
    const saves: Parameters<MirrorDisk["save"]>[1][] = [];
    const drops: string[] = [];
    const disk: MirrorDisk = { load: async () => null, save: async (_o, w) => void saves.push(w), drop: async (o) => void drops.push(o) };
    const view = { owner: OWNER as string | null, tables, seq, savedAt: "t" };
    return { saves, drops, view, w: new DiskWriter(disk, () => view, 10) };
  }

  it("coalesces marks into one write of the changed types (removed ones named), after the debounce", async () => {
    const s = setup(fromEntities({ parts: [{ id: "a" }], sites: [] }));
    s.w.mark(["parts"]);
    s.w.mark(["serials"]);
    expect(s.saves).toHaveLength(0);
    await vi.waitFor(() => expect(s.saves).toHaveLength(1));
    expect(s.saves[0]).toMatchObject({ replace: false, seq: 5, tables: { parts: [{ id: "a" }] }, removed: ["serials"], types: ["parts", "sites"] });
    s.w.mark("all");
    s.w.mark(["parts"]);
    await s.w.flush();
    expect(s.saves[1]).toMatchObject({ replace: true, tables: { parts: [{ id: "a" }], sites: [] } });
    s.w.mark([]);
    await s.w.flush();
    expect(s.saves[2]).toMatchObject({ replace: false, tables: {}, removed: [] });
  });

  it("writes nothing for nobody or an empty mirror, drops a copy past the cap, and a cancel loses what was pending", async () => {
    const s = setup(fromEntities({ parts: [{ id: "a" }] }));
    s.view.owner = null;
    s.w.mark("all");
    await s.w.flush();
    s.view.owner = OWNER;
    s.view.seq = 0;
    await s.w.flush();
    expect(s.saves).toHaveLength(0);
    s.view.seq = 5;
    s.w.cancel();
    await s.w.flush();
    expect(s.saves).toHaveLength(0);
    s.view.tables = new Map([["parts", { size: MAX_ROWS + 1, rows: () => [] }]]) as unknown as Tables;
    s.w.mark("all");
    await s.w.flush();
    expect(s.drops).toEqual([OWNER]);
    expect(s.saves).toHaveLength(0);
  });
});

describe("the saved account", () => {
  it("is who signed in, per server, never a credential", () => {
    writeAccount({ server: "https://a", email: "ada@exowatt.com", name: "Ada", personId: "p1", via: "session" });
    expect(readAccount("https://a")?.personId).toBe("p1");
    expect(readAccount("https://b")).toBeNull();
    expect(Object.keys(JSON.parse(localStorage.getItem("omega-star.os-web.account.v1")!)).sort()).toEqual(["email", "name", "personId", "server", "via"]);
    writeAccount(null);
    expect(readAccount("https://a")).toBeNull();
  });
});
