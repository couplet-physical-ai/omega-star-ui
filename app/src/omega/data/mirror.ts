// The in-memory mirror of the shared Omegastar data: type → id → row, one version counter
// per type. os_mirror fills it (start, os_reset); each os_delta touches only its rows and
// wakes only the subscribers of the types it changed. The React hooks are in ./hooks.ts.

import { announceLocal, SERVER_PREFIX } from "../storeEvents";
import { data } from "./client";
import { applyDelta, countsOf, fromEntities, Table, tableOf, type Tables } from "./tables";
import { SIGNED_OUT, type Id, type MirrorRows, type MirrorType, type OsDelta, type OsMirror, type OsStatus, type Row } from "./types";

type Fn = () => void;
const EMPTY = new Table();

/** What the gate needs besides the status: has the status / the first mirror arrived. */
export interface MirrorMeta {
  statusKnown: boolean;
  loaded: boolean;
}

export type LocalHandle = { undo: Fn; done: Fn };
type Pending = { type: string; id: Id; prev: Row | undefined; mine: Row | undefined };

const pendingOf = (c: LocalChange): Pending =>
  "row" in c ? { type: c.type, id: c.row.id, prev: undefined, mine: c.row } : { type: c.type, id: c.remove, prev: undefined, mine: undefined };

/** A local change made ahead of the server (optimistic writes). */
export type LocalChange<K extends MirrorType = MirrorType> = { type: K; row: MirrorRows[K] } | { type: K; remove: Id };

export class MirrorStore {
  seq = 0;
  status: OsStatus = SIGNED_OUT;
  meta: MirrorMeta = { statusKnown: false, loaded: false };
  private tables: Tables = new Map();
  private versions = new Map<string, number>();
  private subs = new Map<string, Set<Fn>>();
  private statusSubs = new Set<Fn>();
  private buffered: OsDelta[] | null = null;
  private loading: Promise<void> | null = null;
  private started = false;
  private gen = 0;
  private pending = new Set<Pending[]>();
  private pendingSubs = new Set<Fn>();
  private pendingCache = new Map<string, ReadonlySet<Id>>();
  private offs: Fn[] = [];

  constructor(private readonly client = data) {}

  /** Subscribe to the backend and load the mirror once; safe to call from every hook. */
  start() {
    if (this.started) return;
    this.started = true;
    this.offs.push(
      this.client.onStatus((s) => this.setStatus(s)),
      this.client.onDelta((d) => this.delta(d)),
      this.client.onReset(() => void this.reload()),
    );
    this.client.status().then((s) => this.setStatus(s), (e) => this.setStatus({ ...this.status, error: String(e?.message ?? e) }));
    void this.reload();
  }

  stop() {
    this.offs.splice(0).forEach((f) => f());
    this.started = false;
  }

  /** Forget everything and stop (tests, or swapping the backend). */
  dispose() {
    this.stop();
    this.gen++;
    this.tables = new Map();
    this.buffered = null;
    this.loading = null;
    this.pending.clear();
    this.pendingCache.clear();
    this.seq = 0;
    this.status = SIGNED_OUT;
    this.meta = { statusKnown: false, loaded: false };
  }

  /** Resolves once the first mirror has landed (page tools await it). */
  ready(): Promise<void> {
    this.start();
    return this.loading ?? Promise.resolve();
  }

  /** Re-read the whole mirror (start, os_reset); deltas meanwhile are kept and replayed. */
  reload(): Promise<void> {
    const gen = ++this.gen;
    this.buffered ??= [];
    const p = this.client.mirror().then(
      (m) => void (gen === this.gen && this.replace(m)),
      (e) => {
        if (gen !== this.gen) return;
        console.error("[omega.data] mirror", e);
        this.drain(new Set());
      },
    );
    this.loading = p;
    void p.finally(() => {
      if (this.loading === p) this.loading = null;
    });
    return p;
  }

  version = (type: string) => this.versions.get(type) ?? 0;
  table = (type: string): Table => this.tables.get(type) ?? EMPTY;
  row = (type: string, id: Id | null | undefined): Row | null => (id ? (this.table(type).get(id) ?? null) : null);

  /** The rows of a type: the same (read-only) array until the type changes. */
  rows = (type: string): readonly Row[] => this.table(type).rows();

  subscribe(type: string, fn: Fn): Fn {
    let s = this.subs.get(type);
    if (!s) this.subs.set(type, (s = new Set()));
    s.add(fn);
    return () => void s.delete(fn);
  }

  subscribeStatus = (fn: Fn): Fn => {
    this.statusSubs.add(fn);
    return () => void this.statusSubs.delete(fn);
  };

  counts = () => countsOf(this.tables);

