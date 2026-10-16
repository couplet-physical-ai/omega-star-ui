// ChangeWatch's feed: the events this tab holds (newest first, deduped by seq, capped), what
// arrived while paused, and the pure steps from events to the rows on screen: filter → burst
// groups (same actor + record within 2 s) → flat rows with fixed heights for the virtual list.

import type { ActorKind, ChangeEvent, ChangeOp } from "../../omega/changewatch/types";

// ---------- the feed store ----------

export interface FeedSnapshot {
  /** Newest first. */
  events: readonly ChangeEvent[];
  /** Live events held while paused (oldest first). */
  buffered: number;
  paused: boolean;
  /** seq → when this window got it live (ms), for the arrival flash. */
  arrived: ReadonlyMap<number, number>;
  /** Where continuity broke (a reset): seq → how many changes are missing just above it (> 0 only). */
  gaps: ReadonlyMap<number, number>;
  version: number;
}

export const FEED_CAP = 20_000;

export class Feed {
  private events: ChangeEvent[] = [];
  private seqs = new Set<number>();
  private arrived = new Map<number, number>();
  private held: ChangeEvent[] = [];
  private heldSeqs = new Set<number>();
  /** The newest seq held when a reset broke continuity. */
  private gaps = new Set<number>();
  private paused = false;
  private version = 0;
  private snap: FeedSnapshot | null = null;
  private subs = new Set<() => void>();

  constructor(private cap = FEED_CAP, private now: () => number = () => Date.now()) {}

  subscribe = (fn: () => void) => {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  };

  snapshot = (): FeedSnapshot => {
    this.snap ??= { events: this.events, buffered: this.held.length, paused: this.paused, arrived: this.arrived, gaps: this.missing(), version: this.version };
    return this.snap;
  };

  /** Audit seqs are gap-free, so a break's size is the distance to the next change held above it. */
  private missing(): Map<number, number> {
    const out = new Map<number, number>();
    if (!this.gaps.size) return out;
    const idx = new Map<number, number>();
    this.events.forEach((e, i) => this.gaps.has(e.seq) && idx.set(e.seq, i));
    for (const [seq, i] of idx) {
      const above = i > 0 ? this.events[i - 1].seq : null;
      if (above !== null && above - seq - 1 > 0) out.set(seq, above - seq - 1);
    }
    return out;
  }

  private changed() {
    this.version++;
    this.snap = null;
    for (const f of this.subs) f();
  }

  /** Events from the stream (any order, maybe seen before). Live ones flash; while paused they wait. */
  add(items: readonly ChangeEvent[], opts: { backfill?: boolean } = {}) {
    const fresh = items.filter((e) => !this.seqs.has(e.seq) && !this.heldSeqs.has(e.seq));
    if (!fresh.length) return;
    if (this.paused && !opts.backfill) {
      for (const e of fresh) this.heldSeqs.add(e.seq);
      this.held.push(...fresh);
      return this.changed();
    }
    this.merge(fresh, !opts.backfill);
    this.changed();
  }

  private merge(fresh: ChangeEvent[], live: boolean) {
    const t = this.now();
    for (const e of fresh) {
      this.seqs.add(e.seq);
      if (live) this.arrived.set(e.seq, t);
    }
    const desc = [...fresh].sort((a, b) => b.seq - a.seq);
    const top = this.events[0]?.seq ?? -Infinity;
    // The common case: everything is newer than what we hold, so it goes on top.
    this.events = desc[desc.length - 1].seq > top ? [...desc, ...this.events] : mergeDesc(this.events, desc);
    if (this.events.length > this.cap) this.trim();
    if (this.arrived.size > 2000) this.forgetFlashes(t);
  }

  private trim() {
    for (const e of this.events.slice(this.cap)) {
      this.seqs.delete(e.seq);
      this.arrived.delete(e.seq);
      this.gaps.delete(e.seq);
    }
    this.events = this.events.slice(0, this.cap);
  }

  private forgetFlashes(t: number) {
    for (const [seq, at] of this.arrived) if (t - at > 10_000) this.arrived.delete(seq);
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.changed();
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    const held = this.held;
    this.held = [];
    this.heldSeqs.clear();
    if (held.length) this.merge(held, true);
    this.changed();
  }

  /** The stream couldn't resume: what comes next doesn't continue the newest event held now. */
  markGap() {
    const top = this.held.length ? Math.max(...this.held.map((e) => e.seq)) : this.events[0]?.seq;
    if (top === undefined) return;
    this.gaps.add(top);
    this.changed();
  }

  clear() {
    this.events = [];
    this.seqs.clear();
    this.arrived.clear();
    this.held = [];
    this.heldSeqs.clear();
    this.gaps.clear();
    this.changed();
  }

  get size() {
    return this.events.length;
  }
}

