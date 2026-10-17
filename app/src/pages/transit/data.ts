// Transit reads: the fleet board and one shipment's tracking, through omega/data. useQuery refetches
// when a sync delta touches shipments, vehicle_positions, serials or stock_moves (no polling).

import { useMemo } from "react";
import { data, useQuery, type OsError, type Page } from "../../omega/data";
import { boardRows, isSimulated, isTracking, type ShipmentTracking, type StatusFilter, TRANSIT_TYPES } from "./model";

export const BOARD_LIMIT = 200;
export const DEFAULT_TRAIL = 500;
const OPTS = { types: TRANSIT_TYPES, maxAgeMs: 5000 };

/** "Data source" choices that are not a scenario: real shipments only (filtered here; the server has no such filter), or everything. */
export const REAL_ONLY = "real";
export const ALL_DATA = "all";

export interface BoardQuery {
  status: StatusFilter;
  /** A scenario slug, or "" / ALL_DATA / REAL_ONLY (no server filter). */
  scenario: string;
}

const serverScenario = (s: string) => (s && s !== REAL_ONLY && s !== ALL_DATA ? s : "");

const params = (status: string | null, scenario: string) => ({
  limit: BOARD_LIMIT,
  ...(status ? { status } : {}),
  ...(serverScenario(scenario) ? { scenario: serverScenario(scenario) } : {}),
});

/** The board's failure in people's words (never an API path). */
export const boardError = (err: OsError | null): string | null =>
  !err ? null : err.status === 404 ? "This server doesn't track shipments yet." : err.message;

export interface BoardState {
  rows: ShipmentTracking[];
  loading: boolean;
  error: string | null;
  /** A status had more rows than one page holds. */
  truncated: boolean;
  /** No answer yet, or the server has no fleet board. */
  missing: boolean;
  /** The failure itself (for Problem / errorText), when there is one. */
  problem: OsError | null;
}

/** At most two statuses (Live = in_transit + planned); hooks run unconditionally. `enabled: false` asks nothing. */
export function useBoard(q: BoardQuery, enabled = true): BoardState {
  const [first, second] = q.status.statuses ?? [null];
  const a = useQuery<Page<ShipmentTracking>>("/tracking/shipments", params(first, q.scenario), { ...OPTS, enabled });
  const b = useQuery<Page<ShipmentTracking>>("/tracking/shipments", params(second ?? null, q.scenario), { ...OPTS, enabled: enabled && second != null });
  const used = second != null ? [a, b] : [a];
  const pages = used.map((x) => x.data).filter((d): d is Page<ShipmentTracking> => Array.isArray(d?.items));
  const err = used.find((x) => x.error)?.error ?? null;
  const two = second != null;
  // Stable while the answers are: the page keys effects on the rows. Real-vs-simulated is the page's call.
  const rows = useMemo(
    () => boardRows([a.data, two ? b.data : undefined].filter((d): d is Page<ShipmentTracking> => Array.isArray(d?.items)).map((p) => p.items)),
    [a.data, b.data, two],
  );
  return {
    rows,
    loading: enabled && used.some((x) => x.loading),
    error: boardError(err),
    truncated: pages.some((p) => !!p.next_cursor),
    missing: pages.length < used.length,
    problem: err,
  };
}

export function useTracking(id: string | null, trail = DEFAULT_TRAIL) {
  const q = useQuery<ShipmentTracking>(id ? `/shipments/${encodeURIComponent(id)}/tracking` : null, { trail }, OPTS);
  return { ...q, data: isTracking(q.data) ? q.data : undefined };
}

/** The same reads for agents (page tools), one call each. */
export async function loadBoard(status: StatusFilter, scenario = "", reference = ""): Promise<{ rows: ShipmentTracking[]; truncated: boolean }> {
  const statuses = status.statuses ?? [null];
  const pages = await Promise.all(
    statuses.map((s) => data.query<Page<ShipmentTracking>>("/tracking/shipments", { ...params(s, scenario), ...(reference ? { reference } : {}) }, { maxAgeMs: 5000 })),
  );
  const rows = boardRows(pages.map((p) => p?.items ?? []));
  return { rows: scenario === REAL_ONLY ? rows.filter((r) => !isSimulated(r.shipment)) : rows, truncated: pages.some((p) => !!p?.next_cursor) };
}

export async function loadTracking(id: string, trail = DEFAULT_TRAIL): Promise<ShipmentTracking> {
  const t = await data.query<ShipmentTracking>(`/shipments/${encodeURIComponent(id)}/tracking`, { trail }, { maxAgeMs: 5000 });
  if (!isTracking(t)) throw new Error("This server has no tracking for that shipment.");
  return t;
}
