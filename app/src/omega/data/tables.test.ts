import { describe, expect, it } from "vitest";
import { applyDelta, fromEntities, isEmptyDelta, Table, toEntities } from "./tables";

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}` }));

describe("Table", () => {
  it("serves the parsed array untouched until something changes", () => {
    const list = rows(3);
    const t = new Table(list);
    expect(t.rows()).toBe(list);
    expect(t.size).toBe(3);
    t.set("r9", { id: "r9" });
    expect(t.rows()).not.toBe(list);
    expect(t.rows().map((r) => r.id)).toEqual(["r0", "r1", "r2", "r9"]);
  });

  it("finishes an index begun in slices", () => {
    const t = new Table(rows(10));
    expect(t.indexSome(4)).toBe(false);
    expect(t.indexSome(4)).toBe(false);
    expect(t.get("r9")).toEqual({ id: "r9" });
    expect(t.indexSome(4)).toBe(true);
    expect(t.size).toBe(10);
  });
});

describe("applyDelta", () => {
  it("upserts, removes and reports touched types", () => {
    const tables = fromEntities({ parts: rows(2) });
    const changed = applyDelta(tables, { seq: 2, upserts: { parts: [{ id: "r1", x: 1 } as never], sites: [{ id: "s" }] }, removed: { parts: ["r0"], ghosts: ["g"] }, touched: { serials: ["x"], scans: [] } });
    expect([...changed].sort()).toEqual(["parts", "serials", "sites"]);
    expect(toEntities(tables)).toEqual({ parts: [{ id: "r1", x: 1 }], sites: [{ id: "s" }] });
  });

  it("knows an empty delta", () => {
    expect(isEmptyDelta({ seq: 3, upserts: {}, removed: { parts: [] }, touched: {} })).toBe(true);
    expect(isEmptyDelta({ seq: 3, touched: { serials: ["a"] } })).toBe(false);
  });
});
