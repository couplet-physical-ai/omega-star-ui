// The mirror tables Inventory reads, as one InvData (each piece memoized on its type's version).

import { useMemo } from "react";
import { mirror, useIndex, useLookup, useTable, type Location, type Part, type StockLevel } from "../../../omega/data";
import type { InvData } from "./model";

const byPart = (l: StockLevel) => l.part_id;
const byId = (l: Location) => l.id;

export function useInvData(): InvData {
  const parts = useTable("parts");
  const locations = useTable("locations");
  const levelsByPart = useIndex("stock_levels", byPart);
  const locById = useLookup("locations", byId);
  return useMemo(() => ({ parts, locations, levelsByPart, locById }), [parts, locations, levelsByPart, locById]);
}

/** The same InvData straight from the mirror (page tools, outside React). */
export function invDataNow(): InvData {
  const parts = mirror.rows("parts") as readonly Part[];
  const locations = mirror.rows("locations") as readonly Location[];
  const levelsByPart = new Map<string, StockLevel[]>();
  for (const l of mirror.rows("stock_levels") as readonly StockLevel[]) {
    const list = levelsByPart.get(l.part_id);
    if (list) list.push(l);
    else levelsByPart.set(l.part_id, [l]);
  }
  return { parts, locations, levelsByPart, locById: new Map(locations.map((l) => [l.id, l])) };
}
