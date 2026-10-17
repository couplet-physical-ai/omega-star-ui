// Is this record simulated? Its own row first (the kit's isSimulated), else what it belongs to: an install or a
// commissioning by its site and slot, a part revision by its part, a document by its record or the simulation
// agent that added it, a fault or NCR by its site. One answer for the header badge on every record type.

import { mirror, type Row } from "../../../omega/data";
import { isSimulated } from "../../../ui/human";
import type { EntityType } from "../kinds";

type AnyRow = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const row = (table: string, id: unknown) => (str(id) ? (mirror.row(table as never, str(id)) as AnyRow | null) : null);
const simAgent = (id: unknown) => {
  const a = row("agents", id);
  return !!a && (a.kind === "sim" || isSimulated(a));
};

const TABLE: Partial<Record<string, string>> = {
  site: "sites", part: "parts", part_revision: "part_revisions", lot: "lots", location: "locations", installed_asset: "installed_assets",
  commissioning: "commissionings", ncr: "ncrs", fault: "faults", work_order: "work_orders",
};

export function recordSimulated(type: EntityType, r: Row | null | undefined, depth = 0): boolean {
  if (!r) return false;
  if (isSimulated(r)) return true;
  if (depth > 2) return false;
  const x = r as unknown as AnyRow;
  const up = (t: EntityType, table: string, id: unknown) => recordSimulated(t, row(table, id) as Row | null, depth + 1);
  switch (type) {
    case "installed_asset":
    case "commissioning":
    case "fault":
    case "ncr":
      return up("site", "sites", x.site_id) || isSimulated(row("functional_locations", x.functional_location_id)) || simAgent(x.agent_id);
    case "part_revision":
      return up("part", "parts", x.part_id);
    case "work_order":
      return up("part_revision", "part_revisions", x.part_revision_id) || simAgent(x.agent_id);
    case "document": {
      const t = str(x.entity_type);
      const table = t ? TABLE[t] : undefined;
      return simAgent(x.agent_id) || (!!table && recordSimulated(t as EntityType, row(table, x.entity_id) as Row | null, depth + 1));
    }
    default:
      return simAgent(x.agent_id);
  }
}
