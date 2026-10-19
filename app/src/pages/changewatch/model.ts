// Activity's feed (ChangeWatch underneath): the events this tab holds (newest first, deduped by seq,
// capped), what arrived while paused, and the pure steps from events to rows: filter → burst groups
// (same actor + record within 60 s; check-ins fold per machine) → runs (a machine repeating one action)
// → day sections of one-line rows with fixed heights for the virtual list.

import { describeActor, eventSentence, explainCode, scenarioName, type EventInput } from "../../ui/human";
import { unitSeries } from "../../ui/human/helpers";
import type { ActorKind, ChangeEvent, ChangeOp } from "../../omega/changewatch/types";
import { areaOf, type Area } from "./area";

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
/** At most this many changes arriving together flash; more land quietly. */
export const FLASH_BATCH = 3;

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
    // A storm (a sim writing hundreds a second) doesn't flash the whole list: only a few at a time do.
    const flash = live && fresh.length <= FLASH_BATCH;
    for (const e of fresh) {
      this.seqs.add(e.seq);
      if (flash) this.arrived.set(e.seq, t);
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

  /** The oldest seq held, or null when empty. */
  get oldest(): number | null {
    return this.events.length ? this.events[this.events.length - 1].seq : null;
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

// ---------- what a change is (for people) ----------

/** The kit's input for a change: its sentence reads the facts, the actor and the scenario. */
export const eventInput = (e: ChangeEvent): EventInput => ({
  action: e.action, entity_type: e.entity_type, op: e.op, label: e.label, summary: e.summary, changes: e.changes,
  facts: (e.facts ?? null) as Record<string, unknown> | null, actor: e.actor, scenario: scenarioOf(e),
});

const sentences = new WeakMap<ChangeEvent, ReturnType<typeof eventSentence>>();
/** The kit sentence for a change ("Wiring harness for P3 #0094 moved to Rack slot A7L"), cached per event. */
export function sentenceOf(e: ChangeEvent) {
  let s = sentences.get(e);
  if (!s) {
    const kit = eventSentence(eventInput(e));
    const own = ownText(e);
    sentences.set(e, (s = own ? { ...kit, text: own } : kit));
  }
  return s;
}

/** "Omega Star (mac-mini)" → "Omega Star on mac-mini". */
const appOn = (label: string | null | undefined) => {
  const m = /^(.*?)\s*\(([^)]+)\)$/.exec(label ?? "");
  return m ? `${m[1]} on ${m[2]}` : label || "An app";
};

/** Rows the kit can only word from the record's kind ("A desktop app was added"): said in full (R1 #26, R4b F21). */
function ownText(e: ChangeEvent): string | null {
  switch (e.action) {
    case "desktop_app.registered":
    case "desktop_app.updated":
      // The server says which version on which computer ("Installed Omega Star 0.3.6 on Linux").
      if (/^(Installed|Updated) Omega Star\b/.test(e.summary ?? "")) return e.summary;
      return e.action.endsWith("registered") ? "Omega Star was installed on a computer" : "Omega Star was updated on a computer";
    case "oauth_client.authorized":
      return `${appOn(e.label)} was allowed to sign in`;
    case "oauth_client.registered":
      return `${appOn(e.label)} asked to sign in`;
  }
  return null;
}

const actors = new WeakMap<ChangeEvent, ReturnType<typeof describeActor>>();
/** Who did it, in words ("Manufacturing sim", "Felipe Arce · via Claude"). */
export function whoOf(e: ChangeEvent) {
  let a = actors.get(e);
  if (!a) actors.set(e, (a = describeActor(e.actor)));
  return a;
}

/**
 * The scenario: the server's, else a simulator's own name (older servers leave it out for sims that
 * stamp `attrs`): "heartbeat-dodo-sim-3" → "dodo-sim", "is-manufacturing-sim" → itself.
 */
export function scenarioOf(e: ChangeEvent): string | null {
  if (e.scenario) return e.scenario;
  if (describeActor({ kind: e.actor.kind, name: e.actor.name }).kind !== "sim") return null;
  const name = e.actor.name.replace(/^heartbeat-/, "");
  return name.replace(/(sim)-\d+$/, "$1") || null;
}

/** Load-test rows (CW-TEST-…): made-up data, labelled as test data. */
export const isTestData = (e: ChangeEvent) => /^CW-TEST-/i.test(e.label ?? "") || /changewatch-test/i.test(e.scenario ?? "");

// ---------- filters ----------

/** Who: everyone, people, agents & sims (anything not a person), or sims only (agent tools). */
export type Who = "all" | "humans" | "agents" | "sims";

export interface ViewFilters {
  ops: ReadonlySet<ChangeOp>;
  types: ReadonlySet<string>;
  actors: ReadonlySet<ActorKind>;
  who: Who;
  scenario: string | null;
  q: string;
  /** Hide simulated changes (sims, scenarios, test data). */
  hideSims: boolean;
  /** Only changes to this space's record types (the strip). */
  area?: Area | null;
}

export const NO_FILTERS: ViewFilters = { ops: new Set(), types: new Set(), actors: new Set(), who: "all", scenario: null, q: "", hideSims: false, area: null };

export const isFiltered = (f: ViewFilters) =>
  f.ops.size > 0 || f.types.size > 0 || f.actors.size > 0 || f.who !== "all" || f.scenario !== null || f.q.trim() !== "" || f.hideSims || !!f.area;

/** A sim's work: a sim actor (by kind or by name, "heartbeat-dodo-sim-3"), anything a scenario wrote, or test data. */
export const isSim = (e: ChangeEvent) => e.actor.kind === "sim" || !!e.scenario || whoOf(e).kind === "sim" || isTestData(e);
/**
 * A person's change: made by them, or by an app or AI agent acting for them ("Felipe Arce · via AI
 * agent", HUMAN-UI §121). A simulation acting for someone is still a simulation.
 */
export const isHuman = (e: ChangeEvent) =>
  e.actor.kind === "person" || ((e.actor.kind === "llm" || e.actor.kind === "agent") && !!e.actor.on_behalf_of && !isSim(e));

const text = (v: unknown) => (v == null ? "" : typeof v === "string" ? v : JSON.stringify(v));

function haystack(e: ChangeEvent): string {
  const scn = scenarioOf(e);
  const parts = [sentenceOf(e).text, whoOf(e).text, e.label, e.summary, e.action, e.entity_type, e.actor.name, e.actor.on_behalf_of, scn, scn && scenarioName(scn), e.entity_id, e.link?.id];
  for (const c of e.changes) parts.push(c.field, text(c.from), text(c.to));
  for (const v of Object.values(e.facts ?? {})) parts.push(text(v));
  return parts.filter(Boolean).join(" \u0001 ").toLowerCase();
}

const hay = new WeakMap<ChangeEvent, string>();
const hayOf = (e: ChangeEvent) => {
  let h = hay.get(e);
  if (h === undefined) hay.set(e, (h = haystack(e)));
  return h;
};

/** Each word of the query appears somewhere in the event (sentence, label, who, the diff, the facts, …). */
export function matchesQuery(e: ChangeEvent, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const h = hayOf(e);
  return words.every((w) => h.includes(w));
}

function matchesWho(e: ChangeEvent, who: Who): boolean {
  if (who === "humans") return isHuman(e);
  if (who === "agents") return !isHuman(e);
  if (who === "sims") return isSim(e);
  return true;
}

export function matches(e: ChangeEvent, f: ViewFilters): boolean {
  if (f.ops.size && !f.ops.has(e.op)) return false;
  if (f.types.size && !f.types.has(e.entity_type)) return false;
  if (f.area && areaOf(e) !== f.area) return false;
  if (f.actors.size && !f.actors.has(e.actor.kind)) return false;
  if (!matchesWho(e, f.who)) return false;
  if (f.hideSims && isSim(e)) return false;
  if (f.scenario !== null && scenarioOf(e) !== f.scenario) return false;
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
  /** Not people: agents, sims, AI agents and Omega Star itself. */
  agents: number;
  sims: number;
  total: number;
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
    const scn = scenarioOf(e);
    if (scn) scenarios.set(scn, (scenarios.get(scn) ?? 0) + 1);
    if (isHuman(e)) humans++;
    if (isSim(e)) sims++;
  }
  const byCount = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { ops, actors, types: byCount(types), scenarios: byCount(scenarios), humans, agents: events.length - humans, sims, total: events.length };
}

