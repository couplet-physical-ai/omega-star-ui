// Transit reads: the fleet board and one shipment's tracking, through omega/data. useQuery refetches
// when a sync delta touches shipments, vehicle_positions, serials or stock_moves (no polling).

import { data, useQuery, type Page } from "../../omega/data";
import { boardRows, isTracking, type ShipmentTracking, type StatusFilter, TRANSIT_TYPES } from "./model";

export const BOARD_LIMIT = 200;
export const DEFAULT_TRAIL = 500;
const OPTS = { types: TRANSIT_TYPES, maxAgeMs: 5000 };

export interface BoardQuery {
  status: StatusFilter;
  scenario: string;
}

const params = (status: string | null, scenario: string) => ({
  limit: BOARD_LIMIT,
  ...(status ? { status } : {}),
  ...(scenario ? { scenario } : {}),
});

export interface BoardState {
  rows: ShipmentTracking[];
  loading: boolean;
  error: string | null;
  /** A status had more rows than one page holds. */
  truncated: boolean;
  /** No answer yet, or the server has no fleet board. */
  missing: boolean;
}

/** At most two statuses (Live = in_transit + planned); hooks run unconditionally. */
export function useBoard(q: BoardQuery): BoardState {
  const [first, second] = q.status.statuses ?? [null];
  const a = useQuery<Page<ShipmentTracking>>("/tracking/shipments", params(first, q.scenario), OPTS);
  const b = useQuery<Page<ShipmentTracking>>("/tracking/shipments", params(second ?? null, q.scenario), { ...OPTS, enabled: second != null });
  const used = second != null ? [a, b] : [a];
  const pages = used.map((x) => x.data).filter((d): d is Page<ShipmentTracking> => Array.isArray(d?.items));
  const err = used.find((x) => x.error)?.error ?? null;
  return {
    rows: boardRows(pages.map((p) => p.items)),
    loading: used.some((x) => x.loading),
    error: err ? (err.status === 404 ? "This Omegastar has no transit tracking yet (GET /tracking/shipments is missing)." : err.message) : null,
    truncated: pages.some((p) => !!p.next_cursor),
    missing: pages.length < used.length,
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
  return { rows: boardRows(pages.map((p) => p?.items ?? [])), truncated: pages.some((p) => !!p?.next_cursor) };
}

export async function loadTracking(id: string, trail = DEFAULT_TRAIL): Promise<ShipmentTracking> {
  const t = await data.query<ShipmentTracking>(`/shipments/${encodeURIComponent(id)}/tracking`, { trail }, { maxAgeMs: 5000 });
  if (!isTracking(t)) throw new Error("this Omegastar has no tracking for that shipment (no /shipments/{id}/tracking answer)");
  return t;
}
