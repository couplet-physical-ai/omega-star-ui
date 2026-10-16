// A P3's journey from GET /serials/{id}/journey (Omegastar PR #21): raw lots → sub-assemblies →
// black box → P3 + lens panels → shipped → in transit → deployment site → operating. Read-only.

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "../../omega/data";
import { TrackingBlock } from "../transit/TrackingBlock";
import type { ShipmentTracking } from "../transit/model";
import { EntityChip, Section, StatusPill, useEntityNav } from "./parts";
import {
  BomSection, crewText, DeploymentSection, dur, PeopleSection, span, TestsSection, TimelineSection, utc,
  type BomLine, type CrewMember, type Deployment, type JourneyMove, type JourneyTest, type JourneyWorker, type TimelineEvent,
} from "./JourneySections";
import "./journey.css";

export interface JourneyStage {
  key: string;
  label: string;
  section: "manufacturing" | "deployment" | string;
  state: "done" | "current" | "pending" | string;
  at: string | null;
  detail: string;
}
export interface JourneyUnit {
  depth: number;
  serial_id: string;
  serial_no: string;
  part_number: string;
  part_name: string;
  status: string;
  role: "p3" | "black_box" | "lens_panel" | "subassembly" | string;
  parent_serial_no: string | null;
  installed_at: string | null;
}
export interface JourneyStep {
  serial_no: string;
  step_code: string;
  station: string | null;
  performed_by: string | null;
  actor: string | null;
  occurred_at: string;
  started_at?: string | null;
  duration_s?: number | null;
  result?: string;
  crew?: CrewMember[];
}
export interface JourneyMaterial {
  lot_id: string;
  lot_code: string;
  part_number: string;
  part_name: string;
  supplier: string | null;
  received_at: string | null;
  scans: number;
  last_scan_location: string | null;
  consumed_into: string;
  consumed_at: string;
}
export interface JourneyStatus {
  serial_no: string;
  status: string;
  note: string | null;
  at: string;
}
export interface Journey {
  serial_id: string;
  serial_no: string;
  part_number: string;
  part_name: string;
  status: string;
  journey_status: string;
  status_since: string | null;
  classification: string | null;
  /** `tracking`: the shipment's last fix and ETA (Omegastar #54); absent on older servers. */
  in_transit: { since: string | null; vehicle: string | null; reference: string | null; source: string; tracking?: ShipmentTracking | null } | null;
  stages: JourneyStage[];
  units: JourneyUnit[];
  steps: JourneyStep[];
  materials: JourneyMaterial[];
  status_changes: JourneyStatus[];
  moves?: JourneyMove[];
  bom?: BomLine[];
  people?: JourneyWorker[];
  tests?: JourneyTest[];
  deployment?: Deployment;
  timeline?: TimelineEvent[];
}

/** Any of these changing can move a stage, so the query refetches on their sync events. */
export const JOURNEY_TYPES = [
  "serials", "stock_moves", "genealogy_edges", "genealogy_events", "step_executions", "installed_assets", "scans", "lots",
  "provisionings", "commissionings", "ems_links",
];
/** Only a unit on the road follows GPS fixes, so other journeys don't refetch on every fix. */
export const JOURNEY_TRANSIT_TYPES = [...JOURNEY_TYPES, "shipments", "vehicle_positions", "sites"];

const ROLE_ORDER: Record<string, number> = { subassembly: 0, black_box: 1, lens_panel: 2, p3: 3 };
const ROLE_LABEL: Record<string, string> = { subassembly: "Sub-assembly", black_box: "Black box", lens_panel: "Lens panel", p3: "P3 final assembly" };

/** A server without the endpoint (or a proxy) can answer something else; render only a journey. */
export const isJourney = (d: unknown): d is Journey => Array.isArray((d as Journey | undefined)?.stages);

export function useJourney(serialId: string | null) {
  const [moving, setMoving] = useState(false);
  const types = moving ? JOURNEY_TRANSIT_TYPES : JOURNEY_TYPES;
  const q = useQuery<Journey>(serialId ? `/serials/${encodeURIComponent(serialId)}/journey` : null, undefined, { types, maxAgeMs: 5000 });
  const inTransit = isJourney(q.data) && !!q.data.in_transit;
  useEffect(() => setMoving(inTransit), [inTransit]);
  return q;
}