function mergeDesc(a: readonly ChangeEvent[], b: readonly ChangeEvent[]): ChangeEvent[] {
  const out: ChangeEvent[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (j >= b.length || (i < a.length && a[i].seq > b[j].seq)) out.push(a[i++]);
    else out.push(b[j++]);
  }
  return out;
}

// ---------- filters ----------

export type Who = "all" | "humans" | "sims";

export interface ViewFilters {
  ops: ReadonlySet<ChangeOp>;
  types: ReadonlySet<string>;
  actors: ReadonlySet<ActorKind>;
  who: Who;
  scenario: string | null;
  q: string;
}

export const NO_FILTERS: ViewFilters = { ops: new Set(), types: new Set(), actors: new Set(), who: "all", scenario: null, q: "" };

export const isFiltered = (f: ViewFilters) => f.ops.size > 0 || f.types.size > 0 || f.actors.size > 0 || f.who !== "all" || f.scenario !== null || f.q.trim() !== "";

/** A sim's work: a sim actor, or anything a scenario wrote. */
export const isSim = (e: ChangeEvent) => e.actor.kind === "sim" || !!e.scenario;
export const isHuman = (e: ChangeEvent) => e.actor.kind === "person";

const text = (v: unknown) => (v == null ? "" : typeof v === "string" ? v : JSON.stringify(v));

function haystack(e: ChangeEvent): string {
  const parts = [e.label, e.summary, e.action, e.entity_type, e.actor.name, e.actor.on_behalf_of, e.scenario, e.entity_id];
  for (const c of e.changes) parts.push(c.field, text(c.from), text(c.to));
  return parts.filter(Boolean).join(" \u0001 ").toLowerCase();
}

const hay = new WeakMap<ChangeEvent, string>();
const hayOf = (e: ChangeEvent) => {
  let h = hay.get(e);
  if (h === undefined) hay.set(e, (h = haystack(e)));
  return h;
};

/** Each word of the query appears somewhere in the event (label, summary, action, actor, diff, …). */
export function matchesQuery(e: ChangeEvent, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const h = hayOf(e);
  return words.every((w) => h.includes(w));
}

export function matches(e: ChangeEvent, f: ViewFilters): boolean {
  if (f.ops.size && !f.ops.has(e.op)) return false;
  if (f.types.size && !f.types.has(e.entity_type)) return false;
  if (f.actors.size && !f.actors.has(e.actor.kind)) return false;
  if (f.who === "humans" && !isHuman(e)) return false;
  if (f.who === "sims" && !isSim(e)) return false;
  if (f.scenario !== null && e.scenario !== f.scenario) return false;
  return matchesQuery(e, f.q);
}

export const filterEvents = (events: readonly ChangeEvent[], f: ViewFilters) => (isFiltered(f) ? events.filter((e) => matches(e, f)) : events);

// ---------- facets (what the filter menus offer, with counts) ----------

export interface Facets {
  ops: Record<ChangeOp, number>;
  types: [string, number][];
  actors: Record<ActorKind, number>;
  scenarios: [string, number][];
  humans: number;
  sims: number;
}

export function facetsOf(events: readonly ChangeEvent[]): Facets {
  const ops: Record<ChangeOp, number> = { add: 0, edit: 0, remove: 0, event: 0 };
  const actors: Record<ActorKind, number> = { person: 0, agent: 0, sim: 0, llm: 0, system: 0 };
  const types = new Map<string, number>();
  const scenarios = new Map<string, number>();
  let humans = 0;
  let sims = 0;
  for (const e of events) {
    ops[e.op]++;
    actors[e.actor.kind]++;
    types.set(e.entity_type, (types.get(e.entity_type) ?? 0) + 1);
    if (e.scenario) scenarios.set(e.scenario, (scenarios.get(e.scenario) ?? 0) + 1);
    if (isHuman(e)) humans++;
    if (isSim(e)) sims++;
  }
  const byCount = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { ops, actors, types: byCount(types), scenarios: byCount(scenarios), humans, sims };
}

// ---------- burst groups ----------

export const BURST_MS = 2000;

export interface Group {
  /** Stable while the group grows: its oldest event's seq. */
  key: string;
  /** Newest first; [0] is the head the row shows. */
  events: ChangeEvent[];
}

const parsed = new WeakMap<ChangeEvent, number>();
const ms = (e: ChangeEvent) => {
  let t = parsed.get(e);
  if (t === undefined) {
    t = Date.parse(e.at);
    if (Number.isNaN(t)) t = 0;
    parsed.set(e, t);
  }
  return t;
};

export const actorKey = (e: ChangeEvent) => `${e.actor.kind}:${e.actor.name}:${e.actor.on_behalf_of ?? ""}`;
/** The record a change is about: what a click opens when there is a link, else the row itself. */
export const recordKey = (e: ChangeEvent) => (e.link ? `${e.link.type}:${e.link.id}` : `${e.entity_type}:${e.entity_id}`);

/**
 * Bursts: the same actor changing the same record with ≤ 2 s between neighbouring changes is
 * one group, even when other changes land in between. Input and groups are newest first.
 */
