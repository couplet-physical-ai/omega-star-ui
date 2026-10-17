// The Record page's facts: the row's own columns (ids as chips), the type's overrides laid over them,
// then the type module's keyFields (the fold, in order) and hiddenFields. Sim keys never become facts.

import { mirror, type Row } from "../../../omega/data";
import { SIM_KEYS, factsFrom, type Fact } from "../../../ui/human";
import { typeFacts } from "../fields";
import type { EntityType } from "../kinds";
import { EntityChip } from "../parts";
import type { TypeModule } from "../sections/types";

/** Columns that point at another record, and the record type they open. */
const REL: Record<string, EntityType> = {
  part_id: "part", cable_part_id: "part", child_part_id: "part", part_revision_id: "part_revision", parent_revision_id: "part_revision",
  serial_id: "serial", lot_id: "lot", site_id: "site", location_id: "location", from_location_id: "location", to_location_id: "location",
  fault_id: "fault", ncr_id: "ncr", person_id: "person", work_order_id: "work_order", commissioning_id: "commissioning",
};
/** Self-references: a location's parent is a location. */
const PARENT: Partial<Record<EntityType, EntityType>> = { location: "location" };
/** Never facts on the Record page: shown elsewhere (header, description) or meaningless to a person. */
const ALWAYS_HIDDEN = ["status", "description", "attrs", "meta", "payload", "hash", "sha256", "last_move_id"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function chips(type: EntityType, row: Row) {
  const r = row as unknown as Record<string, unknown>;
  const render: Record<string, Fact["value"]> = {};
  for (const [k, v] of Object.entries(r)) {
    const to = k === "parent_id" ? PARENT[type] : REL[k];
    if (to && typeof v === "string" && v) render[k] = <EntityChip type={to} id={v} />;
    else if (to || (k.endsWith("_id") && typeof v === "string" && UUID.test(v))) render[k] = null;
  }
  return render;
}

/** Later facts win by key (value, label, tier); new keys keep their order. */
function merge(base: Fact[], over: readonly Fact[]): Fact[] {
  const out = [...base];
  for (const f of over) {
    const i = f.key ? out.findIndex((b) => b.key === f.key) : -1;
    if (i >= 0) out[i] = { ...out[i], ...f, tier: f.tier ?? out[i].tier };
    else out.push(f);
  }
  return out;
}

/** keyFields: the fold, in that order (anything else the glossary calls core moves to More details). */
function applyKeys(facts: Fact[], keys: readonly string[] | undefined): Fact[] {
  if (!keys?.length) return facts;
  const rank = (f: Fact) => (f.key ? keys.indexOf(f.key) : -1);
  const top = facts.filter((f) => rank(f) >= 0).sort((a, b) => rank(a) - rank(b)).map((f) => ({ ...f, tier: "core" as const }));
  const rest = facts.filter((f) => rank(f) < 0).map((f) => (f.tier === "core" ? { ...f, tier: "secondary" as const } : f));
  return [...top, ...rest];
}

/** All facts for a record, ready for `<Facts entity={type}>`. */
export function recordFacts(type: EntityType, row: Row, mod: Pick<TypeModule, "keyFields" | "hiddenFields" | "facts"> = {}): Fact[] {
  const hidden = new Set([...ALWAYS_HIDDEN, ...(mod.hiddenFields ?? [])]);
  const keep = (mod.keyFields ?? []).filter((k) => ALWAYS_HIDDEN.includes(k));
  for (const k of keep) hidden.delete(k);
  const base = factsFrom(row as unknown as Record<string, unknown>, { render: chips(type, row) });
  const all = merge(merge(base, typeFacts(type, row)), mod.facts?.(row) ?? []);
  const shown = all.filter((f) => !f.key || (!hidden.has(f.key) && !SIM_KEYS.has(f.key)));
  return applyKeys(shown, mod.keyFields);
}

/** A mirror row's name for a fact value ("Dock 2"), or null. */
export const nameOf = (t: "locations" | "parts" | "sites", id: string | null | undefined) =>
  (mirror.row(t, id ?? null) as { name?: string; code?: string } | null)?.name ?? null;