/** The nine stages as one rail; section 2 starts at "In transit". */
export function StageRail({ stages }: { stages: readonly JourneyStage[] }) {
  return (
    <ol className="jr-rail" aria-label="Journey stages">
      {stages.map((s) => (
        <li key={s.key} className={`jr-stage ${s.state} ${s.section}`} title={s.detail}>
          <span className="jr-node" aria-hidden>{s.state === "done" ? "✓" : ""}</span>
          <span className="jr-label">{s.label}</span>
          {s.at && <span className="jr-at">{utc(s.at)}</span>}
          {s.detail && <span className="jr-detail">{s.detail}</span>}
        </li>
      ))}
    </ol>
  );
}

function TransitCard({ j }: { j: Journey }) {
  const nav = useEntityNav();
  const t = j.in_transit;
  if (!t) return null;
  return (
    <div className="jr-transit" role="status">
      <span className="jr-live" aria-hidden /> <strong>In transit</strong>
      <span>since {utc(t.since)}</span>
      {t.vehicle && <span>· {t.vehicle}</span>}
      {t.reference && <span className="mono">· {t.reference}</span>}
      <span className="muted">· {t.source === "status" ? "status in_transit" : "ship move, not yet on site"}</span>
      <TrackingBlock t={t.tracking} onOpen={nav.openTransit} />
    </div>
  );
}

function who(s: JourneyStep) {
  if (s.crew?.length) return s.crew.map(crewText).join(", ");
  return s.actor || s.performed_by || "—";
}

/** A unit with no steps of its own still has a lifecycle: status changes, staging, the install into its parent. */
function Lifecycle({ u, j }: { u: JourneyUnit; j: Journey }) {
  const rows = (j.timeline ?? []).filter((e) => e.serial_no === u.serial_no && e.kind !== "step");
  if (!rows.length) return null;
  return (
    <ul className="jr-life">
      {rows.map((e, i) => (
        <li key={`${e.at}-${i}`}><span className="muted">{utc(e.at)}</span> {e.title}{e.by ? <span className="muted"> · by {e.by}</span> : null}{e.detail ? <span className="muted"> · {e.detail}</span> : null}</li>
      ))}
    </ul>
  );
}

/** Old factory data leaves lens panels `planned` though they are built in; say what the genealogy shows. */
function UnitStatus({ u, j }: { u: JourneyUnit; j: Journey }) {
  if (!["planned", "in_build"].includes(u.status) || !u.installed_at) return <StatusPill status={u.status} />;
  const fill = (j.bom ?? []).flatMap((l) => l.fills).find((f) => f.code === u.serial_no);
  return <span>installed in {u.parent_serial_no}{fill?.by ? ` by ${fill.by}` : ""} <span className="muted">(stored status {u.status})</span></span>;
}

