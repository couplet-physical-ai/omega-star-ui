// The shape of GET /serials/{id}/journey and GET /journeys (Omegastar PR #21, #54, the human-UX pass).
// Fields added later are optional so older servers and fixtures still type-check.

import type { ShipmentTracking } from "../../transit/model";

/** event: `at` is when it happened (the producer's or the simulation's clock); recorded: only Omega Star's record time is known. */
export type Clock = "event" | "recorded" | string;

export interface CrewMember {
  name: string;
  kind: string;
  seconds?: number | null;
  started_at?: string | null;
  ended_at?: string | null;
}
export interface BomFill {
  kind: "serial" | "lot" | string;
  id?: string;
  code: string;
  qty?: number;
  at: string;
  by: string | null;
}
export interface BomLine {
  level: number;
  parent_serial_no: string;
  parent_part_number?: string;
  find_number: string;
  part_id?: string;
  part_number: string;
  part_name: string;
  uom: string;
  qty_expected: number;
  qty_filled: number;
  state: "filled" | "partial" | "missing" | "unplanned" | string;
  fills: BomFill[];
}
export interface JourneyWorker {
  name: string;
  kind: string;
  steps: string[];
  stations: string[];
  serials: string[];
  first_at: string | null;
  last_at: string | null;
  total_s: number;
}
export interface JourneyTest {
  serial_no: string;
  step_code: string | null;
  name: string;
  value: number | null;
  unit: string | null;
  lower_limit: number | null;
  upper_limit: number | null;
  pass: boolean | null;
  source: string;
  at: string;
  recorded_at?: string;
}
export interface TimelineEvent {
  at: string;
  end_at: string | null;
  duration_s: number | null;
  kind: string;
  section: string;
  serial_no: string | null;
  title: string;
  detail: string;
  by: string | null;
  recorded_at?: string | null;
  clock?: Clock;
}
export interface JourneyMove {
  kind: string;
  from: string | null;
  to: string | null;
  to_kind?: string | null;
  reference: string | null;
  by: string | null;
  at: string;
  valid_to?: string | null;
  recorded_at?: string | null;
}
export interface DeploySite {
  id?: string;
  code: string;
  name: string;
  address?: string;
  lat: number | null;
  lon: number | null;
  status: string;
}
export interface DeployCable {
  id?: string;
  code: string;
  from_slot: string;
  from_port: string;
  to_slot: string;
  to_port: string;
  cable_class: string;
  cable_part?: string | null;
  length_m: number;
  status: string;
  source_status?: string;
  lot_code?: string | null;
  by?: string | null;
  updated_at?: string;
}
export interface DeployProvisioning {
  id?: string;
  status: string;
  protocol: string;
  endpoint: string;
  module_id: number | null;
  nameplate_kw: number | null;
  ems_system_id: string | null;
  last_result?: { enrolled_at?: string } | null;
  updated_at?: string;
}
export interface CheckItem {
  code?: string;
  title?: string;
  status?: string;
  by?: string;
  at?: string;
  note?: string;
}
export interface DeployCommissioning {
  id?: string;
  status: string;
  slot_code?: string | null;
  ems_system_id?: string | null;
  checklist: unknown;
  created_at?: string;
  completed_at: string | null;
}
export interface DeployScan {
  id?: string;
  kind: string;
  payload: string;
  location: string | null;
  lat: number | null;
  lon: number | null;
  accuracy_m: number | null;
  truck: string | null;
  eta: string | null;
  note: string | null;
  meta?: Record<string, unknown>;
  by: string | null;
  at: string;
  recorded_at?: string;
}
export interface DeployEmsLink {
  id?: string;
  ems_site_id: string;
  ems_system_id: string;
  active: boolean;
  by?: string | null;
  created_at?: string;
}
export interface Deployment {
  site: DeploySite | null;
  slot_path: { id?: string; code: string; name?: string; kind?: string }[];
  installs: { id?: string; site_code?: string; slot_code: string; slot_name?: string; from: string; until: string | null; by: string | null; note?: string }[];
  logistics: JourneyMove[];
  cables: DeployCable[];
  provisionings: DeployProvisioning[];
  commissionings: DeployCommissioning[];
  scans: DeployScan[];
  ems_links: DeployEmsLink[];
  qr: string | null;
  position: [number, number] | null;
}
export interface JourneyStage {
  key: string;
  label: string;
  section: "manufacturing" | "deployment" | string;
  state: "done" | "current" | "pending" | string;
  at: string | null;
  detail: string;
  /** A dated record proves it; false when only the unit's later status implies it (absent on older servers). */
  evidenced?: boolean;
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
  position?: string | null;
  installed_at: string | null;
}
export interface JourneyStep {
  step_id?: string;
  serial_no: string;
  step_code: string;
  station: string | null;
  performed_by: string | null;
  actor: string | null;
  occurred_at: string;
  started_at?: string | null;
  duration_s?: number | null;
  recorded_at?: string;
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
  first_scan_at?: string | null;
  last_scan_at?: string | null;
  last_scan_location: string | null;
  consumed_into: string;
  consumed_at: string;
}
export interface JourneyStatus {
  serial_no: string;
  status: string;
  note: string | null;
  by?: string | null;
  at: string;
  recorded_at?: string;
  clock?: Clock;
}
export interface Transit {
  since: string | null;
  vehicle: string | null;
  reference: string | null;
  source: string;
  /** The shipment's last fix and ETA (Omegastar #54); absent on older servers. */
  tracking?: ShipmentTracking | null;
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
  /** The unit or its part is flagged simulated (server); older servers leave it out. */
  simulated?: boolean;
  scenario?: string | null;
  /** Its facts are dated on a simulation's clock, not when Omega Star recorded them. */
  sim_clock?: boolean;
  in_transit: Transit | null;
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
  /**
   * (client) Units built for this one's BOM lines but not fitted into it yet ("LIVE4-P3-SIM-0001-LENS-1"),
   * found by part and serial-number prefix; only looked up for a unit whose build hasn't started.
   */
  loose?: LooseUnit[];
}

export interface LooseUnit {
  serial_id: string;
  serial_no: string;
  status: string;
  part_id: string;
  part_name: string;
}

/** GET /journeys: one top-level P3 in the picker. */
export interface JourneyUnitRow {
  serial_id: string;
  serial_no: string;
  part_number: string;
  part_name: string;
  status: string;
  journey_status: string;
  simulated: boolean;
  scenario: string | null;
  site_id: string | null;
  site_code: string | null;
  site_name: string | null;
  slot_code: string | null;
  place: string | null;
  last_at: string | null;
}
export interface JourneyUnitPage {
  items: JourneyUnitRow[];
  next_cursor: string | null;
  counts: { status: string; count: number }[];
  total: number;
}
