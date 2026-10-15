// Normalized tables (type → id → row) and the two ways they change: a whole mirror replaces
// them, a delta touches only its own rows. Shared by the mirror store and the web backend.

import type { Id, OsDelta, OsMirror, Row } from "./types";

export type Table = Map<Id, Row>;
export type Tables = Map<string, Table>;

/** Index a mirror's rows by id: O(rows). */
export function fromEntities(entities: OsMirror["entities"]): Tables {
  const out: Tables = new Map();
  for (const type in entities) {
    const rows = entities[type] ?? [];
    const t: Table = new Map();
    for (let i = 0; i < rows.length; i++) t.set(rows[i].id, rows[i]);
    out.set(type, t);
  }
  return out;
}

/** Tables back to a mirror's `entities` (insertion order kept). */
export function toEntities(tables: Tables): OsMirror["entities"] {
  const out: OsMirror["entities"] = {};
  for (const [type, t] of tables) out[type] = [...t.values()];
  return out;
}

const tableOf = (tables: Tables, type: string) => {
  let t = tables.get(type);
  if (!t) tables.set(type, (t = new Map()));
  return t;
};

/** Apply a delta in place: O(changed rows). Returns the types it changed (touched included). */
export function applyDelta(tables: Tables, delta: OsDelta): Set<string> {
  const changed = new Set<string>();
  for (const type in delta.upserts ?? {}) {
    const rows = delta.upserts![type] ?? [];
    if (!rows.length) continue;
    const t = tableOf(tables, type);
    for (const r of rows) t.set(r.id, r);
    changed.add(type);
  }
  for (const type in delta.removed ?? {}) {
    const ids = delta.removed![type] ?? [];
    const t = tables.get(type);
    if (!ids.length || !t) continue;
    for (const id of ids) t.delete(id);
    changed.add(type);
  }
  for (const type in delta.touched ?? {}) if (delta.touched![type]?.length) changed.add(type);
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
