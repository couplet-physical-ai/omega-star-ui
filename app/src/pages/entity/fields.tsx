// Per-type fact overrides: values that need more than a column (chips, names, combined numbers).
// The Record page's facts are the row's own columns (frame/facts.tsx) with these laid over them.

import { mirror, type Commissioning, type Fault, type InstalledAsset, type Location, type Lot, type Ncr, type Part, type PartRevision, type Person, type Row, type Serial, type Site, type WorkOrder } from "../../omega/data";
import { Code, quantity, type Fact } from "../../ui/human";
import { isEntityType, words, type EntityType } from "./kinds";
import type { RawConnection } from "../wiring/data";
import { EntityChip, qty, StatusPill, when, type Field } from "./parts";

/** "CODE · Name" of a functional location or station from the mirror. */
export const named = (type: "functional_locations" | "stations", id: string | null | undefined) => {
  const r = mirror.row(type, id ?? null) as { code?: string; name?: string } | null;
  return r ? [r.name, r.code].filter(Boolean).join(" · ") : null;
};

type Over = (r: never) => Fact[];
const fact = (key: string, value: Fact["value"], extra: Partial<Fact> = {}): Fact => ({ key, value, ...extra });
const code = (v: string | null | undefined) => (v ? <Code value={v} /> : null);

const lot = (r: Lot): Fact[] => [
  fact("qty_received", quantity(r.qty_received, unitOfPart(r.part_id))),
  fact("supplier_lot", code(r.supplier_lot)),
  fact("netsuite_po_ref", code(r.netsuite_po_ref)),
];
const site = (r: Site): Fact[] => [
  fact("ems_site_id", code(r.ems_site_id)),
  fact("coordinates", r.lat != null && r.lon != null ? `${r.lat.toFixed(4)}, ${r.lon.toFixed(4)}` : null, { label: "Coordinates", tier: "details" }),
  fact("lat", null), fact("lon", null),
];
const installed = (r: InstalledAsset): Fact[] => [
  fact("functional_location_id", named("functional_locations", r.functional_location_id), { label: "Position", tier: "core" }),
  fact("valid_from", r.valid_from, { label: "Installed", tier: "core" }),
  fact("valid_to", r.valid_to, { label: "Removed", tier: "core" }),
];
const ncr = (r: Ncr): Fact[] => [
  fact("disposition_note", r.disposition_note, { label: "Disposition note", tier: "secondary" }),
];
const fault = (r: Fault): Fact[] => [
  fact("ems_event_ref", code(r.ems_event_ref)),
  fact("photo_blob_ids", r.photo_blob_ids?.length ? `${r.photo_blob_ids.length} ${r.photo_blob_ids.length === 1 ? "photo" : "photos"}` : null, { label: "Photos" }),
];
const workOrder = (r: WorkOrder): Fact[] => [fact("station_id", named("stations", r.station_id), { label: "Station" })];
const commissioning = (r: Commissioning): Fact[] => [
  fact("functional_location_id", named("functional_locations", r.functional_location_id), { label: "Position", tier: "core" }),
  fact("checklist", r.checklist?.length ? `${r.checklist.filter((c) => c.status === "pass").length} of ${r.checklist.length} passed` : null, { label: "Checks", tier: "core" }),
];
const connection = (r: RawConnection): Fact[] => [
  fact("from_functional_location_id", named("functional_locations", r.from_functional_location_id), { label: "From", tier: "core" }),
  fact("to_functional_location_id", named("functional_locations", r.to_functional_location_id), { label: "To", tier: "core" }),
  fact("length_m", r.length_m != null ? `${r.length_m} m${r.source_status ? ` (${words(r.source_status).toLowerCase()})` : ""}` : null, { label: "Length", tier: "core" }),
  fact("test_blob_id", r.test_blob_id ? "Attached" : null, { label: "Test evidence" }),
];
const document = (r: Row & { entity_type?: string; entity_id?: string }): Fact[] => [
  fact("entity_id", isEntityType(r.entity_type) && r.entity_id ? <EntityChip type={r.entity_type} id={r.entity_id} /> : null, { label: "About", tier: "core" }),
  fact("entity_type", null),
];

const OVERRIDES: Partial<Record<EntityType, Over>> = {
  lot, site, installed_asset: installed, ncr, fault, work_order: workOrder, commissioning, connection, document,
} as Partial<Record<EntityType, Over>>;

/** The type's hand-made facts (keyed; a null value hides that column). */
export const typeFacts = (type: EntityType, row: Row): Fact[] => (OVERRIDES[type] as ((r: Row) => Fact[]) | undefined)?.(row) ?? [];

/** The unit a part is counted in (attrs.uom / unit), when it says. */
export function unitOfPart(partId: string | null | undefined): string | undefined {
  const a = (mirror.row("parts", partId ?? null) as Part | null)?.attrs ?? {};
  const u = a.uom ?? a.unit ?? a.unit_of_measure;
  return typeof u === "string" && u && u.toLowerCase() !== "each" && u.toLowerCase() !== "ea" ? u : undefined;
}

// Legacy two-column list (scenes, replay): label/value tuples, kept for callers outside the Record page.
const revChip = (id: string | null) => <EntityChip type="part_revision" id={id} />;
const legacy: Partial<Record<EntityType, (r: never) => Field[]>> = {
  part: (r: Part) => [["Class", words(r.part_class)], ["Trace level", words(r.trace_level)], ["NetSuite item", r.netsuite_item_id]],
  part_revision: (r: PartRevision) => [["Part", <EntityChip type="part" id={r.part_id} />], ["Revision", r.rev], ["Released", when(r.released_at)], ["Notes", r.notes]],
  serial: (r: Serial) => [["Part", <EntityChip type="part" id={r.part_id} />], ["Revision", revChip(r.part_revision_id)], ["Lot", <EntityChip type="lot" id={r.lot_id} />], ["Firmware", r.firmware]],
  lot: (r: Lot) => [["Part", <EntityChip type="part" id={r.part_id} />], ["Supplier", r.supplier], ["Received", r.received_at ? `${qty(r.qty_received)} on ${when(r.received_at)}` : null]],
  location: (r: Location) => [["Kind", words(r.kind)], ["Inside", <EntityChip type="location" id={r.parent_id} />]],
  person: (r: Person) => [["Email", r.email], ["Department", r.department]],
  ncr: (r: Ncr) => [["Severity", <StatusPill status={r.severity} />], ["Serial", <EntityChip type="serial" id={r.serial_id} />]],
};
export const fieldsOf = (type: EntityType, row: Row): Field[] => (legacy[type] as ((r: Row) => Field[]) | undefined)?.(row) ?? [];

/** Long text shown under the fields (NCR and fault descriptions). */
export const longText = (row: Row): string => {
  const d = (row as { description?: unknown }).description;
  return typeof d === "string" ? d : "";
};
