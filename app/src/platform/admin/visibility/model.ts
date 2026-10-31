// The Visibility tab's logic, pure: who an overlay reaches, the layers an audience gets, the tree as they see it,
// where each row's hidden state comes from, and the ops one eye toggle writes (CONTRACT §3, §6.1).
import { formatSegment } from "../../layout/address";
import { pluginOps, resolve } from "../../layout/resolve";
import type { Layout, LayoutNode, LayoutOp, OverlayOps, PluginInput } from "../../layout/types";
import type { Audience, Overlay, PluginDetail } from "../../types";
import type { AdminAudience, DirectoryPerson } from "../types";

export type Who = { kind: "everyone" } | { kind: "department"; name: string } | { kind: "person"; person: DirectoryPerson };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Whether an audience reaches everyone in `who` (a department as a whole, one person, or everybody). */
export function reaches(a: Audience | undefined, who: Who): boolean {
  if (!a) return false;
  if (a.everyone) return true;
  if (who.kind === "department") return (a.departments ?? []).includes(who.name);
  if (who.kind !== "person") return false;
  const dept = who.person.department;
  return (a.people ?? []).some((p) => same(p, who.person.email)) || (!!dept && (a.departments ?? []).includes(dept));
}

const byPriority = (a: Overlay, b: Overlay) => a.priority - b.priority || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);

/** The stored overlays `who` gets, in resolution order: org, then enabled audience overlays by priority, slug. */
export function layersFor(entries: readonly AdminAudience[], who: Who): Overlay[] {
  const org = entries.filter((e) => e.overlay.scope === "org").map((e) => e.overlay);
  const aud = entries.map((e) => e.overlay).filter((o) => o.scope === "audience" && o.enabled && reaches(o.audience, who));
  return [...org, ...aud.sort(byPriority)];
}

/** The entry whose overlay a toggle for `who` writes to; null until it has been ensured. */
export function targetEntry(entries: readonly AdminAudience[], who: Who): AdminAudience | null {
  if (who.kind === "everyone") return entries.find((e) => e.overlay.scope === "org") ?? null;
  if (who.kind === "department") return entries.find((e) => e.kind === "department" && e.key === who.name) ?? null;
  return entries.find((e) => e.kind === "person" && same(e.key, who.person.email)) ?? null;
}

const live = (p: PluginDetail) => p.enabled !== false && !p.archived;

/** The plugins `who` is offered, as their contributions' ops (base + these = what they start from). */
export function pluginLayers(plugins: readonly PluginDetail[], who: Who): OverlayOps[] {
  return plugins
    .filter((p) => live(p) && reaches(p.audience ?? { everyone: true, people: [], departments: [] }, who))
    .map((p) => ({ overlay: `plugin:${p.id}`, ops: pluginOps({ id: p.id, contributes: p.contributes } as PluginInput) }))
    .filter((o) => o.ops.length > 0);
}

// ---------- the tree ----------

export interface Row {
  address: string;
  kind: string;
  label: string;
  icon?: string;
  hidden: boolean;
  /** Nav rows: the page they open (its own hidden state hides the row too). */
  page?: string;
  /** Plugin spaces and pages: the plugin id. */
  plugin?: string;
  /** The server says a locked overlay hid it (`?as=` previews; read defensively). */
  locked?: boolean;
  children: Row[];
}

const seg = (kind: string, id: string) => formatSegment({ kind, id });
const lockedOf = (n: object): true | undefined => ((n as { locked?: unknown }).locked === true ? true : undefined);
const words = (id: string) => id.replace(/^plugin:[^/]+\//, "").replace(/[._~-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

function nodeRows(nodes: readonly LayoutNode[] | undefined, parent: string): Row[] {
  return (nodes ?? []).map((n) => {
    const address = `${parent}/${seg(n.kind ?? "section", n.id)}`;
    const label = n.title || n.label || words(n.id);
    return { address, kind: n.kind ?? "section", label, icon: n.icon, hidden: n.hidden === true, locked: lockedOf(n), children: nodeRows(n.children, address) };
  });
}

function navRow(layout: Layout, n: { id: string; page: string; label?: string; icon?: string; hidden: boolean }, parent: string): Row {
  const page = layout.pages[n.page];
  const address = `${parent}/${seg("nav", n.id)}`;
  const fixed = !page || page.layout === "fixed";
  return {
    address, kind: "nav", label: n.label || page?.title || words(n.page), icon: n.icon ?? page?.icon, hidden: n.hidden === true,
    page: n.page, plugin: page?.plugin, locked: lockedOf(n) ?? (page?.hidden ? lockedOf(page) : undefined),
    children: fixed ? [] : nodeRows(page.sections, seg("page", n.page)),
  };
}

/** Every row as the layout has it, hidden ones included: global rows first, then each space with its nav. */
export function treeOf(layout: Layout): Row[] {
  const global: Row = {
    address: "global", kind: "global", label: "In every space", hidden: false,
    children: layout.global.filter((n) => layout.pages[n.page]).map((n) => navRow(layout, n, "global")),
  };
  const spaces = layout.spaces.map((s): Row => {
    const address = seg("space", s.id);
    const nav = s.nav.filter((n) => layout.pages[n.page]).map((n) => navRow(layout, n, address));
    return { address, kind: "space", label: s.title, icon: s.icon, hidden: s.hidden, plugin: s.plugin, locked: lockedOf(s), children: nav };
  });
  return [global, ...spaces];
}

/** Every address's own hidden state, pages included (`page:<id>`), so a row hidden through its page counts. */
export function hiddenMap(layout: Layout): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const walk = (rows: readonly Row[]) => rows.forEach((r) => (out.set(r.address, r.hidden), walk(r.children)));
  walk(treeOf(layout));
  for (const [id, p] of Object.entries(layout.pages)) out.set(seg("page", id), p.hidden === true);
  return out;
}

