// The in-memory mirror of the shared Omegastar data: type → id → row, one version counter
// per type. os_mirror fills it (start, os_reset); each os_delta touches only its rows and
// wakes only the subscribers of the types it changed. The React hooks are in ./hooks.ts.

import { announceLocal, SERVER_PREFIX } from "../storeEvents";
import { data } from "./client";
import { applyDelta, countsOf, fromEntities, type Table, type Tables } from "./tables";
import { SIGNED_OUT, type Id, type MirrorRows, type MirrorType, type OsDelta, type OsMirror, type OsStatus, type Row } from "./types";

type Fn = () => void;
const EMPTY: Table = new Map();
const NO_ROWS: readonly Row[] = Object.freeze([]);

/** What the gate needs besides the status: has the status / the first mirror arrived. */
export interface MirrorMeta {
  statusKnown: boolean;
  loaded: boolean;
}

/** A local change made ahead of the server (optimistic writes). */
export type LocalChange<K extends MirrorType = MirrorType> = { type: K; row: MirrorRows[K] } | { type: K; remove: Id };

export class MirrorStore {
  seq = 0;
  status: OsStatus = SIGNED_OUT;
  meta: MirrorMeta = { statusKnown: false, loaded: false };
  private tables: Tables = new Map();
  private versions = new Map<string, number>();
  private subs = new Map<string, Set<Fn>>();
  private arrays = new Map<string, { v: number; rows: readonly Row[] }>();
  private statusSubs = new Set<Fn>();
  private buffered: OsDelta[] | null = null;
  private loading: Promise<void> | null = null;
  private started = false;
  private gen = 0;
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

  /** The rows of a type: the same array until the type changes. */
  rows(type: string): readonly Row[] {
    const v = this.version(type);
    const hit = this.arrays.get(type);
    if (hit && hit.v === v) return hit.rows;
    const t = this.tables.get(type);
    const rows = t?.size ? [...t.values()] : NO_ROWS;
    this.arrays.set(type, { v, rows });
    return rows;
  }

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
    this.drain(before);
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

  /** Apply local changes now; the returned undo puts back rows nobody has replaced since. */
  local(changes: LocalChange[]): Fn {
    const undo: { type: string; id: Id; prev: Row | undefined; mine: Row | undefined }[] = [];
    const touched = new Set<string>();
    for (const c of changes) {
      const t = this.tableFor(c.type);
      const id = "row" in c ? c.row.id : c.remove;
      const prev = t.get(id);
      if ("row" in c) t.set(id, c.row);
      else t.delete(id);
      undo.push({ type: c.type, id, prev, mine: "row" in c ? c.row : undefined });
      touched.add(c.type);
    }
    this.changed(touched);
    return () => this.undo(undo);
  }

  private undo(list: { type: string; id: Id; prev: Row | undefined; mine: Row | undefined }[]) {
    const touched = new Set<string>();
    for (const u of list.reverse()) {
      const t = this.tableFor(u.type);
      if (t.get(u.id) !== u.mine) continue; // the server (or another write) got there first
      if (u.prev) t.set(u.id, u.prev);
      else t.delete(u.id);
      touched.add(u.type);
    }
    this.changed(touched);
  }

  private tableFor(type: string): Table {
    let t = this.tables.get(type);
    if (!t) this.tables.set(type, (t = new Map()));
    return t;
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

/** The window's mirror. */
export const mirror = new MirrorStore();
