// owned by T-08
// The layout runtime (CONTRACT §6.1–6.2): cached inputs + local ops resolved on this build's base; each layout feeds the effective catalog.
import { catalog as builtinCatalog, omega, setCatalog } from "../../omega";
import { hasIcon } from "../../shell/Icon";
import type { Catalog, CatalogNavEntry, CatalogPage, CatalogSpace, SpaceColor } from "../../omega/types";
import * as api from "../api";
import { customizeState, subscribeCustomize } from "../customize/state";
import { pluginName } from "../plugins/inputs";
import { devPluginOverlays, onLayoutRefreshRequest, setPluginInputs, subscribeDevPlugins } from "../plugins/runtime";
import type { OverlayOpsResult, PlatformMe } from "../types";
import { formatSegment } from "./address";
import { describeChanges } from "./changes";
import { builtinBase } from "./base";
import { fetchLayoutInputs } from "./fetch";
import { intoOwnSpace, pluginSpaceOp, resolve } from "./resolve";
import type { Layout, LayoutInputs, LayoutNode, LayoutOp, LayoutWarning, NavNode, OverlayInput, OverlayOps, OverlayScope, PageNode, Placement, PluginInput, SpaceNode } from "./types";

/** The one localStorage key for the last inputs (T-09's runtime only reads it). */
export const INPUTS_KEY = "omega-star.platform.inputs.v1";
/** Window focus refetches when the last try is at least this old. */
export const FOCUS_REFETCH_MS = 10_000;
/** While the window shows, a conditional check this often (CONTRACT §4: a 304 is cheap). */
export const POLL_MS = 30_000;

/** Whose overlay an edit goes to: mine (`me`), the org's (`org`, admins), or an overlay the caller owns (its slug). */
export type LayoutTarget = "me" | "org" | (string & {});

export type LayoutSource = "base" | "cache" | "server";

export interface LayoutSnapshot {
  layout: Layout;
  warnings: LayoutWarning[];
  /** The inputs it was resolved from: the server's, the cached copy, or none (the built-in base). */
  inputs: LayoutInputs | null;
  source: LayoutSource;
  /** When the inputs were fetched (ms since the epoch); null for the base. */
  fetchedAt: number | null;
  /** Why the last fetch failed (offline, signed out); null after a success. */
  error: string | null;
  /** Local ops not saved yet (Customize's optimistic edits). */
  pending: number;
  /** Someone else's changes, fetched but held back until Update (or the next start). */
  staged: StagedChange | null;
}

export interface StagedChange {
  /** The server's revision of the held inputs. */
  revision: string;
  /** What it changes for this person, in a few words ("Sales hidden", "ExoTree updated"); may be empty. */
  summary: string[];
}

/** What the store reaches out to; tests pass fakes. */
export interface LayoutStoreDeps {
  /** The inputs, or null when they are still `etag` (a 304). */
  fetchInputs(etag?: string): Promise<LayoutInputs | null>;
  appendOps(target: LayoutTarget, ops: LayoutOp[], note?: string): Promise<OverlayOpsResult>;
  resetMine(): Promise<void>;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  now(): number;
  base(): Layout;
  devOverlays(): OverlayOps[];
  /** Each new layout, before subscribers hear of it (the effective catalog). */
  publish(layout: Layout): void;
  pluginInputs(plugins: PluginInput[]): void;
  /** A Customize session is open: others' changes wait, so the layout never moves under it. */
  customizing?(): boolean;
  /** A plugin's display name for the staged summary. */
  pluginName?(id: string): string;
}

interface Pending {
  id: number;
  target: LayoutTarget;
  ops: readonly LayoutOp[];
}