// ---------- where a row's state comes from ----------

/** One step of resolution: what was applied (null = the base and plugins) and every address's hidden state after it. */
export interface Step {
  overlay: Overlay | null;
  hidden: Map<string, boolean>;
}

const toOps = (o: Overlay): OverlayOps => ({ overlay: o.slug, ops: o.ops });

/** The layout after each layer: the base with plugins, then each overlay in turn. Last one = as they see it. */
export function stepsFor(base: Layout, plugins: readonly OverlayOps[], layers: readonly Overlay[]): { steps: Step[]; layout: Layout } {
  let layout = resolve(base, plugins).layout;
  const steps: Step[] = [{ overlay: null, hidden: hiddenMap(layout) }];
  layers.forEach((o, i) => {
    layout = resolve(base, [...plugins, ...layers.slice(0, i + 1).map(toOps)]).layout;
    steps.push({ overlay: o, hidden: hiddenMap(layout) });
  });
  return { steps, layout };
}

/** The last step that changed `address`'s hidden state (0 when nothing did, or it isn't there). */
export function sourceStep(steps: readonly Step[], address: string): number {
  let at = 0;
  let prev: boolean | undefined;
  steps.forEach((s, i) => {
    const v = s.hidden.get(address);
    if (v !== undefined && v !== prev && prev !== undefined) at = i;
    if (v !== undefined) prev = v;
  });
  return at;
}

/** A nav row is off when it or its page is: the address whose state decides it, and that state. */
export function deciding(row: Row, hidden: ReadonlyMap<string, boolean>): { address: string; hidden: boolean } {
  if (hidden.get(row.address)) return { address: row.address, hidden: true };
  const page = row.page ? seg("page", row.page) : null;
  if (page && hidden.get(page)) return { address: page, hidden: true };
  return { address: row.address, hidden: false };
}

// ---------- one eye toggle ----------

const isVis = (op: LayoutOp, target: string) => (op.op === "hide" || op.op === "show") && op.target === target;

/** The addresses a toggle must change: the row, plus its page when showing a row whose page is hidden. */
export function toggleTargets(row: Row, hide: boolean, hidden: ReadonlyMap<string, boolean>): string[] {
  const page = row.page ? seg("page", row.page) : null;
  return !hide && page && hidden.get(page) ? [row.address, page] : [row.address];
}

// The target overlay's new ops for one toggle: its hide/show ops on each address dropped, then `hide`/`show`
// appended only where the layers below and the rest of its ops don't already give the wanted state.
export function toggleOps(base: Layout, plugins: readonly OverlayOps[], layers: readonly Overlay[], target: Overlay, addresses: readonly string[], hide: boolean): LayoutOp[] {
  const at = layers.findIndex((o) => o.slug === target.slug);
  const below = (at < 0 ? layers : layers.slice(0, at)).map(toOps);
  let ops = target.ops.filter((op) => !addresses.some((a) => isVis(op, a)));
  for (const address of addresses) {
    const now = hiddenMap(resolve(base, [...plugins, ...below, { overlay: target.slug, ops }]).layout).get(address);
    if (now !== hide) ops = [...ops, { op: hide ? "hide" : "show", target: address }];
  }
  return ops;
}

/** The ops `next` adds to `prev` when it only appends (one POST …/ops); null when something was taken out (PUT). */
export function appended(prev: readonly LayoutOp[], next: readonly LayoutOp[]): LayoutOp[] | null {
  if (next.length < prev.length) return null;
  const head = JSON.stringify(next.slice(0, prev.length)) === JSON.stringify(prev);
  return head ? next.slice(prev.length) : null;
}

/** Rows (and their ancestors) whose label matches `q`; everything when `q` is blank. */
export function filterRows(rows: readonly Row[], q: string, only?: (r: Row) => boolean): Row[] {
  const t = q.trim().toLowerCase();
  if (!t && !only) return [...rows];
  const hit = (r: Row) => (!t || r.label.toLowerCase().includes(t)) && (!only || only(r));
  return rows.flatMap((r) => {
    const kids = filterRows(r.children, t, only);
    if (hit(r)) return [only ? { ...r, children: kids } : r];
    return kids.length ? [{ ...r, children: kids }] : [];
  });
}