function StepTable({ steps }: { steps: readonly JourneyStep[] }) {
  const total = steps.reduce((a, s) => a + (s.duration_s ?? 0), 0);
  return (
    <>
      <table className="table ent-table jr-table">
        <thead><tr><th>Step</th><th>Who</th><th>Station</th><th>Start → end</th><th>Duration</th><th>Result</th></tr></thead>
        <tbody>
          {steps.map((s, i) => (
            <tr key={`${s.step_code}-${i}`}>
              <td className="mono">{s.step_code}</td><td>{who(s)}</td><td className="mono">{s.station ?? "—"}</td>
              <td>{span(s.started_at, s.occurred_at)}</td><td>{dur(s.duration_s)}</td><td>{s.result ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">{steps.length} steps · {dur(total)} on steps</p>
    </>
  );
}

function UnitCard({ u, j }: { u: JourneyUnit; j: Journey }) {
  const mine = j.steps.filter((s) => s.serial_no === u.serial_no);
  const life = (j.timeline ?? []).some((e) => e.serial_no === u.serial_no && e.kind !== "step");
  return (
    <article className="jr-unit">
      <header>
        <span className="jr-role">{ROLE_LABEL[u.role] ?? u.role}</span>
        <EntityChip type="serial" id={u.serial_id} label={u.serial_no} />
        <UnitStatus u={u} j={j} />
      </header>
      {u.parent_serial_no && <div className="muted">into {u.parent_serial_no} · {utc(u.installed_at)}</div>}
      {mine.length ? <StepTable steps={mine} /> : null}
      <Lifecycle u={u} j={j} />
      {!mine.length && !life ? <p className="ent-empty">No build steps or lifecycle events recorded.</p> : null}
    </article>
  );
}

function Moves({ moves }: { moves: readonly JourneyMove[] }) {
  if (!moves.length) return <p className="ent-empty">Not shipped yet.</p>;
  return (
    <div className="ent-table-wrap">
      <table className="table ent-table jr-table">
        <thead><tr><th>When</th><th>Move</th><th>To</th><th>Reference (full bill of lading)</th><th>Until</th><th>By</th></tr></thead>
        <tbody>
          {moves.map((m, i) => (
            <tr key={`${m.at}-${i}`}><td>{utc(m.at)}</td><td className="jr-nowrap">{m.kind}</td><td className="mono">{m.to ?? ""}</td><td className="mono">{m.reference ?? ""}</td><td>{utc(m.valid_to)}</td><td>{m.by ?? ""}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Materials({ rows }: { rows: readonly JourneyMaterial[] }) {
  if (!rows.length) return <p className="ent-empty">No consumed lots recorded.</p>;
  return (
    <div className="ent-table-wrap">
      <table className="table ent-table">
        <thead><tr><th>Lot</th><th>Part</th><th>Received</th><th>Scans</th><th>Consumed into</th></tr></thead>
        <tbody>
          {rows.map((m) => (
            <tr key={`${m.lot_id}-${m.consumed_into}`}>
              <td><EntityChip type="lot" id={m.lot_id} label={m.lot_code} /></td>
              <td>{m.part_name} <span className="mono muted">{m.part_number}</span></td>
              <td>{utc(m.received_at)}</td>
              <td>{m.scans}{m.last_scan_location ? ` · ${m.last_scan_location}` : ""}</td>
              <td><span className="mono">{m.consumed_into}</span> <span className="muted">{utc(m.consumed_at)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StatusHistory({ j }: { j: Journey }) {
  const rows = j.status_changes.filter((s) => s.serial_no === j.serial_no).reverse();
  if (!rows.length) return null;
  return (
    <ol className="jr-history">
      {rows.map((s, i) => (
        <li key={`${s.at}-${i}`}><StatusPill status={s.status} /> <span>{utc(s.at)}</span> <span className="muted">{s.note ?? ""}</span></li>
      ))}
    </ol>
  );
}

/** The whole journey: rail, transit banner, raw parts, BOM, built units, people, tests, moves, site, timeline. */
export function JourneyView({ j }: { j: Journey }) {
  const units = useMemo(
    () => [...j.units].sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) || a.serial_no.localeCompare(b.serial_no)),
    [j.units],
  );
  return (
    <div className="jr">
      <StageRail stages={j.stages} />
      <TransitCard j={j} />
      <Section title="Raw parts received & scanned" count={j.materials.length}><Materials rows={j.materials} /></Section>
      {j.bom ? <BomSection lines={j.bom} /> : null}
      <Section title="Built: sub-assemblies → black box → P3 + lens panels" count={units.length}>
        <div className="jr-units">{units.map((u) => <UnitCard key={u.serial_id} u={u} j={j} />)}</div>
      </Section>
      {j.people ? <PeopleSection people={j.people} /> : null}
      <TestsSection tests={j.tests ?? []} />
      {j.moves ? <Section title="Loaded & shipped → in transit" count={j.moves.length}><Moves moves={j.moves} /></Section> : null}
      <DeploymentSection d={j.deployment} status={j.journey_status} />
      {j.timeline ? <TimelineSection events={j.timeline} /> : null}
      <Section title="Status history"><StatusHistory j={j} /></Section>
    </div>
  );
}

/** The serial page's Journey section (rail + transit); silent when the server predates the endpoint. */
export function SerialJourney({ serialId }: { serialId: string }) {
  const q = useJourney(serialId);
  const j = isJourney(q.data) ? q.data : null;
  if (!j) return q.loading && !q.data ? <Section title="Journey"><div className="ent-loading" aria-busy="true" /></Section> : null;
  return (
    <Section title="Journey" aside={<StatusPill status={j.journey_status} />}>
      <div className="jr">
        <StageRail stages={j.stages} />
        <TransitCard j={j} />
      </div>
    </Section>
  );
}
