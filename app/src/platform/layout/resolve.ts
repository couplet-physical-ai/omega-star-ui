// owned by T-03
// Applies overlays' ops to a base (CONTRACT §3.3–3.4); src/platform/layout/resolve.rs passes the same fixtures
// (client/catalog/fixtures/layout/*.json) byte for byte under `canonicalJson`.
import { NODE_ID, formatSegment, parseAddress, type Address } from "./address";
import type { ContributedSpace, PluginContributes } from "../types";
import type { Layout, LayoutInputs, LayoutOp, LayoutWarning, OverlayOps, PluginInput, SettableValues } from "./types";

export interface Resolved {
  layout: Layout;
  warnings: LayoutWarning[];
}

type Json = Record<string, unknown>;
type Level = "nav" | "space" | "page" | "section";

/** A node without its child lists (they live in `kids`), as the Rust resolver's `Item<Node>` keeps it. */
interface Item {
  hidden: boolean;
  added: boolean;
  /** A locked overlay set `hidden` last (Rust: `Node::locked`, stepped by omegastar-core's `layout::lock`). */
  locked: boolean;
  n: Json;
  kids: Item[];
}

interface Tree {
  global: Item[];
  spaces: Item[];
  pages: Map<string, Item>;
}

/** One ordered list: global nav, the spaces, a space's nav, or a page's sections and below (index path). */
type Ctr = { t: "global" } | { t: "spaces" } | { t: "nav"; i: number } | { t: "kids"; page: string; path: number[] };
type Holder = { t: "ordered"; c: Ctr } | { t: "pages" };
type Spot = { t: "node"; c: Ctr; i: number } | { t: "page"; id: string };
type Miss = "missing" | "kind";
type Warn = [code: string, target: string];

const FIELDS = ["id", "kind", "title", "label", "icon", "color", "short", "purpose", "lifecycle", "description", "page",
  "home", "component", "source", "plugin", "layout", "params", "props", "when"] as const;
const LISTS: Record<Level, string | null> = { nav: null, space: "nav", page: "sections", section: "children" };
const KID: Record<Level, Level | null> = { nav: null, space: "nav", page: "section", section: "section" };

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/** The fields the Rust `LayoutNode` knows, nulls dropped; child lists and `hidden` are kept apart. */
function body(node: Json, level: Level): Json {
  const out: Json = {};
  for (const f of FIELDS) if (node[f] !== undefined && node[f] !== null) out[f] = clone(node[f]);
  if (level === "section" && out.kind === undefined) out.kind = "section";
  return out;
}

function item(node: Json, level: Level, added: boolean): Item {
  const list = LISTS[level];
  const kid = KID[level];
  const source = list && kid && Array.isArray(node[list]) ? (node[list] as Json[]) : [];
  return { hidden: node.hidden === true, added, locked: false, n: body(node, level), kids: kid ? source.map((c) => item(c, kid, added)) : [] };
}

function nodeOut(x: Item, level: Level): Json {
  const out: Json = { ...x.n, hidden: x.hidden };
  if (x.hidden && x.locked) out.locked = true;
  const list = LISTS[level];
  const kid = KID[level];
  if (list && kid) out[list] = x.kids.map((c) => nodeOut(c, kid));
  return out;
}

const levelOf = (c: Ctr): Level => (c.t === "global" || c.t === "nav" ? "nav" : c.t === "spaces" ? "space" : "section");

function kindOf(level: Level, n: Json): string {
  return level === "section" ? ((n.kind as string | undefined) ?? "section") : level;
}

function list(t: Tree, c: Ctr): Item[] | undefined {
  if (c.t === "global") return t.global;
  if (c.t === "spaces") return t.spaces;
  if (c.t === "nav") return t.spaces[c.i]?.kids;
  let v = t.pages.get(c.page)?.kids;
  for (const j of c.path) v = v?.[j]?.kids;
  return v;
}

function itemAt(t: Tree, s: Spot): Item | undefined {
  return s.t === "page" ? t.pages.get(s.id) : list(t, s.c)?.[s.i];
}

const sameCtr = (a: Ctr, b: Ctr): boolean => JSON.stringify(a) === JSON.stringify(b);

