// owned by T-03
// Drops ops a later op on the same target fully supersedes (CONTRACT §3.3, "Compaction"). A port of
// src/platform/layout/{compact,pairs}.rs: fixtures with `expected.compacted` hold both to the same output.
import { NODE_ID, parseAddress, type Address } from "./address";
import type { LayoutNode, LayoutOp, SettableValues } from "./types";

/** An overlay longer than this is compacted when ops are appended to it (the server does it too). */
export const COMPACT_AT = 200;

type Mode = "write" | "touch" | "read";
interface Key {
  aspect: string;
  at: Address;
}
interface Placement {
  before?: string;
  after?: string;
  index?: number;
}
type Order = { ctr: Address; anchor: string | null } | null;

interface Effects {
  own: [Key, Mode][];
  within: Address[];
  lives: Address[];
  order: Order;
  me: Address | null;
}

const none = (): Effects => ({ own: [], within: [], lives: [], order: null, me: null });
const addrKey = (a: Address): string => JSON.stringify([a.root, a.path.map((s) => [s.kind, s.id])]);
const keyOf = (k: Key): string => `${k.aspect}\u0000${addrKey(k.at)}`;
const same = (a: Address | null, b: Address | null): boolean => (a && b ? addrKey(a) === addrKey(b) : a === b);
const parentOf = (a: Address): Address | null => (a.path.length ? { root: a.root, path: a.path.slice(0, -1) } : null);
const child = (a: Address, kind: string, id: string): Address => ({ root: a.root, path: [...a.path, { kind, id }] });
const within = (a: Address, b: Address): boolean =>
  a.root === b.root && a.path.length >= b.path.length && b.path.every((s, i) => s.kind === a.path[i].kind && s.id === a.path[i].id);
const given = (p: Placement): boolean => p.before != null || p.after != null || p.index != null;
const placement = (op: Placement): Placement => ({ before: op.before ?? undefined, after: op.after ?? undefined, index: op.index ?? undefined });

function node(text: string): Address | null {
  const a = parseAddress(text);
  return a && a.path.length > 0 ? a : null;
}

function order(ctr: Address, p: Placement): Order {
  const anchor = p.before ?? p.after ?? null;
  return anchor != null || p.index != null ? { ctr, anchor } : null;
}

/** The address a node added under `parent` gets; null when that parent holds no nodes. */
function addedAt(parent: Address, n: Partial<LayoutNode>): Address | null {
  const len = parent.path.length;
  let kind: string | null = null;
  if ((parent.root === "global" && len === 0) || (parent.root === "space" && len === 1)) kind = "nav";
  else if (parent.root === "space" && len === 0) kind = "space";
  else if (parent.root === "page") kind = len === 0 ? "page" : (n.kind ?? "section");
  return kind ? child(parent, kind, n.id ?? "") : null;
}

function writes(text: string, aspects: string[]): Effects {
  const a = node(text);
  return { ...none(), own: a ? aspects.map((aspect) => [{ aspect, at: a }, "write"]) : [] };
}

const FIELDS = ["title", "label", "icon", "color", "short", "purpose", "params"] as const;

function setEffects(text: string, v: SettableValues): Effects {
  const a = node(text);
  if (!a) return none();
  const own: [Key, Mode][] = FIELDS.filter((f) => v?.[f] != null).map((f) => [{ aspect: f, at: a }, "write"]);
  for (const [k, x] of Object.entries(v?.props ?? {})) {
    const obj = typeof x === "object" && x !== null && !Array.isArray(x);
    own.push([{ aspect: `props.${k}`, at: a }, obj ? "touch" : "write"]);
  }
  return { ...none(), own };
}

function moveEffects(text: string, parent: string | undefined, p: Placement): Effects {
  const t = node(text);
  if (!t) return none();
  const src = parentOf(t) ?? t;
  const dest = parent == null ? src : parseAddress(parent);
  if (!dest) return none();
  if (same(dest, src) && parent == null && !given(p)) return none();
  if (same(dest, src)) return { ...none(), own: [[{ aspect: "pos", at: t }, "write"]], order: order(src, p), me: t };
  const last = t.path[t.path.length - 1];
  const moved = child(dest, last.kind, last.id);
  return { ...none(), within: [t, moved], lives: [t, dest], order: order(dest, p) };
}

function addEffects(parent: string, n: Partial<LayoutNode>, p: Placement): Effects {
  const par = parseAddress(parent);
  const at = par && addedAt(par, n);
  return par && at ? { ...none(), within: [at], order: order(par, p) } : none();
}

function effects(op: LayoutOp): Effects {
  switch (op.op) {
    case "hide":
    case "show":
      return writes(op.target, ["vis"]);
    case "remove":
      return writes(op.target, ["vis", "life"]);
    case "set":
      return setEffects(op.target, op.values);
    case "move":
      return moveEffects(op.target, op.parent ?? undefined, placement(op));
    case "add":
      return addEffects(op.parent, op.node as Partial<LayoutNode>, placement(op));
    default:
      return none();
  }
}

function readsOrder(k: Key, e: Effects): boolean {
  if (!e.order) return false;
  const sibling = same(parentOf(k.at), e.order.ctr) && !same(e.me, k.at);
  const anchor = e.order.anchor;
  const named = anchor == null || k.at.path[k.at.path.length - 1]?.id === anchor;
  return (k.aspect === "pos" || k.aspect === "life") && sibling && named;
}

