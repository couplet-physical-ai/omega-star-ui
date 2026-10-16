import type { NativeVehicle, NativeVehicleEvent, SiteVehicles, VehicleStatus } from "./nativeVehicles";

const LABEL: Record<VehicleStatus, string> = { available: "Available", in_use: "In use", retired: "Retired" };
const when = (iso: string) => iso.replace("T", " ").replace(/\.\d+/, "").replace(/(\+00:00|Z)$/, " UTC");

/** Status as Omegastar records it, beside (not instead of) the survey's recorded timeline. */
export function NativeVehicles({ found }: { found: SiteVehicles }) {
  if (!found.supported) return <p className="muted" role="status">This Omegastar has no vehicle records yet; showing recorded survey usage only.</p>;
  return <section className="survey-usage" aria-label="Omegastar vehicle status">
    <div className="survey-usage-head"><h3>Vehicles at this site</h3><span className="muted">Omegastar record</span></div>
    {found.vehicles.length === 0 ? <p className="muted">No vehicles recorded at this site in Omegastar.</p> :
      <ul className="survey-vehicles">{found.vehicles.map((v) => <VehicleRow key={v.id} vehicle={v}
        events={found.events.filter((e) => e.vehicleId === v.id)} />)}</ul>}
    {found.refused > 0 && <p className="scene-warning" role="status">{found.refused} vehicle record{found.refused === 1 ? "" : "s"} skipped (malformed or bound to another site).</p>}
    {found.vehicles.some((v) => v.simulated) && <p className="survey-caveat">Simulated vehicles: state replayed from the recorded survey run, not a physical fleet or telemetry feed.</p>}
  </section>;
}

function VehicleRow({ vehicle, events }: { vehicle: NativeVehicle; events: NativeVehicleEvent[] }) {
  return <li aria-label={`Vehicle ${vehicle.code}`}>
    <div className="survey-usage-head">
      <span><strong>{vehicle.name}</strong> <span className="muted">{vehicle.code} · {vehicle.kind}{vehicle.simulated ? " · simulated" : ""}</span></span>
      <span className={`survey-use-state ${vehicle.status === "in_use" ? "on" : ""}`} aria-label={`Omegastar status of ${vehicle.code}`}>{LABEL[vehicle.status]}</span>
    </div>
    <p className="muted">Since <time dateTime={vehicle.statusSince}>{when(vehicle.statusSince)}</time></p>
    {events.length > 0 && <ol className="survey-events">{events.slice(0, 6).map((e) => <li key={e.id}>
      <strong>{LABEL[e.status]}</strong><span>{e.purpose ?? ""}</span>
      <time dateTime={e.occurredAt}>{when(e.occurredAt)}</time>
    </li>)}</ol>}
  </li>;
}