  /** Replace everything (os_mirror), then replay deltas that arrived while it loaded. */
  replace(m: OsMirror) {
    const before = new Set(this.tables.keys());
    this.tables = fromEntities(m.entities ?? {});
    this.seq = m.seq ?? 0;
    for (const t of this.tables.keys()) before.add(t);
    for (const list of this.pending) this.overlay(list, before);
    this.drain(before);
    indexWhenIdle(this.tables);
  }

  /** Replay the deltas queued during a load (those past the mirror's seq) and announce. */
  private drain(changed: Set<string>) {
    const queued = this.buffered ?? [];
    this.buffered = null;
    for (const d of queued) if (!this.seq || d.seq > this.seq) this.applyDelta(d, changed);
    this.setMeta({ loaded: true });
    this.changed(changed);
  }

  /** An os_delta: applied now, or queued while a mirror is loading. */
  delta(d: OsDelta) {
    if (this.buffered) return void this.buffered.push(d);
    if (this.seq && d.seq && d.seq <= this.seq) return;
    const changed = new Set<string>();
    this.applyDelta(d, changed);
    this.changed(changed);
  }

  /**
   * Apply local changes now (optimistic writes). They survive a mirror reload until `done`;
   * `undo` puts back rows nobody has replaced since.
   */
  local(changes: LocalChange[]): LocalHandle {
    const list = changes.map(pendingOf);
    const touched = new Set<string>();
    this.overlay(list, touched);
    this.pending.add(list);
    this.changed(touched);
    this.pendingChanged();
    const settle = () => (this.pending.delete(list), this.pendingChanged());
    return { undo: () => (settle(), this.undo(list)), done: settle };
  }

  /** Ids of a type with a local change still on its way to the server (the same Set until that changes). */
  pendingIds = (type: string): ReadonlySet<Id> => {
    let ids = this.pendingCache.get(type);
    if (ids) return ids;
    const set = new Set<Id>();
    for (const list of this.pending) for (const u of list) if (u.type === type) set.add(u.id);
    this.pendingCache.set(type, (ids = set));
    return ids;
  };

  subscribePending = (fn: Fn): Fn => {
    this.pendingSubs.add(fn);
    return () => void this.pendingSubs.delete(fn);
  };

  private pendingChanged() {
    this.pendingCache.clear();
    this.pendingSubs.forEach((f) => f());
  }

  private overlay(list: Pending[], touched: Set<string>) {
    for (const u of list) {
      const t = tableOf(this.tables, u.type);
      u.prev = t.get(u.id);
      if (u.mine) t.set(u.id, u.mine);
      else t.delete(u.id);
      touched.add(u.type);
    }
  }

  private undo(list: Pending[]) {
    const touched = new Set<string>();
    for (const u of [...list].reverse()) {
      const t = tableOf(this.tables, u.type);
      if (t.get(u.id) !== u.mine) continue; // the server (or another write) got there first
      if (u.prev) t.set(u.id, u.prev);
      else t.delete(u.id);
      touched.add(u.type);
    }
    this.changed(touched);
  }

  private applyDelta(d: OsDelta, into: Set<string>) {
    for (const t of applyDelta(this.tables, d)) into.add(t);
    if (d.seq > this.seq) this.seq = d.seq;
  }

  private changed(types: Set<string>) {
    for (const t of types) this.versions.set(t, this.version(t) + 1);
    for (const t of types) this.subs.get(t)?.forEach((f) => f());
    for (const t of types) announceLocal(SERVER_PREFIX + t);
  }

  private setStatus(s: OsStatus) {
    this.status = s;
    this.setMeta({ statusKnown: true });
  }

  private setMeta(patch: Partial<MirrorMeta>) {
    this.meta = { ...this.meta, ...patch };
    this.statusSubs.forEach((f) => f());
  }
}

type Deadline = { timeRemaining(): number };
type Idle = (fn: (d: Deadline) => void, o?: { timeout: number }) => number;
const INDEX_SLICE = 2000;

/** Build the id indexes in idle time, in slices, so deltas stay O(changed) and no frame drops. */
function indexWhenIdle(tables: Tables) {
  const fallback: Idle = (fn) => setTimeout(() => fn({ timeRemaining: () => 8 }), 16) as unknown as number;
  const idle: Idle = (globalThis as { requestIdleCallback?: Idle }).requestIdleCallback ?? fallback;
  const queue = [...tables.values()];
  const step = (d: Deadline) => {
    do if (queue[0]?.indexSome(INDEX_SLICE)) queue.shift();
    while (queue.length && d.timeRemaining() > 2);
    if (queue.length) idle(step, { timeout: 2000 });
  };
  if (queue.length) idle(step, { timeout: 2000 });
}

/** The window's mirror. */
export const mirror = new MirrorStore();
