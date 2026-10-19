// Turning a flat list of records into GroupedList groups (by stage, build, site, shipment…) and
// counting a group's status mix. Pure; pages keep their own data shapes.

import type { ReactNode } from "react";
import type { Mix, Tone } from "./Badge";
import type { GroupDef, ListRow } from "./GroupedList";

export interface GroupSpec<T> {
  /** Which group an item belongs to (its stage, build, site…). */
  by(item: T): string;
  /** The group's header label (default: the key). */
  label?(key: string, items: readonly T[]): ReactNode;
  /** Group order: listed keys first in this order, then the rest by `sort` (default: biggest first). */
  order?: readonly string[];
  sort?(a: { key: string; items: readonly T[] }, b: { key: string; items: readonly T[] }): number;
  row(item: T): ListRow;
  /** Opens the group by default and marks it. */
  attention?(key: string, items: readonly T[]): boolean;
  mix?(items: readonly T[]): Mix[];
  fact?(key: string, items: readonly T[]): ReactNode;
}

/** Group items for GroupedList: one GroupDef per distinct `by(item)`, in `order`, rows in input order. */
export function groupBy<T>(items: readonly T[], spec: GroupSpec<T>): GroupDef[] {
  const buckets = new Map<string, T[]>();
  for (const it of items) {
    const k = spec.by(it);
    const b = buckets.get(k);
    if (b) b.push(it);
    else buckets.set(k, [it]);
  }
  const rank = new Map((spec.order ?? []).map((k, i) => [k, i]));
  const entries = [...buckets.entries()].map(([key, list]) => ({ key, items: list as readonly T[] }));
  entries.sort((a, b) => {
    const ra = rank.get(a.key) ?? Infinity;
    const rb = rank.get(b.key) ?? Infinity;
    if (ra !== rb) return ra - rb;
    return spec.sort ? spec.sort(a, b) : b.items.length - a.items.length;
  });
  return entries.map(({ key, items: list }) => ({
    key,
    label: spec.label ? spec.label(key, list) : key,
    rows: list.map(spec.row),
    mix: spec.mix?.(list),
    fact: spec.fact?.(key, list),
    attention: spec.attention?.(key, list) ?? false,
  }));
}

/**
 * Count a status mix: `classify(item)` → `{ label, tone }` or null (not counted). Equal labels add up.
 *   mixOf(lots, (l) => (l.late ? { label: "late", tone: "warn" } : null)) → [{ label: "late", tone: "warn", count: 3 }]
 */
export function mixOf<T>(items: readonly T[], classify: (item: T) => { label: string; tone?: Tone } | null | undefined): Mix[] {
  const out = new Map<string, Mix>();
  for (const it of items) {
    const c = classify(it);
    if (!c) continue;
    const m = out.get(c.label);
    if (m) m.count += 1;
    else out.set(c.label, { label: c.label, tone: c.tone, count: 1 });
  }
  return [...out.values()];
}