function locate(t: Tree, h: Holder, seg: { kind: string; id: string }): Spot | Miss {
  if (h.t === "pages") {
    const x = t.pages.get(seg.id);
    if (!x) return "missing";
    return kindOf("page", x.n) === seg.kind ? { t: "page", id: seg.id } : "kind";
  }
  const v = list(t, h.c);
  const i = v ? v.findIndex((x) => x.n.id === seg.id) : -1;
  if (!v || i < 0) return "missing";
  return kindOf(levelOf(h.c), v[i].n) === seg.kind ? { t: "node", c: h.c, i } : "kind";
}

function inner(s: Spot): Holder | Miss {
  if (s.t === "page") return { t: "ordered", c: { t: "kids", page: s.id, path: [] } };
  if (s.c.t === "spaces") return { t: "ordered", c: { t: "nav", i: s.i } };
  if (s.c.t === "kids") return { t: "ordered", c: { t: "kids", page: s.c.page, path: [...s.c.path, s.i] } };
  return "kind";
}

const rootHolder = (a: Address): Holder =>
  a.root === "page" ? { t: "pages" } : { t: "ordered", c: { t: a.root === "global" ? "global" : "spaces" } };

function find(t: Tree, a: Address): Spot | Miss {
  let h: Holder | Miss = rootHolder(a);
  let spot: Spot | Miss = "missing";
  for (const seg of a.path) {
    if (typeof spot !== "string") h = inner(spot);
    if (typeof h === "string") return h;
    spot = locate(t, h, seg);
    if (typeof spot === "string") return spot;
  }
  return spot;
}

function holder(t: Tree, a: Address): Holder | Miss {
  if (a.path.length === 0) return rootHolder(a);
  const s = find(t, a);
  return typeof s === "string" ? s : inner(s);
}

const miss = (m: Miss, missing: string, text: string): Warn => [m === "kind" ? "kind_mismatch" : missing, text];

function nodeAt(t: Tree, text: string): Spot | Warn {
  const a = parseAddress(text);
  if (!a || a.path.length === 0) return ["invalid_op", text];
  const s = find(t, a);
  return typeof s === "string" ? miss(s, "target_missing", text) : s;
}

function holderAt(t: Tree, text: string): Holder | Warn {
  const a = parseAddress(text);
  if (!a) return ["invalid_op", text];
  const h = holder(t, a);
  return typeof h === "string" ? miss(h, "parent_missing", text) : h;
}

const isWarn = (x: unknown): x is Warn => Array.isArray(x);

// ---- placement (the verified `place`/`put` of omegastar-core's layout::tree) ----------------------------------
interface Placement {
  before?: string;
  after?: string;
  index?: number;
}

const given = (p: Placement): boolean => p.before != null || p.after != null || p.index != null;

function placeIndex(v: Item[], p: Placement): [number, boolean] {
  const at = (id: string) => v.findIndex((x) => x.n.id === id);
  if (p.before != null) return at(p.before) < 0 ? [v.length, true] : [at(p.before), false];
  if (p.after != null) return at(p.after) < 0 ? [v.length, true] : [at(p.after) + 1, false];
  if (p.index != null) return [Math.min(Math.max(p.index, 0), v.length), false];
  return [v.length, false];
}

/** Puts `x` into `v` at `p`; true when its anchor was missing (then it went last). */
function put(v: Item[], x: Item, p: Placement): boolean {
  const [i, missing] = placeIndex(v, p);
  v.splice(i, 0, x);
  return missing;
}

const placement = (op: Placement): Placement => ({ before: op.before ?? undefined, after: op.after ?? undefined, index: op.index ?? undefined });

// ---- locks (omegastar-core platform/layout/lock.rs, verified) ------------------------------------------------
/** Where an op comes from: the person's own overlay or not, and whether its overlay is locked. */
interface Layer {
  person: boolean;
  locked: boolean;
}

type Vis = { hidden: boolean; locked: boolean };

/** `hide`/`show` from `l`; `under` = an ancestor is locked-hidden. null = skipped (`locked`). */
function step(v: Vis, l: Layer, hidden: boolean, under: boolean): Vis | null {
  if (!l.person) return { hidden, locked: l.locked && hidden };
  if (!hidden && ((v.hidden && v.locked) || under)) return null;
  return { hidden, locked: v.locked && hidden };
}

/** Is a node above the target locked-hidden (only the person's own overlay asks)? */
function underLock(t: Tree, l: Layer, target: string): boolean {
  const a = l.person ? parseAddress(target) : null;
  if (!a) return false;
  for (let k = a.path.length - 1; k > 0; k--) {
    const s = find(t, { root: a.root, path: a.path.slice(0, k) });
    const x = typeof s === "string" ? undefined : itemAt(t, s);
    if (x && x.hidden && x.locked) return true;
  }
  return false;
}

