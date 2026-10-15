// Row builders for the O&M board and timeline tests (not a test file itself).

import type { Fault, InstalledAsset, Ncr, Person, Site } from "../../omega/data";
import type { LinkRow, TuesdayItem } from "./tuesday";

export const NOW = Date.parse("2026-10-15T12:00:00Z");
export const DAY = 86_400_000;
export const at = (days: number) => new Date(NOW + days * DAY).toISOString();
export const STAMP = { created_at: at(-1), updated_at: at(-1) };

export const site = (id: string, code: string): Site => ({ id, code, name: code, status: "operating", ems_site_id: null, address: "", lat: null, lon: null, ...STAMP });
export const fault = (id: string, p: Partial<Fault> = {}): Fault => ({
  ...STAMP, person_id: null, agent_id: null, id, serial_id: null, site_id: "s1", functional_location_id: null, source: "ems", severity: "minor",
  code: `F-${id}`, title: `Fault ${id}`, description: "", photo_blob_ids: [], ems_event_ref: null, status: "open", acknowledged_at: null,
  closed_at: null, occurred_at: at(-3), recorded_at: at(-3), ...p,
});
export const ncr = (id: string, p: Partial<Ncr> = {}): Ncr => ({
  ...STAMP, person_id: null, agent_id: null, id, ncr_number: `NCR-${id}`, title: `NCR ${id}`, description: "", serial_id: null, lot_id: null,
  part_revision_id: null, fault_id: null, site_id: "s1", severity: "major", status: "open", disposition: null, disposition_note: "",
  record_blob_ids: [], closed_at: null, ...p,
});
export const item = (id: number, p: Partial<TuesdayItem> = {}): TuesdayItem => ({
  kind: "node", id, title: `Item ${id}`, status: "not_started", owner_email: null, start_date: null, end_date: null, board: "O&M",
  url: `https://tuesday.test/s/x/nodes/${id}`, updated_at: at(-1), state: "ok", ...p,
});
export const link = (id: string, type: string, entity: string, it: TuesdayItem, p: Partial<LinkRow> = {}): LinkRow => ({
  id, entity_type: type, entity_id: entity, object_type: it.kind, object_id: it.id, relation: "tracks", active: true, snapshot: it, updated_at: at(-1), ...p,
});
export const installed = (serial: string, siteId: string, valid_to: string | null = null): InstalledAsset => ({
  person_id: null, agent_id: null, id: `ia-${serial}-${siteId}`, functional_location_id: "fl", site_id: siteId, serial_id: serial,
  valid_from: at(-30), valid_to, note: "", recorded_at: at(-30),
});

export const ada: Person = { ...STAMP, id: "p-ada", email: "ada@exowatt.com", name: "Ada Lovelace", bingo_id: null, department: null, active: true, source: "seed", synced_at: null };
