// Made-up rows for "Continue without data": only shown signed out, always labelled "Sample".
// Dates are relative to `now` so the board and the timeline always have something current.

import type { Commissioning, EmsLink, Fault, FunctionalLocation, InstalledAsset, Ncr, Site } from "../../omega/data";
import type { OpsInput } from "./board";
import type { LinkRow, TuesdayItem } from "./tuesday";

const DAY = 86_400_000;
const STAMP = { created_at: "", updated_at: "" };
const WHO = { person_id: null, agent_id: null };

export interface SampleInput extends OpsInput {
  emsLinks: readonly EmsLink[];
  fls: readonly FunctionalLocation[];
}

const iso = (now: number, days: number) => new Date(now + days * DAY).toISOString();
const day = (now: number, days: number) => iso(now, days).slice(0, 10);

function site(id: string, code: string, name: string, status: Site["status"]): Site {
  return { id, code, name, status, ems_site_id: null, address: "", lat: null, lon: null, ...STAMP };
}

function fault(id: string, siteId: string, code: string, sev: Fault["severity"], status: Fault["status"], title: string, at: string): Fault {
  return {
    ...STAMP, ...WHO, id, serial_id: null, site_id: siteId, functional_location_id: null, source: "robot", severity: sev, code,
    title, description: "", photo_blob_ids: [], ems_event_ref: null, status, acknowledged_at: null, closed_at: null, occurred_at: at, recorded_at: at,
  };
}

function link(id: string, entity: [string, string], item: Partial<TuesdayItem> & { id: number; title: string }): LinkRow {
  const snapshot: TuesdayItem = {
    kind: "node", status: "not_started", owner_email: null, start_date: null, end_date: null, board: "Site O&M (sample)",
    url: null, updated_at: null, state: "ok", ...item,
  };
  return { id, entity_type: entity[0], entity_id: entity[1], object_type: "node", object_id: item.id, relation: "tracks", active: true, snapshot, updated_at: "" };
}

export function sampleInput(now: number = Date.now()): SampleInput {
  const a = "sample-site-a";
  const b = "sample-site-b";
  const ncr: Ncr = {
    ...STAMP, ...WHO, created_at: iso(now, -6), id: "sample-ncr-1", ncr_number: "NCR-SAMPLE-1", title: "Lens from a suspect lot cracked in service",
    description: "", serial_id: null, lot_id: null, part_revision_id: null, fault_id: "sample-fault-1", site_id: a, severity: "major",
    status: "review", disposition: null, disposition_note: "", record_blob_ids: [], closed_at: null,
  };
  const installed: InstalledAsset = {
    ...WHO, id: "sample-ia-1", functional_location_id: "sample-fl-1", site_id: a, serial_id: "sample-serial-1", valid_from: iso(now, -40), valid_to: null, note: "", recorded_at: iso(now, -40),
  };
  const comm: Commissioning = {
    ...STAMP, created_at: iso(now, -35), id: "sample-comm-1", serial_id: "sample-serial-1", site_id: a, functional_location_id: "sample-fl-1", ems_link_id: "sample-ems-1",
    checklist: [], status: "complete", completed_at: iso(now, -28),
  };
  const ems: EmsLink = { ...STAMP, ...WHO, created_at: iso(now, -27), id: "sample-ems-1", serial_id: "sample-serial-1", ems_site_id: "sample", ems_system_id: "p3-01", tag_map: {}, active: true };
  return {
    sites: [site(a, "SAMPLE-A", "Sample site A", "operating"), site(b, "SAMPLE-B", "Sample site B", "constructing")],
    faults: [
      fault("sample-fault-1", a, "LENS-CRACK", "major", "acknowledged", "Cracked lens on a hive (sample)", iso(now, -7)),
      fault("sample-fault-2", a, "SOIL-HIGH", "minor", "open", "Soiling above threshold on row 3 (sample)", iso(now, -2)),
      fault("sample-fault-3", b, "PCU-TRIP", "critical", "open", "PCU trip during first energisation (sample)", iso(now, -1)),
    ],
    ncrs: [ncr],
    installed: [installed],
    commissionings: [comm],
    emsLinks: [ems],
    fls: [{ ...STAMP, id: "sample-fl-1", site_id: a, code: "P3-01", name: "Sample pad 1", kind: "pad", parent_id: null }],
    links: [
      link("sample-link-1", ["site", a], { id: 1, title: "Hive lens cleaning (sample)", end_date: day(now, 3) }),
      link("sample-link-2", ["site", a], { id: 2, title: "Monthly receiver inspection (sample)", end_date: day(now, -2), status: "in_progress" }),
      link("sample-link-3", ["site", b], { id: 3, title: "Mechanical completion (sample)", start_date: day(now, -10), end_date: day(now, 20), status: "in_progress" }),
      link("sample-link-4", ["site", b], { id: 4, title: "Commissioning window (sample)", start_date: day(now, 25), end_date: day(now, 60) }),
      link("sample-link-5", ["ncr", "sample-ncr-1"], { id: 5, title: "Replace the lens and check the lot (sample)", end_date: day(now, 5), board: "Quality (sample)" }),
    ],
    people: [],
    agents: [],
  };
}
