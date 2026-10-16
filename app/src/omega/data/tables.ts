// Normalized tables (type → id → row) and the two ways they change: a whole mirror replaces
// them, a delta touches only its own rows. Shared by the mirror store and the web backend.
//
// A table starts as the parsed array itself (no copy, no hashing: os_mirror stays one
// JSON.parse); the id index is built on first lookup or delta, or when the window is idle.

import type { Id, OsDelta, OsMirror, Row } from "./types";

export class Table {
  private list: Row[] | null;
  private map: Map<Id, Row> | null = null;

  constructor(rows: Row[] = []) {
    this.list = rows;
  }

  get size() {
    return this.map ? this.map.size : this.list!.length;
  }

  private built = 0;
  private partial: Map<Id, Row> | null = null;

  /** The id index, built once (O(rows)); finishes whatever indexSome started. */
  index(): Map<Id, Row> {
    if (!this.map) this.indexSome(Infinity);
    return this.map!;
  }

  /** Index up to `n` more rows; true once the index is complete (for idle-time building). */
  indexSome(n: number): boolean {
    if (this.map) return true;
    const l = this.list!;
    const m = (this.partial ??= new Map());
    const end = Math.min(l.length, this.built + n);
    for (let i = this.built; i < end; i++) m.set(l[i].id, l[i]);
    this.built = end;
    if (end < l.length) return false;
    this.map = m;
    this.partial = null;
    return true;
  }

  get(id: Id) {
    return this.index().get(id);
  }

  set(id: Id, row: Row) {
    this.index().set(id, row);
    this.list = null;
  }

  delete(id: Id) {
    if (this.index().delete(id)) this.list = null;
  }

  /** The rows in mirror order (new rows last); a fresh array after each change. */
  rows(): Row[] {
    return (this.list ??= [...this.map!.values()]);
  }

  values(): Iterable<Row> {
    return this.list ?? this.map!.values();
  }
}

export type Tables = Map<string, Table>;

/** Wrap a mirror's arrays as tables: O(types), the rows are not copied. */
export function fromEntities(entities: OsMirror["entities"]): Tables {
  const out: Tables = new Map();
  for (const type in entities) out.set(type, new Table(entities[type] ?? []));
  return out;
}

/** Tables back to a mirror's `entities`. */
export function toEntities(tables: Tables): OsMirror["entities"] {
  const out: OsMirror["entities"] = {};
  for (const [type, t] of tables) out[type] = t.rows();
  return out;
}

export const tableOf = (tables: Tables, type: string) => {
  let t = tables.get(type);
  if (!t) tables.set(type, (t = new Table()));
  return t;
};

function upsert(tables: Tables, type: string, rows: Row[] | undefined, changed: Set<string>) {
  if (!rows?.length) return;
  const t = tableOf(tables, type);
  for (const r of rows) t.set(r.id, r);
  changed.add(type);
}

function remove(tables: Tables, type: string, ids: Id[] | undefined, changed: Set<string>) {
  const t = tables.get(type);
  if (!ids?.length || !t) return;
  for (const id of ids) t.delete(id);
  changed.add(type);
}

/** Apply a delta in place: O(changed rows). Returns the types it changed (touched included). */
export function applyDelta(tables: Tables, delta: OsDelta): Set<string> {
  const changed = new Set<string>();
  const { upserts = {}, removed = {}, touched = {} } = delta;
  for (const type in upserts) upsert(tables, type, upserts[type], changed);
  for (const type in removed) remove(tables, type, removed[type], changed);
  for (const type in touched) if (touched[type]?.length) changed.add(type);
  return changed;
}

/** Whether a delta carries anything. */
export const isEmptyDelta = (d: OsDelta) =>
  [d.upserts, d.removed, d.touched].every((m) => !m || Object.values(m).every((v) => !v?.length));

export function countsOf(tables: Tables): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [type, t] of tables) out[type] = t.size;
  return out;
}