// ---------- burst groups ----------

/** One actor on one record within this long of the previous change is one row. */
export const BURST_MS = 60_000;

/** Routine check-ins: one row per machine (and reported state) that updates in place. */
const ROUTINE = new Set(["machine.heartbeat", "vehicle_position.recorded"]);
export const isRoutine = (e: ChangeEvent) => ROUTINE.has(e.action);

export interface Group {
  /** Stable while the group grows: its oldest event's seq. */
  key: string;
  /** Newest first; [0] is the head the row shows. */
  events: ChangeEvent[];
  /** Check-ins folded into one row. */
  routine?: boolean;
}

const parsed = new WeakMap<ChangeEvent, number>();
export const ms = (e: ChangeEvent) => {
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
 * Bursts: the same actor changing the same record with ≤ 60 s between neighbouring changes is one
 * group, even when other changes land in between. A machine's check-ins with the same report fold
 * into one row however far apart; a new report (online → offline) starts a new one. Newest first.
 */
export function groupEvents(events: readonly ChangeEvent[], windowMs = BURST_MS): Group[] {
  const groups: Group[] = [];
  const open = new Map<string, { g: Group; oldest: number }>();
  for (const e of events) {
    const routine = isRoutine(e);
    const k = routine ? `routine|${recordKey(e)}|${e.summary}` : actorKey(e) + "|" + recordKey(e);
    const t = ms(e);
    const o = open.get(k);
    if (o && (routine || (o.oldest - t <= windowMs && o.oldest - t >= -windowMs))) {
      o.g.events.push(e);
      o.oldest = Math.min(o.oldest, t);
      continue;
    }
    if (routine) for (const [kk, v] of open) if (kk.startsWith(`routine|${recordKey(e)}|`) && v.g.routine) open.delete(kk);
    const g: Group = { key: "", events: [e], ...(routine ? { routine: true } : {}) };
    groups.push(g);
    open.set(k, { g, oldest: t });
    if (open.size > 512) for (const [kk, v] of open) if (!v.g.routine && v.oldest - t > windowMs) open.delete(kk);
  }
  for (const g of groups) g.key = "g" + g.events[g.events.length - 1].seq;
  return groups;
}

// ---------- runs: a machine repeating itself ----------

/** A run: one non-person actor doing the same action again and again (a sim moving 36 kits), folded into one row. */
export interface Run {
  /** Stable while the run grows: its oldest change's seq. */
  key: string;
  /** Newest first. */
  groups: Group[];
  /** Every change in the run. */
  size: number;
}

export type Item = Group | Run;
export const isRun = (i: Item): i is Run => "groups" in i;
/** The change an item's row shows. */
export const headOf = (i: Item): ChangeEvent => (isRun(i) ? i.groups[0].events[0] : i.events[0]);

/** At least this many groups make a run; a gap longer than RUN_GAP_MS (or a new day) starts another. */
export const RUN_MIN = 3;
export const RUN_GAP_MS = 15 * 60_000;

/** Where a group's chain continues from: its oldest change, or for check-ins (which span hours) its newest. */
const edgeMs = (g: Group) => ms(g.routine ? g.events[0] : g.events[g.events.length - 1]);

/**
 * Folds repeats into runs of 3+ groups, placed where the newest was. A machine's (agent's, sim's) repeats of
 * one action fold when within 15 min of each other, even with other rows between, or with nothing between
 * them; check-ins of many machines by one actor fold together. A person's changes fold only when the very
 * same sentence repeats with nothing between (an hourly "Opened an Intelligence summary"); their other
 * changes stay on their own lines. Runs stay inside a day. Newest first.
 */
export function foldRuns(groups: readonly Group[], o: { gapMs?: number; min?: number } = {}): Item[] {
  const gap = o.gapMs ?? RUN_GAP_MS;
  const min = o.min ?? RUN_MIN;
  const open = new Map<string, { gs: Group[]; edge: number }>();
  const of = new Map<Group, Group[]>();
  let prev: Group[] | null = null;
  for (const g of groups) {
    const head = g.events[0];
    const t = ms(head);
    const human = isHuman(head);
    const what = g.routine ? "routine" : human ? `said:${sentenceOf(head).text}` : head.action;
    const k = `${actorKey(head)}|${what}|${dayNo(t)}`;
    const c = open.get(k);
    if (c && (prev === c.gs || (!human && c.edge - t <= gap))) {
      c.gs.push(g);
      c.edge = Math.min(c.edge, edgeMs(g));
    } else open.set(k, { gs: [g], edge: edgeMs(g) });
    prev = open.get(k)!.gs;
    of.set(g, prev);
  }
  const out: Item[] = [];
  const placed = new Set<Group[]>();
  for (const g of groups) {
    const gs = of.get(g);
    if (!gs || gs.length < min) {
      out.push(g);
      continue;
    }
    if (placed.has(gs)) continue;
    placed.add(gs);
    let low = Infinity;
    let size = 0;
    for (const x of gs) {
      size += x.events.length;
      for (const e of x.events) low = Math.min(low, e.seq);
    }
    out.push({ key: `r${low}`, groups: gs, size });
  }
  return out;
}

// ---------- flat rows for the virtual list ----------

export type FlatRow =
  | { kind: "day"; key: string; label: string; count: number; open: boolean }
  | { kind: "run"; key: string; run: Run; ev: ChangeEvent; expanded: boolean }
  | { kind: "event"; key: string; group: Group; ev: ChangeEvent; expanded: boolean; depth: number; parent: string | null }
  | { kind: "child"; key: string; group: Group; ev: ChangeEvent; index: number; last: boolean; depth: number; parent: string }
  | { kind: "gap"; key: string; missing: number | null; seq: number }
  | { kind: "more"; key: string };

export type RowHeights = Record<FlatRow["kind"], number>;

/** Every row is one line. */
export const ROW_H: RowHeights = { day: 40, run: 36, event: 36, child: 32, gap: 34, more: 52 };

export interface Flat {
  rows: FlatRow[];
  /** offsets[i] = top of rows[i]; offsets[rows.length] = total height. */
  offsets: number[];
}

export interface FlatOpts {
  gaps?: ReadonlyMap<number, number>;
  /** Day sections, worded against this clock ("Today", "Yesterday", "Oct 14"). Without it, no day rows. */
  now?: number;
  /** Days the person opened (true) or closed (false); the rest follow `allDays`. */
  days?: ReadonlyMap<string, boolean>;
  /** Every day opens by default (a filtered view), not only the newest. */
  allDays?: boolean;
  /** A last row: load older / the start of what's held. */
  more?: boolean;
  heights?: RowHeights;
}

const dayNo = (t: number) => Math.floor((t - new Date(t).getTimezoneOffset() * 60_000) / 86_400_000);
export const dayKey = (t: number) => `d${dayNo(t)}`;

/** "Today", "Yesterday", else "Oct 14" (with the year when it isn't this one). */
export function dayLabel(t: number, now: number): string {
  const days = dayNo(now) - dayNo(t);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const d = new Date(t);
  const year = d.getFullYear() !== new Date(now).getFullYear();
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
}

const sizeOf = (i: Item) => (isRun(i) ? i.size : i.events.length);

function groupRows(rows: FlatRow[], g: Group, expanded: ReadonlySet<string>, depth: number, parent: string | null) {
  const open = g.events.length > 1 && expanded.has(g.key);
  rows.push({ kind: "event", key: g.key, group: g, ev: g.events[0], expanded: open, depth, parent });
  if (!open) return;
  for (let i = 1; i < g.events.length; i++)
    rows.push({ kind: "child", key: `${g.key}:${g.events[i].seq}`, group: g, ev: g.events[i], index: i, last: i === g.events.length - 1, depth: depth + 1, parent: g.key });
}

function itemRows(rows: FlatRow[], it: Item, expanded: ReadonlySet<string>) {
  if (!isRun(it)) return groupRows(rows, it, expanded, 0, null);
  const open = expanded.has(it.key);
  rows.push({ kind: "run", key: it.key, run: it, ev: headOf(it), expanded: open });
  if (open) for (const g of it.groups) groupRows(rows, g, expanded, 1, it.key);
}

function gapRow(it: Item, gaps: ReadonlyMap<number, number>): FlatRow | null {
  const events = isRun(it) ? it.groups.flatMap((g) => g.events) : it.events;
  const at = events.find((e) => gaps.has(e.seq));
  return at ? { kind: "gap", key: `gap${at.seq}`, missing: gaps.get(at.seq) ?? null, seq: at.seq } : null;
}

/** Items in day sections (an item joins the day of its newest change; days only move back in time). */
function byDay(items: readonly Item[]): { day: number; t: number; items: Item[]; count: number }[] {
  const out: { day: number; t: number; items: Item[]; count: number }[] = [];
  for (const it of items) {
    const t = ms(headOf(it));
    const d = dayNo(t);
    const cur = out[out.length - 1];
    if (cur && d >= cur.day) {
      cur.items.push(it);
      cur.count += sizeOf(it);
    } else out.push({ day: d, t, items: [it], count: sizeOf(it) });
  }
  return out;
}

/** Items to rows: day headers (the newest day open), each item's row, its parts when expanded, gap rows, and the load-older row. */
export function flatten(items: readonly Item[], expanded: ReadonlySet<string>, o: FlatOpts | ReadonlyMap<number, number> = {}): Flat {
  const opts: FlatOpts = o instanceof Map ? { gaps: o } : (o as FlatOpts);
  const gaps = opts.gaps ?? new Map<number, number>();
  const h = opts.heights ?? ROW_H;
  const rows: FlatRow[] = [];
  let first = true;
  const emit = (list: readonly Item[]) => {
    for (const it of list) {
      const gap = gaps.size && !first ? gapRow(it, gaps) : null;
      if (gap) rows.push(gap);
      first = false;
      itemRows(rows, it, expanded);
    }
  };
  if (opts.now === undefined) emit(items);
  else
    byDay(items).forEach((sec, i) => {
      const key = `d${sec.day}`;
      const open = opts.days?.get(key) ?? (i === 0 || !!opts.allDays);
      rows.push({ kind: "day", key, label: dayLabel(sec.t, opts.now!), count: sec.count, open });
      if (open) emit(sec.items);
      else first = false;
    });
  if (opts.more) rows.push({ kind: "more", key: "more" });
  const offsets = new Array<number>(rows.length + 1);
  offsets[0] = 0;
  for (let i = 0; i < rows.length; i++) offsets[i + 1] = offsets[i] + h[rows[i].kind];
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

// ---------- is anything happening? (the live badge's tip) ----------

export interface Pulse {
  /** When the newest change happened (ms), or null. */
  last: number | null;
  /** Changes in the last 5 minutes. */
  recent: number;
  /** Who wrote at least half of them, in words. */
  mostly: string | null;
  /** Changes by people in the last hour. */
  people: number;
}

export const PULSE_MS = 5 * 60_000;

export function pulseOf(events: readonly ChangeEvent[], now: number): Pulse {
  let last: number | null = null;
  let recent = 0;
  let people = 0;
  const by = new Map<string, number>();
  for (const e of events) {
    const t = Math.min(now, ms(e));
    if (last === null || t > last) last = t;
    if (now - t <= 3_600_000 && isHuman(e)) people++;
    if (now - t > PULSE_MS) continue;
    recent++;
    const w = whoOf(e).primary;
    by.set(w, (by.get(w) ?? 0) + 1);
  }
  let mostly: string | null = null;
  for (const [w, n] of by) if (n * 2 >= recent && recent > 1) mostly = w;
  return { last, recent, mostly, people };
}

/** "Last change 12 s ago · 34 in the last 5 min, mostly Manufacturing sim" (or "Nothing has changed yet"). */
export function pulseText(p: Pulse, now: number): string {
  if (p.last === null) return "Nothing has changed since this tab opened";
  const ago = agoWords(now - p.last);
  const head = `Last change ${ago}`;
  if (!p.recent) return `${head} · quiet for the last 5 min`;
  return `${head} · ${p.recent.toLocaleString("en-US")} in the last 5 min${p.mostly ? `, mostly ${p.mostly}` : ""}`;
}

// ---------- time ----------

/** "just now", "12 s ago", "4 min ago", "3 h ago", "2 days ago". */
export function agoWords(d: number): string {
  const s = Math.max(0, Math.round(d / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86400);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A row's time: "4 min ago" within the hour, else the clock ("14:32"); the day is its section's header. */
export function rowTime(t: number, now: number): string {
  if (now - t < 3_600_000) return agoWords(now - t);
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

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

/** How long before its group's head a child happened: "at the same moment", "0.4 s earlier", "12 s earlier". */
export function offsetLabel(head: ChangeEvent, e: ChangeEvent): string {
  const d = (ms(head) - ms(e)) / 1000;
  if (d < 0.05) return "at the same moment";
  if (d < 60) return `${d < 10 ? d.toFixed(1).replace(/\.0$/, "") : Math.round(d)} s earlier`;
  return `${Math.round(d / 60)} min earlier`;
}

// ---------- same-number units (R1 #22, R5 F9) ----------

/** The unit a change is about, as {short "P3 #0001", series "Middle East"}, read from its code; null when none. */
export function unitOfEvent(e: ChangeEvent): { short: string; series: string } | null {
  const code = (e.label ?? "").trim().split(/\s+/)[0];
  const info = code ? explainCode(code) : null;
  if (!info?.unit) return null;
  const serial = info.kind === "serial" ? code : info.run ? `${info.run}-P3-SIM-${info.unit}` : "";
  const series = unitSeries(serial);
  return series ? { short: `P3 #${info.unit}`, series } : null;
}

/** The unit names that mean more than one unit in this feed ("P3 #0001" from four runs). */
export function sharedUnitNames(events: readonly ChangeEvent[]): ReadonlySet<string> {
  const seen = new Map<string, Set<string>>();
  for (const e of events) {
    const u = unitOfEvent(e);
    if (!u) continue;
    let s = seen.get(u.short);
    if (!s) seen.set(u.short, (s = new Set()));
    s.add(u.series);
  }
  return new Set([...seen].filter(([, s]) => s.size > 1).map(([k]) => k));
}

/** The row's sentence, with the run after a unit name that another unit in the feed shares ("P3 #0001 · Live demo 2"). */
export function distinctText(e: ChangeEvent, shared: ReadonlySet<string>): string {
  const text = sentenceOf(e).text;
  if (!shared.size) return text;
  const u = unitOfEvent(e);
  if (!u || !shared.has(u.short)) return text;
  const at = text.indexOf(u.short);
  if (at < 0 || text.startsWith(" ·", at + u.short.length)) return text;
  return `${text.slice(0, at + u.short.length)} · ${u.series}${text.slice(at + u.short.length)}`;
}

// ---------- finding a row ----------

/** Where a row key (a group "g12" or one of its changes "g12:9") sits: its run (if folded) and its day. */
export function locate(items: readonly Item[], key: string): { run: string | null; group: string; day: string } | null {
  const g = key.split(":")[0];
  for (const it of items) {
    if (isRun(it)) {
      if (it.key === key) return { run: null, group: key, day: dayKey(ms(headOf(it))) };
      if (it.groups.some((x) => x.key === g)) return { run: it.key, group: g, day: dayKey(ms(headOf(it))) };
    } else if (it.key === g) return { run: null, group: g, day: dayKey(ms(headOf(it))) };
  }
  return null;
}