// ---- ops -----------------------------------------------------------------------------------------------------
function vis(t: Tree, l: Layer, target: string, hidden: boolean): Warn | null {
  const s = nodeAt(t, target);
  if (isWarn(s)) return s;
  const x = itemAt(t, s);
  if (!x) return null;
  const v = step({ hidden: x.hidden, locked: x.locked }, l, hidden, underLock(t, l, target));
  if (!v) return ["locked", target];
  x.hidden = v.hidden;
  x.locked = v.locked;
  return null;
}

export function mergePatch(target: Json, patch: Json): void {
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete target[k];
    else if (isObj(v)) {
      if (!isObj(target[k])) target[k] = {};
      mergePatch(target[k] as Json, v);
    } else target[k] = clone(v);
  }
}

const SHALLOW = ["title", "label", "icon", "color", "short", "purpose"] as const;

function setValues(n: Json, v: SettableValues): void {
  for (const f of SHALLOW) if (v[f] != null) n[f] = v[f];
  if (v.params != null) n.params = clone(v.params);
  if (v.props != null) {
    const props = isObj(n.props) ? n.props : {};
    mergePatch(props, v.props as Json);
    n.props = props;
  }
}

function valuesOf(node: Json): SettableValues {
  const v: Json = {};
  for (const f of [...SHALLOW, "params"]) if (node[f] != null) v[f] = node[f];
  if (isObj(node.props) && Object.keys(node.props).length > 0) v.props = node.props;
  return v as SettableValues;
}

function set(t: Tree, target: string, values: SettableValues): Warn | null {
  const s = nodeAt(t, target);
  if (isWarn(s)) return s;
  const x = itemAt(t, s);
  if (x) setValues(x.n, values ?? {});
  return null;
}

/** An overlay-added node is deleted; a built-in one is hidden (through `vis`, so locks apply). */
function remove(t: Tree, l: Layer, target: string): Warn | null {
  const s = nodeAt(t, target);
  if (isWarn(s)) return s;
  const x = itemAt(t, s);
  if (!x) return null;
  if (!x.added) return vis(t, l, target, true);
  if (s.t === "page") t.pages.delete(s.id);
  else list(t, s.c)?.splice(s.i, 1);
  return null;
}

/** The address an added node would have: what an `exclusive` add's `id_conflict` names. */
function childAddress(parent: string, level: Level, node: Json): string {
  const kind = level === "section" ? (typeof node.kind === "string" ? node.kind : "section") : level;
  const seg = formatSegment({ kind, id: node.id as string });
  return parent === "space" || parent === "global" || parent === "page" ? seg : `${parent}/${seg}`;
}

function addPage(t: Tree, node: Json, exclusive: boolean): Warn | null {
  const x = t.pages.get(node.id as string);
  if (x && exclusive) return ["id_conflict", childAddress("page", "page", node)];
  if (x) setValues(x.n, valuesOf(node));
  else t.pages.set(node.id as string, item(node, "page", true));
  return null;
}

/** An existing sibling is `set` + `move`d, or with `exclusive` the add is skipped (`id_conflict`). */
function add(t: Tree, [parent, exclusive]: [string, boolean], node: Json, p: Placement): Warn | null {
  if (typeof node?.id !== "string" || !NODE_ID.test(node.id)) return ["invalid_op", parent];
  const h = holderAt(t, parent);
  if (isWarn(h)) return h;
  if (h.t === "pages") return addPage(t, node, exclusive);
  const v = list(t, h.c);
  if (!v) return null;
  const i = v.findIndex((x) => x.n.id === node.id);
  if (i >= 0 && exclusive) return ["id_conflict", childAddress(parent, levelOf(h.c), node)];
  let missing: boolean;
  if (i >= 0) {
    setValues(v[i].n, valuesOf(node));
    if (!given(p)) return null;
    missing = put(v, v.splice(i, 1)[0], p);
  } else missing = put(v, item(node, levelOf(h.c), true), p);
  return missing ? ["anchor_missing", parent] : null;
}

