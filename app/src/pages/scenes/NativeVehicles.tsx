import { Code, SimBadge, Status, When } from "../../ui/human";
import type { NativeVehicle, NativeVehicleEvent, SiteVehicles, VehicleStatus } from "./vehicleRecords";
import { robotName } from "./words";

const LABEL: Record<VehicleStatus, string> = { available: "Available", in_use: "In use", retired: "Retired" };
const PURPOSE: Record<string, string> = { survey: "Survey run", delivery: "Delivery", inspection: "Inspection" };
const purpose = (p: string | null) => (p ? PURPOSE[p] ?? p.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase()) : "");

/** Omega Star's own vehicle records for the site: one row per vehicle, simulated said once. */
export function NativeVehicles({ found, simulated }: { found: SiteVehicles; /** The section already says Simulated. */ simulated?: boolean }) {
  if (!found.supported) return <p className="muted" role="status">This Omega Star doesn't keep vehicle records yet.</p>;
  if (found.vehicles.length === 0) return <p className="muted">No vehicles are recorded at this site.</p>;
  const mixed = !simulated && found.vehicles.some((v) => v.simulated);
  return <>
    <ul className="survey-vehicles" aria-label="Vehicles at this site">
      {found.vehicles.map((v) => <VehicleRow key={v.id} vehicle={v} badge={mixed && v.simulated} events={found.events.filter((e) => e.vehicleId === v.id)} />)}
    </ul>
    {found.refused > 0 && <p className="muted survey-skip" role="status">{found.refused === 1 ? "1 vehicle record was" : `${found.refused} vehicle records were`} skipped: unreadable, or tied to another site.</p>}
  </>;
}

function VehicleRow({ vehicle, events, badge }: { vehicle: NativeVehicle; events: NativeVehicleEvent[]; badge: boolean }) {
  const name = robotName(vehicle.name, vehicle.kind);
  const last = events[0];
  return <li className="survey-vehicle" aria-label={name}>
    <span className="survey-vehicle-name">{name}{badge && <SimBadge scenario={vehicle.scenario} compact />}</span>
    <span aria-label={`Omega Star status of ${vehicle.code}`}><Status entity="vehicle" value={vehicle.status} label={LABEL[vehicle.status]} tone={vehicle.status === "in_use" ? "info" : "neutral"} /></span>
    <span className="survey-vehicle-since muted">since <When ts={vehicle.statusSince} /></span>
    <Code value={vehicle.code} className="survey-vehicle-code" />
    {last && (last.purpose || last.status !== vehicle.status) && <span className="survey-vehicle-last muted">Last: {LABEL[last.status]}{last.purpose ? ` · ${purpose(last.purpose)}` : ""} · <When ts={last.occurredAt} /></span>}
  </li>;
}