interface Cached {
  v: 1;
  at: number;
  inputs: LayoutInputs;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const isOverlay = (o: unknown): o is OverlayInput => isObj(o) && typeof o.slug === "string" && typeof o.scope === "string" && Array.isArray(o.ops);

/** Inputs as the server sends them, or null when `v` isn't (a broken cache, an older shape). */
export function asInputs(v: unknown): LayoutInputs | null {
  if (!isObj(v) || !Array.isArray(v.overlays) || !v.overlays.every(isOverlay)) return null;
  const plugins = Array.isArray(v.plugins) ? (v.plugins as PluginInput[]) : [];
  return { revision: String(v.revision ?? ""), base_version: String(v.base_version ?? ""), overlays: v.overlays as OverlayInput[], plugins };
}

/** The target an input overlay answers to: the caller's own person overlay is `me`. */
const targetOf = (o: { slug: string; scope: OverlayScope | string }): LayoutTarget => (o.scope === "person" ? "me" : o.slug);

const RANK: Record<string, number> = { org: 1, audience: 2, person: 3 };

function scopeOf(target: LayoutTarget): OverlayScope {
  return target === "me" ? "person" : target === "org" ? "org" : "audience";
}

/** Inserts an empty overlay for `target` where resolution order puts its scope (after plugin contributions). */
function insertOverlay(list: OverlayInput[], target: LayoutTarget): OverlayInput {
  const scope = scopeOf(target);
  const fresh: OverlayInput = { slug: target, scope, revision: 0, ops: [] };
  const at = list.findIndex((o) => (RANK[o.scope] ?? 0) > RANK[scope]);
  list.splice(at < 0 ? list.length : at, 0, fresh);
  return fresh;
}

// ---------- installed plugins' contributions as ops (CONTRACT §5.1, the server's conversion) ----------

const pluginPage = (plugin: string, page: string) => `plugin:${plugin}/${page}`;
const pluginComponent = (plugin: string, expose: string) => `plugin:${plugin}/` + (expose.startsWith("./") ? expose : "./" + expose);

function placement(p: Placement): Placement {
  if (p.before !== undefined) return { before: p.before };
  if (p.after !== undefined) return { after: p.after };
  return p.index !== undefined ? { index: p.index } : {};
}

/** A plugin's `contributes` as ops: pages under `page`, its spaces under `space`, nav rows under their space (or `global`), sections under their parent. */
// Widgets and commands aren't ops. T-09's contributionOps (dev plugins) is the same mapping.
export function pluginOps(p: Pick<PluginInput, "id" | "contributes">): LayoutOp[] {
  const c = p.contributes ?? {};
  const spaces = (c.spaces ?? []).map((s) => pluginSpaceOp(p.id, c, s));
  const nav = (c.nav ?? []).filter((n) => !intoOwnSpace(c, n)).map((n) => navOp(p.id, c, n));
  return [...(c.pages ?? []).map((pg) => pageOp(p.id, pg)), ...spaces, ...nav, ...(c.sections ?? []).map((s) => sectionOp(p.id, s))];
}

type Contributes = PluginInput["contributes"];

function pageOp(plugin: string, pg: NonNullable<Contributes["pages"]>[number]): LayoutOp {
  const node = { id: pluginPage(plugin, pg.id), title: pg.title, ...(pg.icon ? { icon: pg.icon } : {}), source: "plugin" as const, plugin, component: pluginComponent(plugin, pg.component), sections: (pg.sections ?? []) as LayoutNode[] };
  return { op: "add", parent: "page", node };
}

function navOp(plugin: string, c: Contributes, n: NonNullable<Contributes["nav"]>[number]): LayoutOp {
  const kind = pluginPage(plugin, n.page);
  const label = n.label ?? c.pages?.find((pg) => pg.id === n.page)?.title ?? n.page;
  const parent = n.space ? formatSegment({ kind: "space", id: n.space }) : "global";
  return { op: "add", parent, node: { id: kind, page: kind, label, hidden: false }, ...placement(n) };
}

function sectionOp(plugin: string, s: NonNullable<Contributes["sections"]>[number]): LayoutOp {
  const title = s.title === undefined ? {} : { title: s.title };
  const node = { id: s.id, kind: "section", ...title, component: pluginComponent(plugin, s.component), ...(s.when ? { when: s.when } : {}) };
  return { op: "add", parent: s.parent, node, ...placement(s) };
}

/** Installed plugins' contributions in install order (the inputs' order). `update` = still on the installed version, so it
 * keeps contributing (CONTRACT §5.5); available and dismissed ones add nothing. */
const contributing = (p: PluginInput) => p.status === "installed" || p.status === "update";
export function pluginOverlays(plugins: readonly PluginInput[]): OverlayOps[] {
  return plugins.filter(contributing).map((p) => ({ overlay: `plugin:${p.id}`, ops: pluginOps(p) }));
}

// ---------- an audience overlay a Customize session edits without receiving it (the admin portal's Arrange) ----------

/** The overlay, its priority, and the priorities of the audience overlays it sorts among (by slug; unknown ones go before it). */
export interface SessionOverlay {
  overlay: OverlayInput;
  priority: number;
  priorities: Readonly<Record<string, number>>;
}

/** Where the server would rank `s` among audience overlays: priority, then slug. */
function sessionAt(list: readonly OverlayInput[], s: SessionOverlay): number {
  const after = (o: OverlayInput) => {
    const p = s.priorities[o.slug];
    if (o.scope !== "audience") return (RANK[o.scope] ?? 0) > RANK.audience;
    return p !== undefined && (p > s.priority || (p === s.priority && o.slug > s.overlay.slug));
  };
  const at = list.findIndex(after);
  return at < 0 ? list.length : at;
}

/** `from` with the session overlay put in at its rank, unless the inputs already have it. */
export function withSession(from: LayoutInputs | null, s: SessionOverlay | null): LayoutInputs | null {
  if (!s || from?.overlays.some((o) => o.slug === s.overlay.slug)) return from;
  const base = from ?? { revision: "", base_version: "", overlays: [], plugins: [] };
  const overlays = [...base.overlays];
  overlays.splice(sessionAt(overlays, s), 0, s.overlay);
  return { ...base, overlays };
}

/** Resolution order (CONTRACT §3.4): plugins, then org, audience and person (each with its pending ops), then dev plugins. */
export function overlaysFor(inputs: LayoutInputs | null, pending: readonly Pending[], dev: readonly OverlayOps[]): OverlayOps[] {
  const list: OverlayInput[] = (inputs?.overlays ?? []).map((o) => ({ ...o, ops: [...o.ops] }));
  for (const p of pending) {
    const o = list.find((x) => targetOf(x) === p.target) ?? insertOverlay(list, p.target);
    o.ops.push(...p.ops);
  }
  const stored = list.map((o) => ({ overlay: o.slug, ops: o.ops, scope: o.scope, locked: o.locked === true }));
  return [...pluginOverlays(inputs?.plugins ?? []), ...stored, ...dev];
}

// ---------- others' changes wait for Update (CONTRACT §4) ----------

/** What this window wrote since the last fetch: those parts of the next fetch apply at once. */
export interface OwnWrites {
  /** Everything applies (the first fetch of a run, a new sign-in). */
  all: boolean;
  /** A plugin install, update or uninstall of mine. */
  plugins: boolean;
  targets: Set<LayoutTarget>;
}

export type RefreshWhy = "poll" | "plugins" | "all";

const rankOf = (o: OverlayInput) => RANK[o.scope] ?? 0;

/** The applied overlays, with the ones `fresh` picks taken from `next` (a new one goes where its scope goes). */
function mixOverlays(applied: readonly OverlayInput[], next: readonly OverlayInput[], fresh: (o: OverlayInput) => boolean): OverlayInput[] {
  const out = applied.flatMap((o) => (fresh(o) ? next.filter((n) => n.slug === o.slug) : [o]));
  for (const n of next.filter((x) => fresh(x) && !applied.some((o) => o.slug === x.slug))) {
    const at = out.findIndex((o) => rankOf(o) > rankOf(n));
    out.splice(at < 0 ? out.length : at, 0, n);
  }
  return out;
}

/** What a plugin adds to the layout: its installed version, or nothing. */
const layoutKey = (p: PluginInput | undefined) => (p && contributing(p) ? `${p.version}@${p.digest}` : "");

/** The next plugins, except that one whose contribution changed keeps the applied state (its prompts still move). */
function mixPlugins(applied: readonly PluginInput[], next: readonly PluginInput[]): PluginInput[] {
  const kept = next.flatMap((p) => {
    const a = applied.find((x) => x.id === p.id);
    return layoutKey(a) === layoutKey(p) ? [p] : a ? [a] : [];
  });
  return [...kept, ...applied.filter((a) => contributing(a) && !next.some((p) => p.id === a.id))];
}

/** `next` minus others' changes: my overlay (unless Customize is open), what I just wrote, and plugin prompts go through. */
export function heldBack(applied: LayoutInputs, next: LayoutInputs, own: OwnWrites, customizing: boolean): LayoutInputs {
  const fresh = (o: OverlayInput) => own.targets.has(targetOf(o)) || (o.scope === "person" && !customizing);
  const plugins = own.plugins ? next.plugins : mixPlugins(applied.plugins, next.plugins);
  return { ...next, revision: applied.revision, overlays: mixOverlays(applied.overlays, next.overlays, fresh), plugins };
}

const sameInputs = (a: LayoutInputs, b: LayoutInputs) => JSON.stringify([a.overlays, a.plugins]) === JSON.stringify([b.overlays, b.plugins]);

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface LayoutStore {
  snapshot(): LayoutSnapshot;
  subscribe(fn: () => void): () => void;
  /** Fetch the inputs again; never rejects (a failure is the snapshot's `error`). `plugins`/`all`: my own change, apply it now. */
  refresh(why?: RefreshWhy): Promise<void>;
  /** Applies the staged inputs (the prompt's Update). */
  applyStaged(): void;
  /** Customize closed: my own overlay, held back meanwhile, applies; others' changes stay staged. */
  settle(): void;
  /** Shows `ops` at once on top of `target` (Customize); returns the undo. */
  applyLocalOps(target: LayoutTarget, ops: readonly LayoutOp[]): () => void;
  /** Saves `ops` to `target`, then refetches. Pending ops for `target` are dropped either way (a failure reverts them). */
  saveOps(target: LayoutTarget, ops: readonly LayoutOp[], note?: string): Promise<OverlayOpsResult>;
  /** Clears my person overlay (Settings › Layout › Reset). */
  resetMine(): Promise<void>;
  /** Resolves again (the dev plugins changed). */
  recompute(): void;
  /** A write made elsewhere in this window (the admin portal): the next fetch applies `target` at once. */
  markOwn(target: LayoutTarget): Promise<void>;
  /** The overlay a Customize session edits but I don't receive, resolved in until it is set to null. */
  setSessionOverlay(s: SessionOverlay | null): void;
  sessionOverlay(): SessionOverlay | null;
}

export function createLayoutStore(deps: LayoutStoreDeps): LayoutStore {
  const listeners = new Set<() => void>();
  let pending: Pending[] = [];
  let nextId = 1;
  let inputs: LayoutInputs | null = null;
  let latest: LayoutInputs | null = null;
  let held: LayoutInputs | null = null;
  let staged: StagedChange | null = null;
  let own: OwnWrites = { all: true, plugins: false, targets: new Set() };
  let source: LayoutSource = "base";
  let fetchedAt: number | null = null;
  let error: string | null = null;
  let snap: LayoutSnapshot | null = null;
  let session: SessionOverlay | null = null;

  const resolved = (from: LayoutInputs | null, local: readonly Pending[]) =>
    resolve(deps.base(), overlaysFor(withSession(from, session), local, deps.devOverlays()));

  function compute(prev: Layout | undefined): LayoutSnapshot {
    const { layout, warnings } = resolved(inputs, pending);
    // An unchanged layout keeps its identity, so nothing re-renders for a refetch that changed nothing.
    const same = prev !== undefined && (prev === layout || JSON.stringify(prev) === JSON.stringify(layout));
    return { layout: same ? prev : layout, warnings, inputs, source, fetchedAt, error, pending: pending.reduce((n, p) => n + p.ops.length, 0), staged };
  }

  function changed() {
    const before = snap?.layout;
    snap = compute(before);
    if (snap.layout !== before) deps.publish(snap.layout);
    listeners.forEach((l) => l());
  }

  function take(next: LayoutInputs) {
    inputs = next;
    deps.pluginInputs(next.plugins);
  }

  function loadCache() {
    try {
      const raw = deps.storage?.getItem(INPUTS_KEY);
      const cached = raw ? (JSON.parse(raw) as Partial<Cached>) : null;
      const got = cached?.v === 1 && typeof cached.at === "number" ? asInputs(cached.inputs) : null;
      if (!got) return;
      take(got);
      source = "cache";
      fetchedAt = cached!.at!;
    } catch {
      /* a broken cache: the base until the first fetch */
    }
  }

  /** The latest server inputs, staged or not: the next start applies them. */
  function saveCache() {
    const keep = latest ?? inputs;
    if (!keep) return;
    try {
      deps.storage?.setItem(INPUTS_KEY, JSON.stringify({ v: 1, at: fetchedAt ?? deps.now(), inputs: keep } satisfies Cached));
    } catch {
      /* private mode: this run only */
    }
  }

  function stage(next: LayoutInputs | null) {
    held = next;
    if (!next || !inputs) return void (staged = null);
    const before = resolved(inputs, []).layout;
    const after = resolved(next, []).layout;
    const summary = describeChanges(before, after, { before: inputs.plugins, after: next.plugins }, deps.pluginName);
    // Nothing this person would see (another layer already hid it): no prompt, it just applies.
    if (!summary.length && JSON.stringify(before) === JSON.stringify(after)) {
      take(next);
      held = null;
      staged = null;
      return;
    }
    staged = { revision: next.revision, summary };
  }

  /** A fetched `next`: all of it when it's mine or nothing else differs, else my parts now and the rest staged. */
  function receive(next: LayoutInputs, mine: OwnWrites) {
    const quiet = !mine.all && !mine.plugins && mine.targets.size === 0;
    if (quiet && latest && sameInputs(next, latest)) return;
    latest = next;
    saveCache();
    const keep = mine.all || !inputs ? next : heldBack(inputs, next, mine, deps.customizing?.() ?? false);
    const same = sameInputs(keep, next);
    take(same ? next : keep);
    stage(same ? null : next);
  }

  function takeOwn(): OwnWrites {
    const mine = own;
    own = { all: false, plugins: false, targets: new Set() };
    return mine;
  }

  function giveBack(mine: OwnWrites) {
    own = { all: own.all || mine.all, plugins: own.plugins || mine.plugins, targets: new Set([...own.targets, ...mine.targets]) };
  }

  async function fetchOnce() {
    const mine = takeOwn();
    try {
      const raw = await deps.fetchInputs(latest?.revision || undefined);
      const got = raw === null ? null : asInputs(raw);
      if (raw !== null && !got) throw new Error("The layout the server sent isn't one this version reads");
      source = "server";
      fetchedAt = deps.now();
      if (got) receive(got, mine);
      error = null;
    } catch (e) {
      giveBack(mine);
      error = message(e);
    }
    changed();
  }

  // Each refresh() asks for a fetch that starts after it was called: one in flight, at most one queued.
  let wanted = 0;
  let done = 0;
  let loop: Promise<void> | null = null;
  function refresh(why: RefreshWhy = "poll"): Promise<void> {
    if (why === "all") own.all = true;
    if (why === "plugins") own.plugins = true;
    wanted++;
    loop ??= (async () => {
      try {
        while (done < wanted) {
          const upTo = wanted;
          await fetchOnce();
          done = upTo;
        }
      } finally {
        loop = null;
      }
    })();
    return loop;
  }

  function applyStaged() {
    if (!held) return;
    take(held);
    stage(null);
    changed();
  }

  function settle() {
    if (!held || !inputs) return;
    const next = held;
    const keep = heldBack(inputs, next, { all: false, plugins: false, targets: new Set() }, deps.customizing?.() ?? false);
    const same = sameInputs(keep, next);
    take(same ? next : keep);
    stage(same ? null : next);
    changed();
  }

  function drop(ids: readonly number[]) {
    if (!ids.length) return;
    pending = pending.filter((p) => !ids.includes(p.id));
    changed();
  }

  /** The saved ops, merged into the inputs at once, so the layout holds even if the refetch fails. */
  function merge(target: LayoutTarget, ops: readonly LayoutOp[], replace = false) {
    const next = inputs ? { ...inputs, overlays: inputs.overlays.map((o) => ({ ...o })) } : { revision: "", base_version: "", overlays: [], plugins: [] };
    const o = next.overlays.find((x) => targetOf(x) === target) ?? insertOverlay(next.overlays, target);
    o.ops = replace ? [...ops] : [...o.ops, ...ops];
    inputs = next;
  }

  /** Whether `target`'s ops are part of my layout (an overlay I manage may reach other people only). */
  const appliesToMe = (target: LayoutTarget) => target === "me" || target === "org" || !!inputs?.overlays.some((o) => targetOf(o) === target);

  /** Saved ops of the session overlay stay in it (the inputs don't carry it). */
  function mergeSaved(target: LayoutTarget, ops: readonly LayoutOp[]) {
    const s = session;
    const own = s?.overlay.slug === target && !inputs?.overlays.some((o) => o.slug === target);
    if (own) session = { ...s, overlay: { ...s.overlay, ops: [...s.overlay.ops, ...ops] } };
    else if (appliesToMe(target)) merge(target, ops);
  }

  async function saveOps(target: LayoutTarget, ops: readonly LayoutOp[], note?: string) {
    const mine = pending.filter((p) => p.target === target).map((p) => p.id);
    let result: OverlayOpsResult;
    try {
      result = await deps.appendOps(target, [...ops], note);
    } catch (e) {
      drop(mine);
      throw e;
    }
    mergeSaved(target, ops);
    pending = pending.filter((p) => !mine.includes(p.id));
    own.targets.add(target);
    changed();
    await refresh();
    return result;
  }

  async function resetMine() {
    await deps.resetMine();
    pending = pending.filter((p) => p.target !== "me");
    merge("me", [], true);
    own.targets.add("me");
    changed();
    await refresh();
  }

  function applyLocalOps(target: LayoutTarget, ops: readonly LayoutOp[]) {
    const id = nextId++;
    pending = [...pending, { id, target, ops: [...ops] }];
    changed();
    return () => drop([id]);
  }

  loadCache();
  changed();
  return {
    snapshot: () => snap!,
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    refresh,
    applyStaged,
    settle,
    applyLocalOps,
    saveOps,
    resetMine,
    recompute: changed,
    markOwn(target) {
      own.targets.add(target);
      return refresh();
    },
    setSessionOverlay(s) {
      session = s;
      changed();
    },
    sessionOverlay: () => session,
  };
}

// ---------- the effective catalog (CONTRACT §6.2) ----------

const COLORS: ReadonlySet<string> = new Set<SpaceColor>(["orange", "amber", "green", "blue", "purple", "pink", "slate", "red"]);

/** A list's nav rows for the session ops: one per page kind (the first), only pages the catalog has. */
function navEntries(nodes: readonly NavNode[], kinds: ReadonlySet<string>): CatalogNavEntry[] {
  const seen = new Set<string>();
  const out: CatalogNavEntry[] = [];
  for (const n of nodes) {
    if (!kinds.has(n.page) || seen.has(n.page)) continue;
    seen.add(n.page);
    out.push(n.label === undefined ? { kind: n.page } : { kind: n.page, label: n.label });
  }
  return out;
}

const sameNav = (a: readonly CatalogNavEntry[], b: readonly CatalogNavEntry[]) =>
  a.length === b.length && a.every((e, i) => e.kind === b[i].kind && e.label === b[i].label);

/** `own` when `next` differs from it in none of `keys` (unchanged entries keep their identity), else `next`. */
function keep<T>(own: T, next: T, keys: readonly (keyof T)[]): T {
  return keys.every((k) => own[k] === next[k]) ? own : next;
}

function pageEntry(node: PageNode | undefined, own: CatalogPage): CatalogPage {
  if (!node) return own;
  const next = { ...own, title: node.title ?? own.title, icon: node.icon ?? own.icon, description: node.description ?? own.description };
  return keep(own, next, ["title", "icon", "description"]);
}

/** A `cfg:` or `plugin:` page, as the session ops need it (its title for new tabs). */
const addedPage = (node: PageNode): CatalogPage => ({
  kind: node.id,
  title: node.title || node.id,
  icon: node.icon && hasIcon(node.icon) ? node.icon : node.source === "plugin" ? "box" : "layout-dashboard",
  description: node.description ?? "",
  spaces: [],
});

function spaceEntry(node: SpaceNode, own: CatalogSpace | undefined, nav: CatalogNavEntry[]): CatalogSpace {
  const color = (node.color && COLORS.has(node.color) ? node.color : (own?.color ?? "slate")) as SpaceColor;
  const purpose = node.purpose ?? own?.purpose;
  const next: CatalogSpace = {
    id: node.id,
    name: node.title,
    short: node.short ?? own?.short ?? node.title,
    lifecycle: node.lifecycle === undefined ? (own?.lifecycle ?? null) : node.lifecycle,
    icon: node.icon ?? own?.icon ?? "circle",
    color,
    ...(purpose === undefined ? {} : { purpose }),
    ...(node.home ? { home: node.home } : {}),
    nav,
  };
  return own && sameNav(own.nav, nav) ? keep(own, next, ["id", "name", "short", "lifecycle", "icon", "color", "purpose", "home"]) : next;
}

/** The `Catalog` the session ops use for `layout` (CONTRACT §6.2): its spaces, nav, global rows and pages (cfg:, plugin: too). */
// Hidden spaces and rows stay (their tabs stay put; the shell hides them). The built-in base gives `builtin` itself.
export function effectiveCatalog(layout: Layout, builtin: Catalog): Catalog {
  const ownPages = new Set(builtin.pages.map((p) => p.kind));
  const pages = [...builtin.pages.map((p) => pageEntry(layout.pages[p.kind], p)), ...Object.values(layout.pages).filter((n) => !ownPages.has(n.id)).map(addedPage)];
  const kinds = new Set(pages.map((p) => p.kind));
  const spaces = layout.spaces.map((s) => spaceEntry(s, builtin.spaces.find((b) => b.id === s.id), navEntries(s.nav, kinds)));
  const global = navEntries(layout.global, kinds);
  const unchanged =
    pages.length === builtin.pages.length &&
    pages.every((p, i) => p === builtin.pages[i]) &&
    spaces.length === builtin.spaces.length &&
    spaces.every((s, i) => s === builtin.spaces[i]) &&
    sameNav(global, builtin.global);
  return unchanged ? builtin : { ...builtin, spaces, pages, global };
}

// ---------- this window's store ----------

const storage = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

function appendTo(target: LayoutTarget, ops: LayoutOp[], note?: string): Promise<OverlayOpsResult> {
  return target === "me" ? api.appendMyLayoutOps(ops, note) : api.appendOverlayOps(target, ops, note);
}

/** Pushes the layout's effective catalog to the session ops; a refused catalog leaves the old one. */
function publishCatalog(layout: Layout) {
  setCatalog(effectiveCatalog(layout, builtinCatalog)).catch((e) => console.warn("[layout] effective catalog:", message(e)));
}

export const layoutStore: LayoutStore = createLayoutStore({
  fetchInputs: fetchLayoutInputs,
  appendOps: appendTo,
  resetMine: api.resetMyLayout,
  storage: storage(),
  now: () => Date.now(),
  base: builtinBase,
  devOverlays: devPluginOverlays,
  publish: publishCatalog,
  pluginInputs: setPluginInputs,
  customizing: () => customizeState().active,
  pluginName,
});

// ---------- who the caller is to the platform (GET /platform/me) ----------

let me: PlatformMe | null = null;
const meListeners = new Set<() => void>();

async function loadMe() {
  const next = await api.me().catch(() => null);
  if (JSON.stringify(next) === JSON.stringify(me)) return;
  me = next;
  meListeners.forEach((l) => l());
}

export const currentMe = () => me;

export function subscribeMe(fn: () => void): () => void {
  start();
  meListeners.add(fn);
  return () => void meListeners.delete(fn);
}

// ---------- when to fetch: at start and sign-in, on focus (≥ 10 s since the last try), every 30 s while shown ----------

let started = false;
let lastTry = 0;

function refetch(why: RefreshWhy = "poll"): Promise<void> {
  lastTry = Date.now();
  return layoutStore.refresh(why);
}

const shown = () => document.visibilityState !== "hidden";

function onFocus() {
  if (shown() && Date.now() - lastTry >= FOCUS_REFETCH_MS) void refetch();
}

/** Starts fetching (idempotent). The first subscriber calls it; under test nothing fetches unless a test does. */
export function start() {
  if (started || typeof window === "undefined" || import.meta.env?.MODE === "test") return;
  started = true;
  void refetch("all");
  void loadMe();
  addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onFocus);
  setInterval(() => shown() && void refetch(), POLL_MS);
  onLayoutRefreshRequest(() => refetch("plugins"));
  subscribeDevPlugins(() => layoutStore.recompute());
  subscribeCustomize(() => (syncSessionOverlay(), customizeState().active || layoutStore.settle()));
  let signedIn: boolean | null = null;
  omega.data.onStatus((s) => {
    if (signedIn !== null && s.signedIn !== signedIn) void loadMe();
    if (s.signedIn && (signedIn === false || (signedIn === null && layoutStore.snapshot().error))) void refetch("all");
    signedIn = s.signedIn;
  });
}