/** The container a moved node lands in once it is taken out; null when that is inside the node itself. */
function afterTake(dest: Ctr, src: Ctr, i: number): Ctr | null {
  if (dest.t !== "kids" || src.t !== "kids") return dest;
  const n = src.path.length;
  const prefix = dest.path.slice(0, n).every((x, j) => x === src.path[j]);
  if (dest.page !== src.page || dest.path.length <= n || !prefix || dest.path[n] < i) return dest;
  if (dest.path[n] === i) return null;
  const path = [...dest.path];
  path[n] -= 1;
  return { t: "kids", page: dest.page, path };
}

function destAt(t: Tree, text: string, src: Ctr): Ctr | Warn {
  const h = holderAt(t, text);
  if (isWarn(h)) return h;
  return h.t === "ordered" && levelOf(h.c) === levelOf(src) ? h.c : ["kind_mismatch", text];
}

/** A person's move from under a locked-hidden node would show it: skipped. */
function move(t: Tree, [l, target]: [Layer, string], parent: string | undefined, p: Placement): Warn | null {
  const s = nodeAt(t, target);
  if (isWarn(s)) return s;
  if (s.t === "page") return ["invalid_op", target];
  if (l.person && underLock(t, l, target)) return ["locked", target];
  const dest = parent == null ? s.c : destAt(t, parent, s.c);
  if (isWarn(dest)) return dest;
  if (sameCtr(dest, s.c) && parent == null && !given(p)) return null;
  const landing = afterTake(dest, s.c, s.i);
  if (!landing) return ["invalid_op", target];
  const src = list(t, s.c) ?? [];
  const id = src[s.i].n.id;
  if (!sameCtr(dest, s.c) && (list(t, dest) ?? []).some((x) => x.n.id === id)) return ["id_conflict", target];
  const x = src.splice(s.i, 1)[0];
  const to = list(t, landing);
  if (!to) return null;
  return put(to, x, p) ? ["anchor_missing", target] : null;
}

function apply(t: Tree, l: Layer, op: LayoutOp): Warn | null {
  switch (op.op) {
    case "hide":
      return vis(t, l, op.target, true);
    case "show":
      return vis(t, l, op.target, false);
    case "set":
      return set(t, op.target, op.values);
    case "remove":
      return remove(t, l, op.target);
    case "move":
      return move(t, [l, op.target], op.parent ?? undefined, placement(op));
    case "add":
      return add(t, [op.parent, op.exclusive === true], op.node as unknown as Json, placement(op));
    default:
      return ["invalid_op", ""];
  }
}

function fromLayout(base: Layout): Tree {
  const pages = new Map<string, Item>();
  for (const [id, n] of Object.entries(base.pages)) pages.set(id, item({ ...(n as unknown as Json), id }, "page", false));
  return {
    global: base.global.map((n) => item(n as unknown as Json, "nav", false)),
    spaces: base.spaces.map((n) => item(n as unknown as Json, "space", false)),
    pages,
  };
}

