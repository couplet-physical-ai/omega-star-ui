// Test-only tracking rows in the server's shape (GET /tracking/shipments); never imported by the page.

import type { Shipment, ShipmentTracking, TrackPoint } from "./model";

export const NOW = Date.parse("2026-11-22T10:00:00Z");

let n = 0;
export function trackingRow(over: Omit<Partial<ShipmentTracking>, "shipment"> & { shipment?: Partial<Shipment> } = {}): ShipmentTracking {
  n += 1;
  const { shipment, ...rest } = over;
  return {
    shipment: {
      id: `0193a000-0000-7000-8000-${String(n).padStart(12, "0")}`,
      reference: `BOL-${n}`,
      vehicle_location_id: "veh-1",
      origin_location_id: null,
      origin_lat: 30.3,
      origin_lon: -101.2,
      destination_site_id: "site-1",
      planned_departure_at: "2026-11-22T08:00:00Z",
      planned_arrival_at: "2026-11-22T12:00:00Z",
      departed_at: "2026-11-22T08:05:00Z",
      arrived_at: null,
      status: "in_transit",
      geofence_m: 500,
      attrs: {},
      scenario: null,
      created_at: "2026-11-22T07:00:00Z",
      updated_at: "2026-11-22T09:00:00Z",
      ...shipment,
    },
    vehicle_code: "TRK-01",
    vehicle_name: "Flatbed 01",
    destination: { site_id: "site-1", code: "SITE-CT", name: "Crane Tank", lat: 30.29, lon: -100.5 },
    last_fix: { lat: 30.29, lon: -100.88, speed_mps: 22, heading_deg: 90, occurred_at: "2026-11-22T09:50:00Z" },
    fix_count: 3,
    eta: { eta: "2026-11-22T12:30:00Z", method: "gps_pace", remaining_km: 36.6, total_km: 67.4, progress: 0.457, pace_kmh: 18.5, at_destination: false, late_by_s: 1800 },
    units: [{ serial_id: "s-1", serial_no: "P3-0007", status: "in_transit", shipped_at: "2026-11-22T07:30:00Z" }],
    ...rest,
  };
}

export const TRAIL: TrackPoint[] = [
  { lat: 30.3, lon: -101.1, speed_mps: 20, heading_deg: 90, occurred_at: "2026-11-22T08:30:00Z" },
  { lat: 30.3, lon: -101.0, speed_mps: 21, heading_deg: 90, occurred_at: "2026-11-22T09:10:00Z" },
  { lat: 30.29, lon: -100.88, speed_mps: 22, heading_deg: 90, occurred_at: "2026-11-22T09:50:00Z" },
];