/** The store's subscribe, starting it on first use. */
export function subscribeLayout(fn: () => void): () => void {
  start();
  return layoutStore.subscribe(fn);
}

/** Customize's optimistic edit and its save (CONTRACT §6.5), and Settings › Layout's Reset. */
export const applyLocalOps = (target: LayoutTarget, ops: readonly LayoutOp[]) => layoutStore.applyLocalOps(target, ops);
export const saveOps = (target: LayoutTarget, ops: readonly LayoutOp[], note?: string) => layoutStore.saveOps(target, ops, note);
export const resetMyLayout = () => layoutStore.resetMine();
/** An explicit check (Settings › Layout, a deep link waiting for a page): everything applies. */
export const refreshLayout = () => layoutStore.refresh("all");
/** The prompt's Update: someone else's staged changes, now. */
export const applyStagedLayout = () => layoutStore.applyStaged();
/** The admin portal wrote `target` (`org` or an overlay slug): mine, so it applies without the Update prompt. */
export const markOwnWrite = (target: LayoutTarget) => layoutStore.markOwn(target);

// ---------- Customize on an overlay I don't receive: resolved in for the session only ----------

/** The overlay and the audience priorities it sorts among, from the server. */
export async function loadSessionOverlay(slug: string): Promise<SessionOverlay> {
  const [o, list] = await Promise.all([api.getOverlay(slug), api.listOverlays().catch(() => [])]);
  const priorities = Object.fromEntries(list.filter((x) => x.scope === "audience").map((x) => [x.slug, x.priority]));
  return { overlay: { slug: o.slug, scope: o.scope, revision: o.revision, locked: o.locked === true, ops: o.ops }, priority: o.priority, priorities };
}

let sessionSlug: string | null = null;

/** Follows Customize's target: an audience overlay is loaded (unless the caller set it) and dropped when the session ends. */
export function syncSessionOverlay(load: (slug: string) => Promise<SessionOverlay> = loadSessionOverlay): void {
  const { active, target } = customizeState();
  const slug = active && target.kind === "overlay" ? target.slug : null;
  const have = layoutStore.sessionOverlay();
  if (!slug || have?.overlay.slug === slug) {
    sessionSlug = slug;
    if (!slug && have) layoutStore.setSessionOverlay(null);
    return;
  }
  if (slug === sessionSlug) return;
  sessionSlug = slug;
  if (have) layoutStore.setSessionOverlay(null);
  load(slug).then(
    (s) => sessionSlug === slug && layoutStore.setSessionOverlay(s),
    (e) => console.warn("[layout] customize target:", message(e)),
  );
}