/** Pure: never mutates `base`. Ops whose target or parent is missing are skipped and reported. */
export function resolve(base: Layout, overlays: readonly OverlayOps[]): Resolved {
  const t = fromLayout(base);
  const warnings: LayoutWarning[] = [];
  for (const o of overlays) {
    const layer = { person: o.scope === "person", locked: o.locked === true };
    o.ops.forEach((op, i) => {
      const w = apply(t, layer, op);
      if (w) warnings.push({ overlay: o.overlay, op: i, code: w[0], target: w[1] });
    });
  }
  const pages = [...t.pages.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const layout = {
    schema: base.schema,
    revision: base.revision,
    base: base.base,
    global: t.global.map((x) => nodeOut(x, "nav")),
    spaces: t.spaces.map((x) => nodeOut(x, "space")),
    pages: Object.fromEntries(pages.map(([id, x]) => [id, nodeOut(x, "page")])),
    warnings: [...(base.warnings ?? []), ...warnings],
  } as unknown as Layout;
  return { layout, warnings };
}

// ---- plugin contributions (CONTRACT §5.1, §5.5) ----------------------------------------------------------------

/** `plugin:<plugin id>/<page id>`: a plugin page's id, and its nav entry's. */
export const pluginPageId = (plugin: string, page: string): string => `plugin:${plugin}/${page}`;

const withPlacement = (op: Json, p: Placement): LayoutOp => {
  for (const k of ["before", "after", "index"] as const) if (p[k] != null) op[k] = p[k];
  return op as unknown as LayoutOp;
};

const navNode = (plugin: string, n: { page: string; label?: string; icon?: string }): Json => {
  const id = pluginPageId(plugin, n.page);
  return { id, page: id, label: n.label, icon: n.icon };
};

/** The space with its nav: `home` first (its own nav entry's label, else the page title), then the plugin's other
 * entries into it in manifest order, one per page. Rust: contrib.rs space_op. */
export function pluginSpaceOp(plugin: string, c: PluginContributes, s: ContributedSpace): LayoutOp {
  const home = pluginPageId(plugin, s.home);
  const own = (c.nav ?? []).filter((n) => n.space === s.id);
  const lead = own.find((n) => n.page === s.home);
  const first = { id: home, page: home, label: lead?.label ?? c.pages?.find((pg) => pg.id === s.home)?.title, icon: lead?.icon };
  const seen = new Set([home]);
  const rest = own.map((n) => navNode(plugin, n)).filter((x) => !seen.has(x.id as string) && seen.add(x.id as string));
  const node = { id: s.id, title: s.name, short: s.short, purpose: s.purpose, icon: s.icon, color: s.color, source: "plugin",
    plugin, home, nav: [first, ...rest] };
  return withPlacement({ op: "add", parent: "space", node, exclusive: true }, s);
}

/** Nav entries a plugin makes into one of its own spaces travel inside that space's node. */
export const intoOwnSpace = (c: PluginContributes, n: { space?: string }): boolean =>
  n.space != null && (c.spaces ?? []).some((s) => s.id === n.space);

/** A plugin's contributions as ops: pages under `page`, spaces under `space` (exclusive), nav under its space (or
 * `global`; entries into the plugin's own space travel inside it), sections under their parent. */
export function pluginOps(p: PluginInput): LayoutOp[] {
  const c = p.contributes ?? {};
  const comp = (expose: string) => `plugin:${p.id}/${expose}`;
  const pages = (c.pages ?? []).map((pg) =>
    withPlacement({ op: "add", parent: "page", node: { id: pluginPageId(p.id, pg.id), title: pg.title, icon: pg.icon,
      source: "plugin", plugin: p.id, component: comp(pg.component), sections: pg.sections ?? [] } }, {}));
  const spaces = (c.spaces ?? []).map((s) => pluginSpaceOp(p.id, c, s));
  const nav = (c.nav ?? []).filter((n) => !intoOwnSpace(c, n)).map((n) => {
    const parent = n.space == null ? "global" : formatSegment({ kind: "space", id: n.space });
    return withPlacement({ op: "add", parent, node: navNode(p.id, n) }, n);
  });
  const sections = (c.sections ?? []).map((s) =>
    withPlacement({ op: "add", parent: s.parent, node: { id: s.id, kind: "section", title: s.title,
      component: comp(s.component), when: s.when } }, s));
  return [...pages, ...spaces, ...nav, ...sections];
}

/** One overlay per plugin with contributions (`plugin:<id>`), whatever its status: `available` ones carry none. */
export function pluginOverlays(plugins: readonly PluginInput[]): OverlayOps[] {
  return plugins.map((p) => ({ overlay: `plugin:${p.id}`, ops: pluginOps(p) })).filter((o) => o.ops.length > 0);
}

/** Everything a person's inputs apply, in resolution order: plugin contributions, then the stored overlays. */
export function inputsOverlays(inputs: LayoutInputs): OverlayOps[] {
  const stored = inputs.overlays.map((o) => ({ overlay: o.slug, ops: o.ops, scope: o.scope, locked: o.locked === true }));
  return [...pluginOverlays(inputs.plugins), ...stored];
}

// ---- canonical JSON (src/platform/layout/canonical.rs) ---------------------------------------------------------

/** `v` without nulls and empty arrays/objects, recursively; undefined when nothing is left. */
function prune(v: unknown): unknown {
  if (v === null || v === undefined) return undefined;
  if (Array.isArray(v)) {
    const a = v.map(prune).filter((x) => x !== undefined);
    return a.length ? a : undefined;
  }
  if (isObj(v)) {
    const entries = Object.entries(v).map(([k, x]) => [k, prune(x)] as const).filter(([, x]) => x !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return v;
}

function write(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(write).join(",")}]`;
  if (isObj(v)) {
    const keys = Object.keys(v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${write(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/** Keys sorted, no whitespace, null / [] / {} left out: the parity form both resolvers are compared in. */
export function canonicalJson(v: unknown): string {
  const p = prune(v);
  return p === undefined ? "null" : write(p);
}
