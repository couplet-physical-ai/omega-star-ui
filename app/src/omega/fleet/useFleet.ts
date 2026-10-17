// The fleet over the mirror, for pages that render it live: the same facts the Overview counts, with
// the serials the server already marks operating passed through (as on the serial page).

import { useMemo } from "react";
import { useQuery, useTable } from "../data";
import { fleetFacts, unitsBySite, type FleetRows, type UnitFacts } from "./fleet";

/** Serial ids the server marks operating: they count as online, as on the serial page and At a glance. */
export function useOperatingSerials(on = true): ReadonlySet<string> | undefined {
  const q = useQuery<{ items: { id: string }[] }>(on ? "/serials" : null, { status: "operating", limit: 500 }, { types: ["serials", "commissionings", "ems_links"], maxAgeMs: 60_000 });
  return useMemo(() => (q.data ? new Set(q.data.items.map((s) => s.id)) : undefined), [q.data]);
}

/** Every unit's facts, by serial and by the site it is installed at. */
export function useFleet(on = true) {
  const installs = useTable("installed_assets");
  const commissionings = useTable("commissionings");
  const emsLinks = useTable("ems_links");
  const operating = useOperatingSerials(on);
  return useMemo(() => {
    const rows: FleetRows = { installs, commissionings, emsLinks };
    const facts = fleetFacts(rows, operating);
    const bySerial = new Map<string, UnitFacts>(facts.map((f) => [f.serialId, f]));
    return { facts, bySerial, bySite: unitsBySite(facts), operating };
  }, [installs, commissionings, emsLinks, operating]);
}
