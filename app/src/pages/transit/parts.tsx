// Small pieces the Transit page and the journey's in-transit card share: the ETA method badge, the
// progress bar, the late/early line and the simulated/scenario labels.

import { utc } from "../entity/JourneySections";
import {
  etaRelative, isSimulated, km, lateness, methodInfo, percent, type Estimate, type Shipment, type ShipmentTracking,
} from "./model";
import "./transit.css";

export function MethodBadge({ method }: { method: string }) {
  const m = methodInfo(method);
  return <span className={`tr-badge ${m.tone}${m.gps ? " gps" : ""}`} title={m.hint}>{m.label}</span>;
}

export function Progress({ eta }: { eta: Estimate }) {
  const p = percent(eta.progress);
  if (p == null) return <span className="muted">—</span>;
  return (
    <span className="tr-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} aria-label="Distance covered" title={`${km(eta.remaining_km)} to go of ${km(eta.total_km)}`}>
      <i style={{ width: `${p}%` }} />
      <b>{p}%</b>
    </span>
  );
}

export function Late({ s }: { s: number | null | undefined }) {
  const l = lateness(s);
  return l ? <span className={`tr-late ${l.tone}`}>{l.text}</span> : <span className="muted" title="No planned arrival to compare with">—</span>;
}

/** Simulated data says so, and names its scenario. */
export function SimTags({ s }: { s: Pick<Shipment, "attrs" | "scenario"> }) {
  return (
    <>
      {isSimulated(s) && <span className="pill warn tr-sim" title="Made by the deployment simulator: not a real truck; its clock runs fast.">simulated</span>}
      {s.scenario && <span className="pill tr-scenario mono" title="Scenario">{s.scenario}</span>}
    </>
  );
}

/** ETA as "Nov 22, 14:05:00 UTC" with its relative form under it. */
export function EtaCell({ t, now }: { t: ShipmentTracking; now: number }) {
  if (!t.eta.eta) return <span className="muted">{t.eta.method === "cancelled" ? "—" : "no ETA"}</span>;
  const rel = etaRelative(t, now);
  return (
    <span className="tr-eta">
      <span>{utc(t.eta.eta)}</span>
      {rel && <span className="muted">{rel}</span>}
    </span>
  );
}
