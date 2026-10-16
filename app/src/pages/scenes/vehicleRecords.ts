import { data, toOsError, type QueryOpts, type QueryParams } from "../../omega/data";
import { isUuid } from "./evidence";

/** Omegastar's own vehicle records (proposal 0007): `/vehicles` and `/vehicle-events` filtered by site. */
export type VehicleStatus = "available" | "in_use" | "retired";
export interface NativeVehicle {
  id: string; code: string; name: string; kind: string; status: VehicleStatus; siteId: string | null;
  statusSince: string; simulated: boolean; scenario: string | null;
}
export interface NativeVehicleEvent {
  id: string; vehicleId: string; status: VehicleStatus; purpose: string | null; occurredAt: string;
  evidenceDocumentId: string | null; note: string | null;
}
export type SiteVehicles =
  | { supported: false }
  | { supported: true; vehicles: NativeVehicle[]; events: NativeVehicleEvent[]; refused: number };

type Query = (path: string, query?: QueryParams, opts?: QueryOpts) => Promise<unknown>;
const STATUSES: readonly string[] = ["available", "in_use", "retired"];
const MAX_EVENTS = 200;

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const instant = (v: unknown): v is string => text(v) && !Number.isNaN(Date.parse(v));
const optional = (v: unknown): string | null => (text(v) ? v : null);
const status = (v: unknown): v is VehicleStatus => typeof v === "string" && STATUSES.includes(v);

export function parseVehicle(v: unknown): NativeVehicle | null {
  if (!record(v) || !isUuid(v.id) || !text(v.code) || !text(v.name) || !text(v.kind)) return null;
  if (!status(v.status) || !instant(v.status_since) || !(v.site_id == null || isUuid(v.site_id))) return null;
  const attrs = record(v.attrs) ? v.attrs : {};
  return { id: v.id as string, code: v.code, name: v.name, kind: v.kind, status: v.status,
    siteId: (v.site_id as string | null) ?? null, statusSince: v.status_since,
    simulated: attrs.simulated === true, scenario: optional(attrs.scenario) };
}

export function parseVehicleEvent(v: unknown): NativeVehicleEvent | null {
  if (!record(v) || !isUuid(v.id) || !isUuid(v.vehicle_id) || !status(v.status) || !instant(v.occurred_at)) return null;
  if (!(v.evidence_document_id == null || isUuid(v.evidence_document_id))) return null;
  return { id: v.id as string, vehicleId: v.vehicle_id as string, status: v.status, purpose: optional(v.purpose),
    occurredAt: v.occurred_at, evidenceDocumentId: (v.evidence_document_id as string | null) ?? null,
    note: optional(v.note) };
}

function items(page: unknown): unknown[] | null {
  return record(page) && Array.isArray(page.items) ? page.items : null;
}

/** Older servers have no vehicle routes; that is "not supported", never an empty fleet. */
function unsupported(error: unknown): boolean {
  const e = toOsError(error);
  return e.status === 404 || e.code === "not_found";
}

/** Vehicles at this site and their newest events. Network/auth failures throw; unknown routes do not. */
export async function siteVehicles(site: string, signal: AbortSignal, query: Query = data.query): Promise<SiteVehicles> {
  if (!isUuid(site)) return { supported: true, vehicles: [], events: [], refused: 0 };
  let rows: unknown[] | null;
  let eventRows: unknown[] | null;
  try {
    rows = items(await query("/vehicles", { site_id: site, limit: 200 }, { networkOnly: true }));
    if (signal.aborted || rows === null) return { supported: false };
    eventRows = items(await query("/vehicle-events", { site_id: site, limit: MAX_EVENTS }, { networkOnly: true }));
  } catch (error) {
    if (unsupported(error)) return { supported: false };
    throw error;
  }
  if (eventRows === null) return { supported: false };
  const vehicles = rows.map(parseVehicle).filter((v): v is NativeVehicle => v !== null && v.siteId === site);
  const ids = new Set(vehicles.map((v) => v.id));
  const events = eventRows.map(parseVehicleEvent).filter((e): e is NativeVehicleEvent => e !== null && ids.has(e.vehicleId))
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || b.id.localeCompare(a.id));
  return { supported: true, vehicles, events, refused: rows.length - vehicles.length };
}
