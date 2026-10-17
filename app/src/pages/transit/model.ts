// Transit (deploy.transit): the shapes of GET /tracking/shipments and /shipments/{id}/tracking
// (Omegastar PR #54, docs/guides/transit-tracking.md) and the pure derivations the page draws.

export interface Shipment {
  id: string;
  /** Bill of lading: the `reference` of the ship moves that loaded the truck. */
  reference: string;
  vehicle_location_id: string;
  origin_location_id: string | null;
  origin_lat: number | null;
  origin_lon: number | null;
  destination_site_id: string | null;
  planned_departure_at: string | null;
  planned_arrival_at: string | null;
  departed_at: string | null;
  arrived_at: string | null;
  status: "planned" | "in_transit" | "arrived" | "cancelled" | string;
  geofence_m: number;
  attrs: Record<string, unknown> | null;
  scenario: string | null;
  created_at: string;
  updated_at: string;
}

export interface Destination {
  site_id: string;
  code: string;
  name: string;
  lat: number | null;
  lon: number | null;
}

export interface TrackPoint {
  lat: number;
  lon: number;
  speed_mps: number | null;
  heading_deg: number | null;
  occurred_at: string;
}

export interface ShippedUnit {
  serial_id: string;
  serial_no: string;
  status: string;
  shipped_at: string;
}

export type EtaMethod = "arrived" | "cancelled" | "at_destination" | "gps_pace" | "gps_speed" | "planned" | "unknown";

export interface Estimate {
  eta: string | null;
  method: EtaMethod | string;
  remaining_km: number | null;
  total_km: number | null;
  progress: number | null;
  pace_kmh: number | null;
  at_destination: boolean;
  /** eta − planned_arrival_at: positive is late, negative ahead. */
  late_by_s: number | null;
}

export interface ShipmentTracking {
  shipment: Shipment;
  vehicle_code: string;
  vehicle_name: string;
  destination: Destination | null;
  last_fix: TrackPoint | null;
  fix_count: number;
  eta: Estimate;
  units: ShippedUnit[];
  /** The newest fixes, oldest first; empty on the board and in a journey. */
  trail?: TrackPoint[];
}

/** Sync types whose changes can move a shipment, its fixes or its units. */
export const TRANSIT_TYPES = ["shipments", "vehicle_positions", "serials", "stock_moves", "sites", "locations"];

/** A server or proxy can answer something else; only draw a tracking row. */
export const isTracking = (d: unknown): d is ShipmentTracking => {
  const t = d as ShipmentTracking | null | undefined;
  return !!t && typeof t === "object" && !!t.shipment && typeof t.shipment.id === "string" && !!t.eta && Array.isArray(t.units);
};

// ---------- the ETA method, said honestly ----------

export interface MethodInfo {
  label: string;
  tone: "ok" | "info" | "warn" | "bad" | "";
  /** True when the ETA comes from GPS fixes, not the plan. */
  gps: boolean;
  hint: string;
}

const METHODS: Record<EtaMethod, MethodInfo> = {
  gps_pace: { label: "GPS pace", tone: "ok", gps: true, hint: "Last fix + remaining km ÷ the average pace since departure (stops included)" },
  gps_speed: { label: "GPS speed", tone: "info", gps: true, hint: "Last fix + remaining km ÷ the speed at the last fix (too little track for a pace)" },
  at_destination: { label: "At destination", tone: "ok", gps: true, hint: "The last fix is inside the destination geofence" },
  arrived: { label: "Arrived", tone: "ok", gps: false, hint: "The recorded arrival" },
  planned: { label: "Plan · no GPS", tone: "warn", gps: false, hint: "No usable GPS (not departed, no fixes, parked, or the site has no lat/lon): the planned arrival" },
  unknown: { label: "No ETA", tone: "bad", gps: false, hint: "No usable GPS and no planned arrival" },
  cancelled: { label: "Cancelled", tone: "", gps: false, hint: "The shipment was cancelled" },
};

export function methodInfo(m: string | null | undefined): MethodInfo {
  return METHODS[m as EtaMethod] ?? { label: m || "—", tone: "", gps: false, hint: "A method this client doesn't know yet" };
}

