// Block diff of two doc JSONs for version compare. Blocks pair by blockId (moves detected), others by content;
// matching containers recurse, changed textblocks get a word diff as `diffIns`/`diffDel` marks.
import type { JNode, JMark } from "../static/render";

export type DiffKind = "added" | "removed" | "changed" | "moved";
/** A JNode whose `diff` is a DiffKind (set on added, removed, changed and moved nodes). */
export type DiffNode = JNode;

export interface DiffSummary {
  added: number;
  removed: number;
  changed: number;
  moved: number;
}

const WORD_DIFF = new Set(["paragraph", "heading", "decisionItem", "codeBlock", "mathBlock", "diagram"]);
const MAX_TOKENS = 1500;
const MAX_EDIT = 1000;

const idOf = (n: JNode): string | null => (typeof n.attrs?.blockId === "string" ? (n.attrs.blockId as string) : null);
const stable = (n: unknown): string => JSON.stringify(n, (k, v) => (k === "blockId" ? undefined : v));
const keyOf = (n: JNode): string => idOf(n) ?? `h:${stable(n)}`;

type Op = { op: "eq"; a: number; b: number } | { op: "del"; a: number } | { op: "ins"; b: number };

/** Myers O((N+M)D) diff over keys; null when the edit distance is too large (caller replaces wholesale). */
export function myers(a: string[], b: string[], maxD = MAX_EDIT): Op[] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, maxD);
  const off = max + 1;
  let v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice());
    const next = v.slice();
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]);
      let x = down ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      next[off + k] = x;
      if (x >= n && y >= m) return backtrack(trace, off, n, m, d);
    }
    v = next;
  }
  return null;
}

function backtrack(trace: Int32Array[], off: number, n: number, m: number, dEnd: number): Op[] {
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = dEnd; d > 0; d -= 1) {
    const v = trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]);
    const pk = down ? k + 1 : k - 1;
    const px = v[off + pk];
    const py = px - pk;
    while (x > px + (down ? 0 : 1) && y > py + (down ? 1 : 0)) ops.push({ op: "eq", a: --x, b: --y });
    if (down) ops.push({ op: "ins", b: --y });
    else ops.push({ op: "del", a: --x });
  }
  while (x > 0 && y > 0) ops.push({ op: "eq", a: --x, b: --y });
  return ops.reverse();
}

interface Token {
  key: string;
  node: JNode;
}

/** Inline content → word/space/atom tokens, each carrying its marks. */
function tokens(content: JNode[]): Token[] {
  const out: Token[] = [];
  for (const n of content) {
    if (n.type !== "text") {
      out.push({ key: `@${stable(n)}`, node: n });
      continue;
    }
    for (const part of (n.text ?? "").match(/\s+|[\p{L}\p{N}_'-]+|[^\s\p{L}\p{N}_'-]/gu) ?? []) {
      out.push({ key: `${part}\u0000${JSON.stringify(n.marks ?? [])}`, node: { type: "text", text: part, marks: n.marks } });
    }
  }
  return out;
}

function withMark(n: JNode, type: string): JNode {
  return { ...n, marks: [...((n.marks ?? []) as JMark[]), { type }] };
}

function mergeText(nodes: JNode[]): JNode[] {
  const out: JNode[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (prev && prev.type === "text" && n.type === "text" && JSON.stringify(prev.marks ?? []) === JSON.stringify(n.marks ?? [])) {
      out[out.length - 1] = { ...prev, text: (prev.text ?? "") + (n.text ?? "") };
    } else out.push(n);
  }
  return out;
}

/** Word diff of two textblocks' inline content; null when too big to diff. */
export function wordDiff(a: JNode[], b: JNode[]): JNode[] | null {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.length + tb.length > MAX_TOKENS) return null;
  const ops = myers(ta.map((t) => t.key), tb.map((t) => t.key));
  if (!ops) return null;
  const out = ops.map((o) => (o.op === "eq" ? tb[o.b].node : o.op === "del" ? withMark(ta[o.a].node, "diffDel") : withMark(tb[o.b].node, "diffIns")));
  return mergeText(out);
}

interface Ctx {
  summary: DiffSummary;
}

function mark(n: JNode, kind: DiffKind, ctx: Ctx): DiffNode {
  ctx.summary[kind] += 1;
  return { ...n, diff: kind };
}

function changed(a: JNode, b: JNode, ctx: Ctx): DiffNode {
  if (WORD_DIFF.has(b.type) && a.type === b.type) {
    const words = wordDiff(a.content ?? [], b.content ?? []);
    if (words) return { ...mark(b, "changed", ctx), content: words };
  }
  if (a.type === b.type && (a.content?.length || b.content?.length) && !WORD_DIFF.has(b.type)) {
    const kids = diffChildren(a.content ?? [], b.content ?? [], ctx);
    return stable(a.attrs ?? {}) !== stable(b.attrs ?? {}) ? { ...mark(b, "changed", ctx), content: kids } : { ...b, content: kids };
  }
  return mark(b, "changed", ctx);
}

/** Pair adjacent del+ins of the same type without ids: an edit in place, not remove + add. */
function pairEdits(ops: Op[], a: JNode[], b: JNode[]): (Op | { op: "edit"; a: number; b: number })[] {
  const out: (Op | { op: "edit"; a: number; b: number })[] = [];
  for (let i = 0; i < ops.length; i += 1) {
    const o = ops[i];
    const nx = ops[i + 1];
    if (o.op === "del" && nx?.op === "ins" && a[o.a].type === b[nx.b].type && !idOf(a[o.a]) && !idOf(b[nx.b])) {
      out.push({ op: "edit", a: o.a, b: nx.b });
      i += 1;
    } else out.push(o);
  }
  return out;
}

export function diffChildren(a: JNode[], b: JNode[], ctx: Ctx): DiffNode[] {
  const ops = myers(a.map(keyOf), b.map(keyOf));
  if (!ops) return [...a.map((n) => mark(n, "removed", ctx)), ...b.map((n) => mark(n, "added", ctx))];
  const insertedIds = new Set(ops.flatMap((o) => (o.op === "ins" && idOf(b[o.b]) ? [idOf(b[o.b])!] : [])));
  const byId = new Map(a.map((n) => [idOf(n), n] as const));
  const out: DiffNode[] = [];
  for (const o of pairEdits(ops, a, b)) {
    if (o.op === "eq") out.push(stable(a[o.a]) === stable(b[o.b]) ? b[o.b] : changed(a[o.a], b[o.b], ctx));
    else if (o.op === "edit") out.push(changed(a[o.a], b[o.b], ctx));
    else if (o.op === "del") {
      if (!insertedIds.has(idOf(a[o.a]) ?? "\u0000")) out.push(mark(a[o.a], "removed", ctx));
    } else {
      const old = idOf(b[o.b]) ? byId.get(idOf(b[o.b])) : undefined;
      if (!old) out.push(mark(b[o.b], "added", ctx));
      else out.push(stable(old) === stable(b[o.b]) ? mark(b[o.b], "moved", ctx) : { ...changed(old, b[o.b], ctx), diff: "moved" as const });
    }
  }
  return out;
}

/** The merged document to render, plus counts. */
export function diffDocs(before: JNode, after: JNode): { doc: DiffNode; summary: DiffSummary } {
  const ctx: Ctx = { summary: { added: 0, removed: 0, changed: 0, moved: 0 } };
  const content = diffChildren(before.content ?? [], after.content ?? [], ctx);
  return { doc: { ...after, content }, summary: ctx.summary };
}
