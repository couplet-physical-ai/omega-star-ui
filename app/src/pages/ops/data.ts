// Mirror reads shared by the O&M board and the deployment timeline: one memoised input per
// mirror change, or the sample rows when the person chose to continue without data.

import { useMemo } from "react";
import { useQuery, useTable } from "../../omega/data";
import { sampleInput, type SampleInput } from "./sample";
import type { LinkRow, TuesdayStatusInfo } from "./tuesday";

export function useOpsInput(sample: boolean): SampleInput {
  const sites = useTable("sites");
  const faults = useTable("faults");
  const ncrs = useTable("ncrs");
  const installed = useTable("installed_assets");
  const commissionings = useTable("commissionings");
  const emsLinks = useTable("ems_links");
  const fls = useTable("functional_locations");
  const links = useTable("tuesday_links");
  const people = useTable("people");
  const agents = useTable("agents");
  return useMemo(
    () =>
      sample
        ? sampleInput()
        : { sites, faults, ncrs, installed, commissionings, emsLinks, fls, links: links as unknown as LinkRow[], people, agents },
    [sample, sites, faults, ncrs, installed, commissionings, emsLinks, fls, links, people, agents],
  );
}

/** `GET /tuesday/status` (cached 5 min); null while unknown or when the server has no Tuesday. */
export function useTuesdayStatus(enabled: boolean): TuesdayStatusInfo | null {
  const q = useQuery<TuesdayStatusInfo>("/tuesday/status", undefined, { enabled, maxAgeMs: 300_000, types: ["tuesday_links"] });
  return q.error ? null : (q.data ?? null);
}