// ---------- numbers and times ----------

/** 45 s → "under 1 min", 125 min → "2 h 5 min", 50 h → "2 d 2 h". */
export function duration(s: number): string {
  const a = Math.abs(s);
  if (a < 60) return "under 1 min";
  const m = Math.floor(a / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  return h % 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${Math.floor(h / 24)} d`;
}

export interface Lateness {
  text: string;
  tone: "ok" | "warn" | "bad";
}

/** late_by_s as words: within a minute is on plan; over an hour late is bad. */
export function lateness(s: number | null | undefined): Lateness | null {
  if (s == null || !Number.isFinite(s)) return null;
  if (Math.abs(s) < 60) return { text: "on plan", tone: "ok" };
  if (s < 0) return { text: `${duration(s)} early`, tone: "ok" };
  return { text: `${duration(s)} late`, tone: s >= 3600 ? "bad" : "warn" };
}

/** Great-circle km: one decimal under 10 km, whole km above. */
export function km(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v < 10) return `${(Math.round(v * 10) / 10).toFixed(1)} km`;
  return `${Math.round(v).toLocaleString("en-US")} km`;
}

/** progress (0..1) → 0..100, clamped; null when unknown. */
export function percent(p: number | null | undefined): number | null {
  if (p == null || !Number.isFinite(p)) return null;
  return Math.round(Math.min(1, Math.max(0, p)) * 100);
}

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);

/** "in 3 h 5 min", "20 min ago", or "now", from `at` against `ref`. */
export function relative(at: string | null | undefined, ref: number): string | null {
  const t = ms(at);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return null;
  const s = (t - ref) / 1000;
  if (Math.abs(s) < 60) return "now";
  return s > 0 ? `in ${duration(s)}` : `${duration(s)} ago`;
}

/** A simulator's shipment (attrs.simulated): its times are sim time, so never compare them with this clock. */
export function isSimulated(s: Pick<Shipment, "attrs">): boolean {
  const v = s.attrs?.simulated;
  return v === true || v === "true";
}

/** The ETA against now, or for a simulated trip against its last fix (sim clock). */
export function etaRelative(t: ShipmentTracking, now: number): string | null {
  if (!t.eta.eta) return null;
  if (!isSimulated(t.shipment)) return relative(t.eta.eta, now);
  const ref = ms(t.last_fix?.occurred_at);
  if (!Number.isFinite(ref)) return null;
  const s = (ms(t.eta.eta) - ref) / 1000;
  if (!Number.isFinite(s)) return null;
  if (Math.abs(s) < 60) return "at the last fix";
  return `${duration(s)} ${s > 0 ? "after" : "before"} the last fix`;
}

/** How old the last fix is; a simulated fix is sim time, so it has no age on this clock. */
export function fixAge(t: ShipmentTracking, now: number): string | null {
  if (!t.last_fix) return null;
  if (isSimulated(t.shipment)) return "sim time";
  return relative(t.last_fix.occurred_at, now);
}

/** Where the truck is going, in words. */
export const destinationText = (t: ShipmentTracking) => (t.destination ? `${t.destination.name} (${t.destination.code})` : "No destination site");

export const speedKmh = (p: TrackPoint | null | undefined) => (p?.speed_mps == null ? null : p.speed_mps * 3.6);

// ---------- the board ----------

export interface StatusFilter {
  id: string;
  label: string;
  /** Server status values; null = no status filter. */
  statuses: string[] | null;
}

export const STATUS_FILTERS: StatusFilter[] = [
  { id: "live", label: "Live", statuses: ["in_transit", "planned"] },
  { id: "in_transit", label: "In transit", statuses: ["in_transit"] },
  { id: "planned", label: "Planned", statuses: ["planned"] },
  { id: "arrived", label: "Arrived", statuses: ["arrived"] },
  { id: "cancelled", label: "Cancelled", statuses: ["cancelled"] },
  { id: "all", label: "All", statuses: null },
];

export const statusFilterOf = (id: string | null | undefined) => STATUS_FILTERS.find((f) => f.id === id) ?? STATUS_FILTERS[0];

const STATUS_ORDER: Record<string, number> = { in_transit: 0, planned: 1, arrived: 2, cancelled: 3 };

/** Soonest first, unknown times last. */
const soonest = (ea: number, eb: number) => (Number.isFinite(ea) !== Number.isFinite(eb) ? (Number.isFinite(ea) ? -1 : 1) : Number.isFinite(ea) && ea !== eb ? ea - eb : 0);

function byBoard(a: ShipmentTracking, b: ShipmentTracking): number {
  const so = (STATUS_ORDER[a.shipment.status] ?? 9) - (STATUS_ORDER[b.shipment.status] ?? 9);
  if (so) return so;
  const st = a.shipment.status;
  const done = st === "arrived" || st === "cancelled";
  let d = 0;
  if (done) {
    // Done: the newest first (arrival, else the ETA it had, else when it was last touched).
    const ta = ms(a.shipment.arrived_at ?? a.eta.eta ?? a.shipment.updated_at);
    const tb = ms(b.shipment.arrived_at ?? b.eta.eta ?? b.shipment.updated_at);
    if (Number.isFinite(ta) !== Number.isFinite(tb)) d = Number.isFinite(ta) ? -1 : 1;
    else if (Number.isFinite(ta) && ta !== tb) d = tb - ta;
  } else if (st === "planned") {
    d = soonest(ms(a.shipment.planned_departure_at ?? a.eta.eta), ms(b.shipment.planned_departure_at ?? b.eta.eta));
  } else {
    d = soonest(ms(a.eta.eta), ms(b.eta.eta));
  }
  return d || (done ? b.shipment.reference.localeCompare(a.shipment.reference) : a.shipment.reference.localeCompare(b.shipment.reference));
}

/** Pages of board rows as one list: each shipment once; on the road (soonest ETA), planned (soonest departure), then done (newest first). */
export function boardRows(lists: readonly (readonly ShipmentTracking[])[]): ShipmentTracking[] {
  const seen = new Map<string, ShipmentTracking>();
  for (const list of lists) for (const r of list) if (isTracking(r) && !seen.has(r.shipment.id)) seen.set(r.shipment.id, r);
  return [...seen.values()].sort(byBoard);
}

/** The board's one-line count: "3 on the road · 1 planned · 2 late". */
export function boardSummary(rows: readonly ShipmentTracking[]): { onRoad: number; planned: number; late: number; noGps: number; simulated: number } {
  const live = rows.filter((r) => r.shipment.status === "in_transit");
  return {
    onRoad: live.length,
    planned: rows.filter((r) => r.shipment.status === "planned").length,
    late: rows.filter((r) => (r.eta.late_by_s ?? 0) >= 60 && ["in_transit", "planned"].includes(r.shipment.status)).length,
    noGps: live.filter((r) => !methodInfo(r.eta.method).gps).length,
    simulated: rows.filter((r) => isSimulated(r.shipment)).length,
  };
}

// ---------- in words (the board and the shipment page) ----------

/** GPS speeds above this are a simulator's compressed clock, not a truck. */
export const MAX_TRUCK_KMH = 200;

/** late_by_s for people: "on time", "30 min late", "2 h early"; null when there is no plan to compare. */
export function lateWords(s: number | null | undefined): Lateness | null {
  const l = lateness(s);
  return l && l.text === "on plan" ? { ...l, text: "on time" } : l;
}

/** A speed people can trust: null when unknown or implausible for a truck (a simulator's fast clock). */
export function truckKmh(p: TrackPoint | null | undefined): number | null {
  const v = speedKmh(p);
  return v == null || !Number.isFinite(v) || v > MAX_TRUCK_KMH ? null : v;
}

/** Any fix on this trail faster than a truck can go (the simulator compresses time). */
export const fastClock = (t: ShipmentTracking) => [...(t.trail ?? []), ...(t.last_fix ? [t.last_fix] : [])].some((p) => (speedKmh(p) ?? 0) > MAX_TRUCK_KMH);

const LOAD_KIND: Record<string, string> = { module: "Power block", hive: "Hive panels", p3: "P3 units" };
const LOAD_CLASS: Record<string, string> = { "veh:container-chassis": "Power block", "veh:hive-flatbed": "Hive panels" };

/** What the truck carries, from the producer's load kind or the vehicle class: "Power block", "Hive panels"; null when unknown. */
export function loadKind(t: ShipmentTracking): string | null {
  const a = t.shipment.attrs ?? {};
  const k = typeof a.kind === "string" ? LOAD_KIND[a.kind] : undefined;
  const c = typeof a.vehicle_class === "string" ? LOAD_CLASS[a.vehicle_class] : undefined;
  return k ?? c ?? null;
}

/** The trip's length on the clock: departed → arrived (or → the last fix while on the road). */
export function tripSeconds(t: ShipmentTracking): number | null {
  const from = ms(t.shipment.departed_at);
  const to = ms(t.shipment.arrived_at ?? t.last_fix?.occurred_at);
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? (to - from) / 1000 : null;
}

/** How the ETA was found, as a phrase after "based on": "GPS pace", "the plan (no GPS yet)". */
export function methodPhrase(m: string | null | undefined): string {
  switch (m) {
    case "gps_pace":
      return "its average GPS pace";
    case "gps_speed":
      return "its last GPS speed";
    case "at_destination":
      return "GPS: it is inside the site's fence";
    case "planned":
      return "the plan (no usable GPS yet)";
    default:
      return methodInfo(m).label.toLowerCase();
  }
}

/** Every scenario seen so far, sorted, plus the selected one. */
export function scenarioOptions(rows: readonly ShipmentTracking[], known: readonly string[], selected: string): string[] {
  const all = new Set(known);
  for (const r of rows) if (r.shipment.scenario) all.add(r.shipment.scenario);
  if (selected) all.add(selected);
  return [...all].sort();
}

// ---------- the map: a local equirectangular fit ----------

export interface LatLon {
  lat: number;
  lon: number;
}

export interface MapView {
  width: number;
  height: number;
  x(lon: number): number;
  y(lat: number): number;
  /** Pixels per km (north-south; east-west is the same after the cos(lat) correction). */
  pxPerKm: number;
}

const KM_PER_DEG = 111.32;
const finite = (p: LatLon | null | undefined): p is LatLon => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon);

/** Everything the map draws, so the view fits all of it. */
export function mapPoints(t: ShipmentTracking): { origin: LatLon | null; trail: TrackPoint[]; last: TrackPoint | null; dest: LatLon | null } {
  const s = t.shipment;
  const origin = s.origin_lat != null && s.origin_lon != null ? { lat: s.origin_lat, lon: s.origin_lon } : null;
  const dest = t.destination?.lat != null && t.destination.lon != null ? { lat: t.destination.lat, lon: t.destination.lon } : null;
  return { origin: finite(origin) ? origin : null, trail: (t.trail ?? []).filter(finite), last: finite(t.last_fix) ? t.last_fix : null, dest: finite(dest) ? dest : null };
}

/** Fits points (and a radius around `ring`) into width × height, north up, with a cos(lat) x-scale. */
export function fitView(points: readonly LatLon[], width: number, height: number, pad = 24, ring?: { at: LatLon; km: number }): MapView | null {
  const pts = points.filter(finite);
  if (ring && finite(ring.at)) {
    const d = ring.km / KM_PER_DEG;
    const dl = d / Math.max(0.05, Math.cos((ring.at.lat * Math.PI) / 180));
    pts.push({ lat: ring.at.lat + d, lon: ring.at.lon + dl }, { lat: ring.at.lat - d, lon: ring.at.lon - dl });
  }
  if (!pts.length) return null;
  const lats = pts.map((p) => p.lat);
  const lons = pts.map((p) => p.lon);
  const [minLat, maxLat, minLon, maxLon] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const k = Math.max(0.05, Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180));
  const spanX = Math.max((maxLon - minLon) * k, 0.01);
  const spanY = Math.max(maxLat - minLat, 0.01);
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  const offX = (width - (maxLon - minLon) * k * scale) / 2;
  const offY = (height - (maxLat - minLat) * scale) / 2;
  return { width, height, x: (lon) => offX + (lon - minLon) * k * scale, y: (lat) => offY + (maxLat - lat) * scale, pxPerKm: scale / KM_PER_DEG };
}
