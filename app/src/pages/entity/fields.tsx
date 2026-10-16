// Key fields per entity type: plain facts plus chips that open what the row points at.

import { mirror, type Commissioning, type Fault, type InstalledAsset, type Location, type Lot, type Ncr, type Part, type PartRevision, type Person, type Row, type Serial, type Site, type WorkOrder } from "../../omega/data";
import { words, type EntityType } from "./kinds";
import type { RawConnection } from "../wiring/data";
import { EntityChip, qty, StatusPill, when, type Field } from "./parts";

const named = (type: "functional_locations" | "stations", id: string | null) => {
  const r = mirror.row(type, id) as { code?: string; name?: string } | null;
  return r ? [r.code, r.name].filter(Boolean).join(" · ") : null;
};
const ACRONYMS = new Set(["coa", "po", "ems", "id", "ncr", "wo", "bom", "sku", "url", "pn", "sn", "fw"]);
const label = (k: string) => words(k.split("_").map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w)).join("_"));
const attrs = (a: Record<string, unknown> | undefined): Field[] => Object.entries(a ?? {}).slice(0, 8).map(([k, v]) => [label(k), typeof v === "string" ? v : JSON.stringify(v)]);
const revChip = (id: string | null) => <EntityChip type="part_revision" id={id} />;

const part = (r: Part): Field[] => [
  ["Class", words(r.part_class)], ["Trace level", words(r.trace_level)], ["NetSuite item", r.netsuite_item_id], ...attrs(r.attrs),
];
const partRevision = (r: PartRevision): Field[] => [
  ["Part", <EntityChip type="part" id={r.part_id} />], ["Revision", r.rev], ["Released", when(r.released_at)], ["Notes", r.notes],
];
const serial = (r: Serial): Field[] => [
  ["Part", <EntityChip type="part" id={r.part_id} />], ["Revision", revChip(r.part_revision_id)], ["Lot", <EntityChip type="lot" id={r.lot_id} />],
  ["Firmware", r.firmware], ["Updated", when(r.updated_at, true)], ...attrs(r.attrs),
];
const lot = (r: Lot): Field[] => [
  ["Part", <EntityChip type="part" id={r.part_id} />], ["Revision", revChip(r.part_revision_id)], ["Supplier", r.supplier], ["Supplier lot", r.supplier_lot],
  ["Received", r.received_at ? `${qty(r.qty_received)} on ${when(r.received_at)}` : null], ["NetSuite PO", r.netsuite_po_ref], ...attrs(r.attrs),
];
const site = (r: Site): Field[] => [
  ["Address", r.address], ["EMS site", r.ems_site_id && <span className="mono">{r.ems_site_id}</span>],
  ["Coordinates", r.lat != null && r.lon != null ? `${r.lat.toFixed(4)}, ${r.lon.toFixed(4)}` : null],
];
const installed = (r: InstalledAsset): Field[] => [
  ["Serial", <EntityChip type="serial" id={r.serial_id} />], ["Site", <EntityChip type="site" id={r.site_id} />],
  ["Position", named("functional_locations", r.functional_location_id)], ["Installed", when(r.valid_from, true)], ["Removed", when(r.valid_to, true)], ["Note", r.note],
];
const severity = (s: string | null) => <StatusPill status={s} />;
const ncr = (r: Ncr): Field[] => [
  ["Severity", severity(r.severity)], ["Disposition", r.disposition ? `${words(r.disposition)}${r.disposition_note ? ` — ${r.disposition_note}` : ""}` : null],
  ["Serial", <EntityChip type="serial" id={r.serial_id} />], ["Lot", <EntityChip type="lot" id={r.lot_id} />], ["Revision", revChip(r.part_revision_id)],
  ["Fault", <EntityChip type="fault" id={r.fault_id} />], ["Site", <EntityChip type="site" id={r.site_id} />], ["Opened", when(r.created_at, true)], ["Closed", when(r.closed_at, true)],
];
const fault = (r: Fault): Field[] => [
  ["Severity", severity(r.severity)], ["Source", words(r.source)], ["Serial", <EntityChip type="serial" id={r.serial_id} />], ["Site", <EntityChip type="site" id={r.site_id} />],
  ["Position", named("functional_locations", r.functional_location_id)], ["Occurred", when(r.occurred_at, true)], ["Acknowledged", when(r.acknowledged_at, true)],
  ["Closed", when(r.closed_at, true)], ["EMS event", r.ems_event_ref && <span className="mono">{r.ems_event_ref}</span>], ["Photos", r.photo_blob_ids?.length || null],
];
const workOrder = (r: WorkOrder): Field[] => [
  ["Revision", revChip(r.part_revision_id)], ["Serial", <EntityChip type="serial" id={r.serial_id} />], ["Station", named("stations", r.station_id)],
  ["Started", when(r.started_at, true)], ["Completed", when(r.completed_at, true)], ["Notes", r.notes],
];
const commissioning = (r: Commissioning): Field[] => [
  ["Serial", <EntityChip type="serial" id={r.serial_id} />], ["Site", <EntityChip type="site" id={r.site_id} />],
  ["Position", named("functional_locations", r.functional_location_id)], ["Checklist", `${r.checklist.filter((c) => c.status === "pass").length} of ${r.checklist.length} passed`],
  ["Completed", when(r.completed_at, true)],
];
const location = (r: Location): Field[] => [["Kind", words(r.kind)], ["Inside", <EntityChip type="location" id={r.parent_id} />]];
const person = (r: Person): Field[] => [["Email", r.email], ["Department", r.department], ["Source", words(r.source)], ["Active", r.active ? "Yes" : "No"]];

const connection = (r: RawConnection): Field[] => [
  ["Site", <EntityChip type="site" id={r.site_id} />], ["Cable part", <EntityChip type="part" id={r.cable_part_id} />],
  ["From", named("functional_locations", r.from_functional_location_id) ?? r.from_functional_location_id], ["From port", r.from_port],
  ["To", named("functional_locations", r.to_functional_location_id) ?? r.to_functional_location_id], ["To port", r.to_port],
  ["Length", `${r.length_m} m (${r.source_status})`], ["Lot", <EntityChip type="lot" id={r.lot_id} />],
  ["Test evidence blob", r.test_blob_id], ["Scenario", r.scenario], ["Updated", when(r.updated_at ?? null, true)],
];
const document = (r: Row & { entity_type?: string; entity_id?: string; blob_id?: string; created_at?: string }): Field[] => [
  ["Entity", r.entity_type], ["Site", r.entity_type === "site" ? <EntityChip type="site" id={r.entity_id} /> : r.entity_id],
  ["Blob", r.blob_id], ["Published", when(r.created_at ?? null, true)],
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const FIELDS: Record<EntityType, (r: any) => Field[]> = {
  part, part_revision: partRevision, serial, lot, site, installed_asset: installed, ncr, fault, work_order: workOrder, commissioning, location, person, connection, document,
};

export const fieldsOf = (type: EntityType, row: Row): Field[] => FIELDS[type](row);

/** Long text shown under the fields (NCR and fault descriptions). */
export const longText = (row: Row): string => {
  const d = (row as { description?: unknown }).description;
  return typeof d === "string" ? d : "";
};
