// Test-only: two sites shaped like production on 2026-10-16. Middle East has no cable operation
// records, only designed runs (functional locations of kind cable_run, hives counted from 0 in their
// codes) and a released cable kit; Austin has nothing. Answers omega.data queries (path, query).

import { OsError } from "../../../omega/data";

export const MIDEAST_ID = "01a201a0-1c80-7357-8f71-9ba7554ee99d";
export const QUIET_ID = "01a13f12-e1f8-7000-8000-000000000001";

const sites = [
  { id: QUIET_ID, code: "SIM-AUSTIN-NUCLEUS", name: "Austin Lighthouse - Nucleus (sim)", status: "planned", ems_site_id: "site-3ad8f5d8", address: "", lat: null, lon: null },
  { id: MIDEAST_ID, code: "X04R1-SITE-SIM-MIDEAST-01", name: "Simulated deployment (mideast-deployment-sim/X04R1)", status: "constructing", ems_site_id: null, address: "", lat: null, lon: null },
];

const fl = (id: string, code: string, kind: string, parent: string | null, name = code) => ({ id, site_id: MIDEAST_ID, code, name, kind, parent_id: parent });
const run = (id: string, code: string, name: string) => fl(id, code, "cable_run", "row", name);

export const fls = [
  fl("blk", "B00", "block", null, "Block B00"),
  fl("row", "B00-R0", "row", "blk", "Row B00-R0"),
  fl("slot-c5", "B00-R0-C5", "slot", "row", "P3 slot B00-R0-C5 (unit:bx0:by0:r0:c5)"),
  fl("slot-c0", "B00-R0-C0", "slot", "row", "P3 slot B00-R0-C0 (unit:bx0:by0:r0:c0)"),
  fl("h51", "B00-R0-C5/HIVE-1", "hive", "slot-c5"),
  fl("h52", "B00-R0-C5/HIVE-2", "hive", "slot-c5"),
  fl("h01", "B00-R0-C0/HIVE-1", "hive", "slot-c0"),
  fl("pcu5", "B00-R0-C5/PCU", "pcu", "slot-c5"),
  run("r1", "run:unit:bx0:by0:r0:c5:Hive-0:power", "unit:bx0:by0:r0:c5:tap -> unit:bx0:by0:r0:c5:Hive-0, 8.0 m spec:hive-power (illustrative, simulated)"),
  run("r2", "run:unit:bx0:by0:r0:c5:Hive-0:control", "unit:bx0:by0:r0:c5:tap -> unit:bx0:by0:r0:c5:Hive-0, 8.0 m spec:hive-control (illustrative, simulated)"),
  run("r3", "run:unit:bx0:by0:r0:c0:tap:feeder", "unit:bx0:by0:r0:c0:tap -> block:bx0:by0:combiner, 9.0 m spec:row-feeder (illustrative, simulated)"),
  run("r4", "run:block:bx0:by0:trunk", "block:bx0:by0:combiner -> site:substation, 273.0 m spec:block-trunk (illustrative, simulated)"),
];

const part = (id: string, pn: string, name: string, spec: string, cls: string) => ({
  id,
  part_number: pn,
  name: `${name} (simulated cable spec)`,
  attrs: { cable_class: cls, gauge: "pending electrical design", simulated: true, source_status: "unresolved", spec_id: `spec:${spec}` },
});

export const parts = [
  part("p-hc", "SIM-CBL-HIVE-CONTROL", "Hive control/comms, unit trench tap -> Hive", "hive-control", "control"),
  part("p-hp", "SIM-CBL-HIVE-POWER", "Hive power, unit trench tap -> Hive", "hive-power", "lv_power"),
  part("p-bt", "SIM-CBL-BLOCK-TRUNK", "block trunk, block combiner -> site substation", "block-trunk", "mv"),
  part("p-rf", "SIM-CBL-ROW-FEEDER", "row collection feeder, unit taps -> block combiner", "row-feeder", "lv_power"),
  part("p-pe", "SIM-CBL-PCU-EXPORT", "PCU export, PCU -> unit trench tap", "pcu-export", "lv_power"),
];

const kitLine = (part_id: string, part_number: string, qty: number) => ({ source: "kit_bom_line", part_id, part_number, cable_class: null, runs: 0, qty, uom: "m", pulled_m: 0, source_status: null });

const boms: Record<string, unknown> = {
  [MIDEAST_ID]: {
    site_id: MIDEAST_ID,
    site_code: "X04R1-SITE-SIM-MIDEAST-01",
    as_of: "2026-10-16T19:00:00Z",
    kit_revision_id: "kit-rev",
    lines: [kitLine("p-bt", "SIM-CBL-BLOCK-TRUNK", 7165.2), kitLine("p-hc", "SIM-CBL-HIVE-CONTROL", 55580.4), kitLine("p-hp", "SIM-CBL-HIVE-POWER", 55580.4), kitLine("p-pe", "SIM-CBL-PCU-EXPORT", 7801.9), kitLine("p-rf", "SIM-CBL-ROW-FEEDER", 13993.6)],
    slots: [],
  },
  [QUIET_ID]: { site_id: QUIET_ID, site_code: "SIM-AUSTIN-NUCLEUS", as_of: "2026-10-16T19:00:00Z", kit_revision_id: null, lines: [], slots: [] },
};

const list = (items: unknown[]) => ({ items, next_cursor: null });

/** omega.data's query (path without /api/v1, query as a record). */
export function mideast(path: string, q: Record<string, unknown> = {}): unknown {
  if (path === "/sites") return list(sites);
  if (path === "/connections" || path === "/documents") return list([]);
  if (path === "/functional-locations") return list(q.site_id === MIDEAST_ID ? fls : []);
  const bom = /^\/sites\/([^/]+)\/bom$/.exec(path);
  if (bom && boms[bom[1]]) return boms[bom[1]];
  const p = /^\/parts\/([^/]+)$/.exec(path);
  const hit = p && parts.find((x) => x.id === p[1]);
  if (hit) return hit;
  throw new OsError(`no route ${path}`, 404);
}
