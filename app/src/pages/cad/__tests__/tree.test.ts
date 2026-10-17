// The parts tree as people read it: one-child wrappers fold into one row, identical siblings into "×N".
import { describe, expect, it } from "vitest";
import { partsInside, partsTree, pathTo } from "../tree";
import type { TreeNode } from "../viewer";

let n = 0;
const node = (name: string, children: TreeNode[] = [], mesh = !children.length): TreeNode => ({ id: `id${n++}`, name, mesh, children });

describe("partsTree", () => {
  const caps = Array.from({ length: 9 }, () => node("C_0805_2012Metric", [node("C_0805_2012Metric", [node("C_0805_2012Metric")])]));
  const base = node("P3 Base", [node("Body")]);
  const root = node("P3_1", [base, node("Board", caps)]);
  const t = partsTree(root);

  it("folds a chain of one-child wrappers into one row, keeping every id for picks", () => {
    const b = t.children.find((c) => c.name === "P3 Base")!;
    expect(b.children).toEqual([]);
    expect(b.ids).toHaveLength(2);
  });

  it("groups identical siblings into one ×N row, with the copies inside", () => {
    const board = t.children.find((c) => c.name === "Board")!;
    expect(board.children).toHaveLength(1);
    const g = board.children[0];
    expect(g.copies).toHaveLength(9);
    expect(g.children.map((c) => c.name).slice(0, 2)).toEqual(["C_0805_2012Metric #1", "C_0805_2012Metric #2"]);
    expect(partsInside(board)).toBe("9 parts inside");
    expect(partsInside(g)).toBe("9 copies, 9 parts in all");
  });

  it("finds the rows to open for a pick deep inside", () => {
    const deep = caps[4].children[0].children[0].id;
    const board = t.children.find((c) => c.name === "Board")!;
    expect(pathTo(t, deep)).toEqual([t.key, board.key, board.children[0].key]);
    expect(t.parts).toBe(10);
  });
});
