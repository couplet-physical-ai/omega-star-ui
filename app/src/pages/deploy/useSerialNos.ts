// Serial numbers for the units on site (installed or operating), so the deployment pages can say
// "P3 #0002" instead of a slot code. Serials aren't mirrored; two cached list reads cover the units a
// site holds, and anything else falls back to its place on the site plan.

import { useMemo } from "react";
import { useQuery } from "../../omega/data";

type SerialList = { items: { id: string; serial_no: string }[] };
const OPTS = { types: ["serials", "installed_assets", "ems_links"], maxAgeMs: 300_000 };

/** Serial id → serial number for the units on site (empty until the reads answer). */
export function useSerialNos(on = true): ReadonlyMap<string, string> {
  const installed = useQuery<SerialList>(on ? "/serials" : null, { status: "installed", limit: 500 }, OPTS);
  const operating = useQuery<SerialList>(on ? "/serials" : null, { status: "operating", limit: 500 }, OPTS);
  return useMemo(() => new Map([...(installed.data?.items ?? []), ...(operating.data?.items ?? [])].map((s) => [s.id, s.serial_no])), [installed.data, operating.data]);
}
