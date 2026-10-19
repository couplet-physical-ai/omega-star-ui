// The Transit board's process and rows, pure: the shipment's life (Planned → On the road → Arrived)
// as the strip's stages, which stage the page opens on, and each shipment's ETA badge in words.

import { duration, lateness, type ShipmentTracking } from "./model";

export type TripStage = "planned" | "in_transit" | "arrived" | "cancelled";

export const TRIP_STAGES: readonly { key: TripStage; label: string; hint: string }[] = [
  { key: "planned", label: "Planned", hint: "Loaded or booked; the truck hasn't left yet." },
  { key: "in_transit", label: "On the road", hint: "Left and not arrived yet, soonest arrival first." },
  { key: "arrived", label: "Arrived", hint: "Reached its site, newest first." },
  { key: "cancelled", label: "Cancelled", hint: "Will not go." },
];

export const stageOfRow = (t: ShipmentTracking): TripStage | null => {
  const s = t.shipment.status;
  return s === "planned" || s === "in_transit" || s === "arrived" || s === "cancelled" ? s : null;
};

export function stageCounts(rows: readonly ShipmentTracking[]): Record<TripStage, number> {
  const c: Record<TripStage, number> = { planned: 0, in_transit: 0, arrived: 0, cancelled: 0 };
  for (const r of rows) {
    const s = stageOfRow(r);
    if (s) c[s] += 1;
  }
  return c;
}

/** Running late against the plan (a minute or more), and not there yet. */
export const isLate = (t: ShipmentTracking) => (t.eta.late_by_s ?? 0) >= 60 && (t.shipment.status === "in_transit" || t.shipment.status === "planned");

/**
 * The strip's selection: `stage` (the Deployment dashboard's deep link), else the older `status` filter,
 * else where the trucks are (on the road, else planned, else the latest arrivals). "" = every stage.
 */
export function stageFrom(params: { stage?: string; status?: string }, counts: Record<TripStage, number>): TripStage | null {
  const keys = TRIP_STAGES.map((s) => s.key) as string[];
  if (params.stage !== undefined) return keys.includes(params.stage) ? (params.stage as TripStage) : null;
  const st = params.status;
  if (st === "all") return null;
  if (st && keys.includes(st)) return st as TripStage;
  if (counts.in_transit) return "in_transit";
  if (counts.planned) return "planned";
  return counts.arrived ? "arrived" : null;
}

export interface EtaWords {
  /** The badge: "Late 2 h", "On time", "Early 30 min"; null when there is no plan to compare. */
  badge: string | null;
  tone: "good" | "warn" | "bad" | "neutral";
}

/** late_by_s as the row's badge. */
export function etaBadge(t: ShipmentTracking): EtaWords {
  if (t.shipment.status === "cancelled") return { badge: "Cancelled", tone: "neutral" };
  const l = lateness(t.eta.late_by_s);
  if (!l) return { badge: null, tone: "neutral" };
  const s = t.eta.late_by_s ?? 0;
  if (Math.abs(s) < 60) return { badge: "On time", tone: "good" };
  if (s < 0) return { badge: `Early ${duration(s)}`, tone: "good" };
  return { badge: `Late ${duration(s)}`, tone: l.tone === "bad" ? "bad" : "warn" };
}
