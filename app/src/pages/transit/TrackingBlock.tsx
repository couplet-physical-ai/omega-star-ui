// The journey's `in_transit.tracking` block: the truck's last fix and the ETA Omegastar derives from
// it, with a way into the Transit page. Same shape as a fleet-board row, without the trail.

import { useEffect, useState } from "react";
import { utc } from "../entity/JourneySections";
import { destinationText, fixAge, km, methodInfo, type ShipmentTracking } from "./model";
import { EtaCell, Late, MethodBadge, Progress, SimTags } from "./parts";

function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function TrackingBlock({ t, onOpen }: { t: ShipmentTracking | null | undefined; onOpen?(shipmentId: string): void }) {
  const now = useMinute();
  if (t === undefined) return null;
  if (!t) return <p className="muted jr-track-none">GPS: no tracked shipment for this truck and bill of lading yet.</p>;
  const fix = t.last_fix;
  return (
    <div className="jr-track" aria-label="Tracking">
      <div className="jr-track-head">
        <strong>ETA</strong>
        <EtaCell t={t} now={now} />
        <MethodBadge method={t.eta.method} />
        <Late s={t.eta.late_by_s} />
        <SimTags s={t.shipment} />
      </div>
      <div className="jr-track-head">
        <span>→ {destinationText(t)}</span>
        <Progress eta={t.eta} />
        <span className="muted">{km(t.eta.remaining_km)} to go</span>
      </div>
      <div className="jr-track-head muted">
        <span>Last fix {fix ? `${fix.lat.toFixed(4)}, ${fix.lon.toFixed(4)} · ${utc(fix.occurred_at)} (${fixAge(t, now)})` : "none yet"}</span>
        <span>· {t.fix_count} fixes · ETA from {methodInfo(t.eta.method).hint.toLowerCase()}</span>
        {onOpen && <button type="button" className="btn ghost" onClick={() => onOpen(t.shipment.id)}>Open in Transit</button>}
      </div>
    </div>
  );
}
