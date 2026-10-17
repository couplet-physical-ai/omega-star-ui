// The parts tree as people read it: a chain of one-child wrappers is one row, identical siblings
// are one "×9" row, and every row knows how many parts it holds. Pure, so it is tested without a GPU.

import type { TreeNode } from "./viewer";

export interface PartRow {
  /** stable React key and DOM key */
  key: string;
  /** what select / hide / isolate act on: the top of the chain ("" for a group of copies) */
  id: string;
  /** every scene id the row stands for (the chain), to match a pick deep inside it */
  ids: string[];
  name: string;
  /** the full chain, for the tooltip, when it was shortened */
  path?: string;
  /** meshes inside, this row's own included */
  parts: number;
  children: PartRow[];
  /** a group of identical siblings: their ids (tops of chains) */
  copies?: string[];
}

const GENERIC = new Set(["", "Body", "Group", "Scene", "Root", "root", "Object"]);

function parts(n: TreeNode): number {
  return (n.mesh ? 1 : 0) + n.children.reduce((s, c) => s + parts(c), 0);
}

function row(n: TreeNode): PartRow {
  const chain = [n];
  let end = n;
  while (end.children.length === 1 && !end.mesh) {
    end = end.children[0];
    chain.push(end);
  }
  const names = chain.map((c) => c.name).filter((x, i, all) => all.indexOf(x) === i);
  const meaningful = names.filter((x) => !GENERIC.has(x));
  const name = meaningful[0] ?? names[0] ?? "Part";
  return {
    key: n.id,
    id: n.id,
    ids: chain.map((c) => c.id),
    name,
    path: meaningful.length > 1 ? meaningful.join(" › ") : undefined,
    parts: parts(n),
    children: groupCopies(end.children.map(row)),
  };
}

/** Identical siblings (same name, same part count) become one row with the copies inside. */
function groupCopies(rows: PartRow[]): PartRow[] {
  const by = new Map<string, PartRow[]>();
  for (const r of rows) {
    const k = `${r.name}\u0000${r.parts}`;
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  const out: PartRow[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const k = `${r.name}\u0000${r.parts}`;
    const same = by.get(k)!;
    if (same.length < 2) {
      out.push(r);
      continue;
    }
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      key: `copies:${same[0].id}`,
      id: "",
      ids: same.flatMap((s) => s.ids),
      name: r.name,
      parts: same.reduce((s, x) => s + x.parts, 0),
      children: same.map((s, i) => ({ ...s, name: `${s.name} #${i + 1}` })),
      copies: same.map((s) => s.id),
    });
  }
  return out;
}

export function partsTree(root: TreeNode): PartRow {
  const r = row(root);
  // STEP names the top assembly's single instance "<name> 1": the model is just "<name>".
  return / 1$/.test(r.name) && r.name.length > 2 ? { ...r, name: r.name.slice(0, -2) } : r;
}

/** "15 parts inside" for the count's tooltip. */
export function partsInside(r: PartRow): string {
  return r.copies ? `${r.copies.length} copies, ${r.parts} parts in all` : `${r.parts} ${r.parts === 1 ? "part" : "parts"} inside`;
}

/** The rows on the way to `id` (to open them when a pick lands deep inside). */
export function pathTo(root: PartRow, id: string): string[] {
  const walk = (r: PartRow, trail: string[]): string[] | null => {
    if (!r.copies && r.ids.includes(id)) return trail;
    for (const c of r.children) {
      const t = walk(c, [...trail, r.key]);
      if (t) return t;
    }
    return null;
  };
  return walk(root, []) ?? [];
}
