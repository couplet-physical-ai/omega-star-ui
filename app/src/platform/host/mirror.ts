// Read-only core mirror for plugins: the app's own MirrorStore hooks, by table name (`parts`) or entity
// kind (`part`). Kinds that aren't mirrored read as empty.
import { useRow as useMirrorRow, useTable as useMirrorTable, type MirrorType } from "../../omega/data";

const MIRRORED: Record<MirrorType, true> = {
  people: true, agents: true, parts: true, part_revisions: true, bom_lines: true, locations: true, stations: true, tools: true,
  qualifications: true, sites: true, functional_locations: true, stock_levels: true, lots: true, work_orders: true,
  commissionings: true, installed_assets: true, faults: true, ncrs: true, ems_links: true, documents: true, tuesday_links: true,
  vendors: true, purchase_orders: true, purchase_order_lines: true, space_goals: true, space_profiles: true, milestones: true, machines: true,
};

const isMirrored = (k: string): k is MirrorType => Object.hasOwn(MIRRORED, k);

/** The mirror table for `kind`: itself, its plural, or `people` for `person`. */
export function mirrorType(kind: string): MirrorType {
  if (isMirrored(kind)) return kind;
  const plural = kind === "person" ? "people" : `${kind}s`;
  return (isMirrored(plural) ? plural : kind) as MirrorType;
}

export function useHostTable<T>(kind: string): readonly T[] {
  return useMirrorTable(mirrorType(kind)) as unknown as readonly T[];
}

export function useHostRow<T>(kind: string, id: string | null): T | null {
  return useMirrorRow(mirrorType(kind), id) as unknown as T | null;
}
