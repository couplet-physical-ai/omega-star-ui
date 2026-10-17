// The truck carrying this unit, in words: when it arrives and how that was worked out, how far it has
// come, when and how fast it was last seen, and a way into Transit. Built on Transit's trip helpers
// (pages/transit/model.ts) so the journey and the Transit page say the same thing the same way.

import { useEffect, useState } from "react";
import { cellTime } from "../../../ui/human";
import {
  duration, etaRelative, fastClock, isSimulated, km, lateWords, MAX_TRUCK_KMH, methodPhrase, relative, tripSeconds, truckKmh,
  type ShipmentTracking,
} from "../../transit/model";
import { Progress } from "../../transit/parts";
import { siteWords } from "./words";

function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** "Arrives in about 2 h 25 min (Nov 22, 12:30)", "Arrived Nov 22, 12:31 · the trip took 4 h 26 min". */
export function arrivalWords(t: ShipmentTracking, now: number): string {
  const s = t.shipment;
  const sim = isSimulated(s);
  if (s.status === "arrived") {
    const took = tripSeconds(t);
    return [`Arrived ${cellTime(s.arrived_at ?? t.eta.eta)}`, took != null && `the trip took ${duration(took)}${sim ? " (simulated clock)" : ""}`].filter(Boolean).join(" · ");
  }
  if (s.status === "cancelled") return "This shipment was cancelled";
  if (!t.eta.eta) return "No arrival estimate yet";
  const rel = sim ? etaRelative(t, now) : relative(t.eta.eta, now);
  if (rel === "now") return "Arriving now";
  if (rel && rel.startsWith("in ")) return `Arrives ${rel.replace(/^in /, "in about ")} (${cellTime(t.eta.eta)})`;
  return `Arrives ${cellTime(t.eta.eta)}${rel ? ` (${rel})` : ""}`;
}

/** How far along: "36.6 km to go of 67.4 km to Crane Tank", or inside the site's fence. */
export function distanceWords(t: ShipmentTracking): string {
  const e = t.eta;
  const site = t.destination ? siteWords(t.destination.code, t.destination.name) : "";
  const to = site ? ` to ${site}` : "";
  if (e.at_destination) return `Inside ${site || "the site"}'s fence`;
  if (e.remaining_km != null) return `${km(e.remaining_km)} to go${e.total_km != null ? ` of ${km(e.total_km)}` : ""}${to}`;
  return e.total_km != null ? `${km(e.total_km)} trip${to}` : to.trim();
}

/** "Last seen Nov 22, 09:50 at 79 km/h"; a simulator's sped-up clock never reads as a truck's speed. */
export function seenWords(t: ShipmentTracking, now: number): string {
  const fix = t.last_fix;
  if (!fix) return "No GPS fix yet";
  const sim = isSimulated(t.shipment);
  const age = sim ? "" : relative(fix.occurred_at, now);
  const v = truckKmh(fix);
  const speed = v != null ? ` at ${Math.round(v)} km/h` : fastClock(t) ? " (the simulator runs its clock fast)" : "";
  const pace = t.eta.pace_kmh != null && t.eta.pace_kmh <= MAX_TRUCK_KMH ? `averaging ${Math.round(t.eta.pace_kmh)} km/h` : "";
  return [`Last seen ${cellTime(fix.occurred_at)}${age && age !== "now" ? ` (${age})` : ""}${speed}`, pace].filter(Boolean).join(" · ");
}

export function TripCard({ t, onOpen }: { t: ShipmentTracking; onOpen?(shipmentId: string): void }) {
  const now = useMinute();
  const late = lateWords(t.eta.late_by_s);
  const moving = t.shipment.status === "in_transit";
  return (
    <div className="jr-track" aria-label="Tracking">
      <p className="jr-track-when">
        <strong>{arrivalWords(t, now)}</strong>
        {late && <span className={`tr-late ${late.tone}`}>{late.text}</span>}
      </p>
      {moving && (
        <div className="jr-track-head">
          <Progress eta={t.eta} />
          <span className="muted">{distanceWords(t)}</span>
        </div>
      )}
      <p className="jr-track-meta">
        {seenWords(t, now)}
        {t.eta.eta && moving ? ` · arrival worked out from ${methodPhrase(t.eta.method)}` : ""}
      </p>
      {onOpen && (
        <div className="jr-track-actions">
          <button type="button" className="btn ghost" onClick={() => onOpen(t.shipment.id)}>Open in Transit</button>
        </div>
      )}
    </div>
  );
}
