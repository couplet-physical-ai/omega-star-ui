// What a serial is to the people reading it: a top-level unit (a P3: its own rail, Journey,
// commissioning, EMS) or a component fitted into one (a black box, lens panel, sub-assembly: a
// short "built → fitted into P3 #0088" story; the rest of its life is its unit's).

import { useMemo } from "react";
import { useIndex, useQuery, type Commissioning, type Page, type WorkOrder } from "../../../omega/data";
import { GENEALOGY, TREE_PARAMS, whereUsedPath } from "../Genealogy";
import { componentWords } from "./words";

export interface UsedIn {
  serial_id: string;
  serial_no: string;
  part_number: string;
  position: string | null;
  depth: number;
  current: boolean;
  site: { site_id: string; site_code: string; functional_location_code: string } | null;
}

export interface Role {
  kind: "unit" | "component";
  /** The unit it is fitted into now (components). */
  parent: UsedIn | null;
  /** "black box", "lens panel 2" (components named by their code), else null. */
  what: string | null;
  /** Where-used hasn't answered yet. */
  loading: boolean;
}

/** Where-used, one cached answer (the same one the Built into table reads). */
export function useWhereUsed(serialId: string | null) {
  return useQuery<Page<UsedIn>>(serialId ? whereUsedPath(serialId) : null, TREE_PARAMS, { types: GENEALOGY });
}

/** Pure: the role from the serial number and its where-used rows. */
export function roleOf(serialNo: string | null | undefined, usedIn: readonly UsedIn[] | undefined): Omit<Role, "loading"> {
  const parent = usedIn?.find((u) => u.depth === 1 && u.current) ?? null;
  const what = componentWords(serialNo);
  return { kind: parent || what ? "component" : "unit", parent, what };
}

export function useRole(serialId: string, serialNo: string | null | undefined): Role {
  const q = useWhereUsed(serialId);
  const items = q.data?.items;
  // Unknown until both its number and where-used are in (a component must never fetch a unit's journey).
  const loading = serialNo === undefined || (!q.data && !q.error);
  return useMemo(() => ({ ...roleOf(serialNo, items), loading }), [serialNo, items, loading]);
}

const NONE: never[] = [];
const bySerial = (r: { serial_id: string | null }) => r.serial_id;

/** This serial's commissionings, newest first (mirrored). */
export function useSerialCommissionings(serialId: string | null): Commissioning[] {
  const rows = useIndex("commissionings", bySerial).get(serialId) ?? NONE;
  return useMemo(() => [...rows].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "")), [rows]);
}

/** This serial's work orders, newest first (mirrored). */
export function useSerialWorkOrders(serialId: string | null): WorkOrder[] {
  const rows = useIndex("work_orders", bySerial).get(serialId) ?? NONE;
  return useMemo(() => [...rows].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "")), [rows]);
}

/** A serial whose live state is worth opening: installed or further, or EMS reads it. */
export const hasLiveView = (status: string | null | undefined, emsLinked: boolean) =>
  emsLinked || (!!status && ["in_deployment", "installed", "operating"].includes(status));