export function groupEvents(events: readonly ChangeEvent[], windowMs = BURST_MS): Group[] {
  const groups: Group[] = [];
  const open = new Map<string, { g: Group; oldest: number }>();
  for (const e of events) {
    const k = actorKey(e) + "|" + recordKey(e);
    const t = ms(e);
    const o = open.get(k);
    if (o && o.oldest - t <= windowMs && o.oldest - t >= -windowMs) {
      o.g.events.push(e);
      o.oldest = Math.min(o.oldest, t);
      continue;
    }
    const g: Group = { key: "", events: [e] };
    groups.push(g);
    open.set(k, { g, oldest: t });
    if (open.size > 512) for (const [kk, v] of open) if (v.oldest - t > windowMs) open.delete(kk);
  }
  for (const g of groups) g.key = "g" + g.events[g.events.length - 1].seq;
  return groups;
}

// ---------- flat rows for the virtual list ----------

export type FlatRow =
  | { kind: "event"; key: string; group: Group; ev: ChangeEvent; expanded: boolean }
  | { kind: "child"; key: string; group: Group; ev: ChangeEvent; index: number; last: boolean }
  | { kind: "gap"; key: string; missing: number | null };

export const ROW_H: Record<FlatRow["kind"], number> = { event: 58, child: 40, gap: 34 };

export interface Flat {
  rows: FlatRow[];
  /** offsets[i] = top of rows[i]; offsets[rows.length] = total height. */
  offsets: number[];
}

/** Groups to rows: each group's head, its other events when expanded, and a gap row where a reset broke continuity. */
export function flatten(groups: readonly Group[], expanded: ReadonlySet<string>, gaps: ReadonlyMap<number, number> = new Map()): Flat {
  const rows: FlatRow[] = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    if (gaps.size && gi > 0) {
      const at = g.events.find((e) => gaps.has(e.seq));
      if (at) rows.push({ kind: "gap", key: `gap${at.seq}`, missing: gaps.get(at.seq) ?? null });
    }
    const open = g.events.length > 1 && expanded.has(g.key);
    rows.push({ kind: "event", key: g.key, group: g, ev: g.events[0], expanded: open });
    if (open)
      for (let i = 1; i < g.events.length; i++)
        rows.push({ kind: "child", key: `${g.key}:${g.events[i].seq}`, group: g, ev: g.events[i], index: i, last: i === g.events.length - 1 });
  }
  const offsets = new Array<number>(rows.length + 1);
  offsets[0] = 0;
  for (let i = 0; i < rows.length; i++) offsets[i + 1] = offsets[i] + ROW_H[rows[i].kind];
  return { rows, offsets };
}

/** The row at a pixel offset (binary search over offsets). */
export function rowAt(offsets: readonly number[], y: number): number {
  let lo = 0;
  let hi = offsets.length - 2;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The slice of rows a viewport shows, plus overscan. */
export function visibleRange(offsets: readonly number[], top: number, height: number, overscan = 6): [number, number] {
  const n = offsets.length - 1;
  if (n <= 0) return [0, 0];
  const first = Math.max(0, rowAt(offsets, top) - overscan);
  const last = Math.min(n, rowAt(offsets, top + height) + 1 + overscan);
  return [first, last];
}

// ---------- rate (events per minute) ----------

export const RATE_MINUTES = 30;

/** Changes per minute for the last `minutes` minutes (oldest first) and the last 60 s. */
export function rateOf(events: readonly ChangeEvent[], now: number, minutes = RATE_MINUTES): { buckets: number[]; perMin: number } {
  const buckets = new Array<number>(minutes).fill(0);
  const start = now - minutes * 60_000;
  let perMin = 0;
  for (const e of events) {
    const t = Math.min(now, ms(e)); // a server clock a little ahead still counts as now
    if (t < start) continue; // seq order is commit order; `at` can be back-dated
    const i = Math.min(minutes - 1, Math.floor((t - start) / 60_000));
    if (i >= 0) buckets[i]++;
    if (now - t <= 60_000) perMin++;
  }
  return { buckets, perMin };
}

// ---------- time ----------

/** "now", "12s", "4m", "3h", "2d", then the date. */
export function shortAgo(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return "now";
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });
}

const exactFmt: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" };

/** "Oct 16, 2026, 09:12:04.318 · 2026-10-16T09:12:04.318Z" for the hover title. */
export function exactTime(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const d = new Date(t);
  return `${d.toLocaleString([], exactFmt)}.${String(d.getMilliseconds()).padStart(3, "0")} · ${d.toISOString()}`;
}

/** "+0.4s" between a child and its group's head. */
export function offsetLabel(head: ChangeEvent, e: ChangeEvent): string {
  const d = (ms(head) - ms(e)) / 1000;
  return d < 0.05 ? "same time" : `${d < 10 ? d.toFixed(1) : Math.round(d)}s before`;
}