function expand(e: Effects, known: Key[]): [Key, Mode][] {
  const out = [...e.own];
  for (const k of known) {
    if (e.within.some((a) => within(k.at, a))) out.push([k, "touch"]);
    else if ((k.aspect === "life" && e.lives.some((a) => within(a, k.at))) || readsOrder(k, e)) out.push([k, "read"]);
  }
  return out;
}

/** Each op's entries, and for each whether the next entry on its key is a write (verified `superseded_by`). */
function superseded(ops: readonly LayoutOp[]): [Key, Mode, boolean][][] {
  const all = ops.map(effects);
  const known = new Map<string, Key>();
  for (const e of all) for (const [k] of e.own) known.set(keyOf(k), k);
  const perOp = all.map((e) => expand(e, [...known.values()]));
  const nextIsWrite = new Map<string, boolean>();
  const out = perOp.map((entries) => entries.map(([k, m]) => [k, m, false] as [Key, Mode, boolean]));
  for (let i = out.length - 1; i >= 0; i--) {
    for (let j = out[i].length - 1; j >= 0; j--) {
      const [k, m] = out[i][j];
      out[i][j][2] = nextIsWrite.get(keyOf(k)) ?? false;
      nextIsWrite.set(keyOf(k), m === "write");
    }
  }
  return out;
}

function trim(values: SettableValues, entries: [Key, Mode, boolean][]): SettableValues {
  const v: Record<string, unknown> = { ...values };
  let props: Record<string, unknown> | undefined = values.props ? { ...values.props } : undefined;
  for (const [k, m, s] of entries) {
    if (m !== "write" || !s) continue;
    if (k.aspect.startsWith("props.") && props) delete props[k.aspect.slice(6)];
    else delete v[k.aspect];
  }
  if (props && Object.keys(props).length === 0) props = undefined;
  if (props) v.props = props;
  else delete v.props;
  return v as SettableValues;
}

function keep(op: LayoutOp, entries: [Key, Mode, boolean][]): LayoutOp | null {
  const acting = entries.filter(([, m]) => m !== "read");
  if (acting.length > 0 && acting.every(([, m, s]) => m === "write" && s)) return null;
  return op.op === "set" ? { ...op, values: trim(op.values ?? {}, entries) } : op;
}

/** Same resolved result as `ops` for any base, with fewer ops (warnings and their op indexes may differ). */
export function compact(ops: readonly LayoutOp[]): LayoutOp[] {
  const kept = dropPairs(ops);
  const sup = superseded(kept);
  return kept.flatMap((op, i) => keep(op, sup[i]) ?? []);
}

// ---- add … remove pairs (pairs.rs) ----------------------------------------------------------------------------
interface Shape {
  kind: "add" | "remove" | "other";
  at: Address | null;
  movedTo: Address | null;
  order: Order;
}

function moveShape(target: string, parent: string | undefined, p: Placement): Shape {
  const at = node(target);
  const src = at ? parentOf(at) : null;
  const dest = parent == null ? src : parseAddress(parent);
  const last = at?.path[at.path.length - 1];
  const movedTo = dest && last && !same(dest, src) ? child(dest, last.kind, last.id) : null;
  return { kind: "other", at, movedTo, order: dest ? order(dest, p) : null };
}

function shape(op: LayoutOp): Shape {
  switch (op.op) {
    case "remove":
      return { kind: "remove", at: node(op.target), movedTo: null, order: null };
    case "move":
      return moveShape(op.target, op.parent ?? undefined, placement(op));
    case "add": {
      const par = parseAddress(op.parent);
      const n = op.node as Partial<LayoutNode>;
      const at = par && typeof n.id === "string" && NODE_ID.test(n.id) ? addedAt(par, n) : null;
      return { kind: "add", at, movedTo: null, order: par ? order(par, placement(op)) : null };
    }
    default:
      return { kind: "other", at: node(op.target), movedTo: null, order: null };
  }
}

function verdict(x: Shape, a: Address, ctr: Address): "inner" | "outer" | "abort" {
  const landsInside = x.movedTo != null && within(x.movedTo, a);
  if (x.at && within(x.at, a)) return x.movedTo == null || landsInside ? "inner" : "abort";
  const carriesA = x.movedTo != null && x.at != null && within(a, x.at);
  const id = a.path[a.path.length - 1]?.id;
  const reads = x.order != null && same(x.order.ctr, ctr) && (x.order.anchor == null || x.order.anchor === id);
  return landsInside || carriesA || reads ? "abort" : "outer";
}

function pair(s: Shape[], i: number): number[] | null {
  const a = s[i].kind === "add" ? s[i].at : null;
  const ctr = a && parentOf(a);
  if (!a || !ctr) return null;
  const inner = [i];
  for (let m = i + 1; m < s.length; m++) {
    const x = s[m];
    if (x.kind === "remove" && same(x.at, a)) return [...inner, m];
    const v = verdict(x, a, ctr);
    if (v === "abort") return null;
    if (v === "inner") inner.push(m);
  }
  return null;
}

/** `ops` without every droppable add/remove pair (earliest add first). */
function dropPairs(ops: readonly LayoutOp[]): LayoutOp[] {
  const shapes = ops.map(shape);
  const gone = ops.map(() => false);
  for (let i = 0; i < ops.length; i++) {
    const drop = pair(shapes, i);
    if (!drop || drop.some((j) => gone[j])) continue;
    for (const j of drop) gone[j] = true;
  }
  return ops.filter((_, i) => !gone[i]);
}
