// The entity types os.entity opens: label, icon, where rows live (mirror or REST), and how
// each describes itself (code, title, status). One table, so adding a type is one entry.

import {
  Barcode, Boxes, Cable, FileText, ClipboardCheck, GitBranch, MapPin, Package, Building2, PlugZap, ShieldAlert, TriangleAlert, User, Wrench,
  type LucideIcon,
} from "lucide-react";
import { mirror, type MirrorType, type Row } from "../../omega/data";
import { displayName } from "../../ui/human";

export const ENTITY_TYPES = [
  "part", "part_revision", "serial", "lot", "site", "installed_asset", "ncr", "fault", "work_order", "commissioning", "location", "person", "connection", "document",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export const isEntityType = (t: unknown): t is EntityType => typeof t === "string" && (ENTITY_TYPES as readonly string[]).includes(t);

type AnyRow = Row & Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const rowOf = (type: MirrorType, id: unknown) => mirror.row(type, typeof id === "string" ? id : null) as AnyRow | null;
/** A name as people read it: no "(sim)" / "(simulated line)" tail (the Simulated badge says it once). */
const nm = (v: unknown) => {
  const s = str(v);
  return s ? displayName(s) || s : "";
};
const partName = (partId: unknown) => nm(rowOf("parts", partId)?.name);
const flCode = (r: AnyRow) => {
  const site = rowOf("sites", r.site_id);
  const fl = rowOf("functional_locations", r.functional_location_id);
  return [site?.code, fl?.code].filter(Boolean).join("/");
};

export interface EntityDef {
  label: string;
  plural: string;
  icon: LucideIcon;
  /** Mirrored type (rows render from the mirror), or null for query-only types. */
  mirror: MirrorType | null;
  /** REST collection segment: `/{segment}/{id}`. */
  segment: string;
  code(r: AnyRow): string;
  title(r: AnyRow): string;
  status(r: AnyRow): string | null;
}

const statusField = (r: AnyRow) => str(r.status) || null;

export const ENTITIES: Record<EntityType, EntityDef> = {
  connection: { label: "Cable run", plural: "Cable runs", icon: Cable, mirror: null, segment: "connections", code: (r) => str(r.code), title: (r) => nm(words(str(r.cable_class))), status: statusField },
  document: { label: "Document", plural: "Documents", icon: FileText, mirror: null, segment: "documents", code: (r) => str(r.title), title: (r) => str(r.entity_type), status: () => null },
  part: { label: "Part", plural: "Parts", icon: Package, mirror: "parts", segment: "parts", code: (r) => str(r.part_number), title: (r) => nm(r.name), status: () => null },
  part_revision: {
    label: "Revision", plural: "Revisions", icon: GitBranch, mirror: "part_revisions", segment: "part-revisions",
    code: (r) => `${str(rowOf("parts", r.part_id)?.part_number) || "Part"} rev ${str(r.rev)}`, title: (r) => partName(r.part_id), status: statusField,
  },
  serial: { label: "Serial", plural: "Serials", icon: Barcode, mirror: null, segment: "serials", code: (r) => str(r.serial_no), title: (r) => partName(r.part_id), status: statusField },
  lot: {
    label: "Lot", plural: "Lots", icon: Boxes, mirror: "lots", segment: "lots", code: (r) => str(r.lot_code),
    title: (r) => [partName(r.part_id), str(r.supplier)].filter(Boolean).join(" · "), status: statusField,
  },
  site: { label: "Site", plural: "Sites", icon: Building2, mirror: "sites", segment: "sites", code: (r) => str(r.code), title: (r) => nm(r.name), status: statusField },
  installed_asset: {
    label: "Installed asset", plural: "Installed assets", icon: PlugZap, mirror: "installed_assets", segment: "installed-assets",
    code: (r) => flCode(r) || "Installed asset", title: (r) => str(r.note), status: (r) => (r.valid_to ? "removed" : "installed"),
  },
  ncr: { label: "NCR", plural: "NCRs", icon: ShieldAlert, mirror: "ncrs", segment: "ncrs", code: (r) => str(r.ncr_number), title: (r) => str(r.title), status: statusField },
  fault: { label: "Fault", plural: "Faults", icon: TriangleAlert, mirror: "faults", segment: "faults", code: (r) => str(r.code) || "Fault", title: (r) => str(r.title), status: statusField },
  work_order: {
    label: "Work order", plural: "Work orders", icon: Wrench, mirror: "work_orders", segment: "work-orders", code: (r) => str(r.wo_number),
    title: (r) => str(r.notes) || partName(rowOf("part_revisions", r.part_revision_id)?.part_id), status: statusField,
  },
  commissioning: {
    label: "Commissioning", plural: "Commissionings", icon: ClipboardCheck, mirror: "commissionings", segment: "commissionings",
    code: (r) => flCode(r) || "Commissioning", title: () => "Commissioning", status: statusField,
  },
  location: { label: "Location", plural: "Locations", icon: MapPin, mirror: "locations", segment: "locations", code: (r) => str(r.code), title: (r) => nm(r.name), status: () => null },
  person: {
    label: "Person", plural: "People", icon: User, mirror: "people", segment: "people", code: (r) => str(r.name) || str(r.email), title: (r) => str(r.email),
    status: (r) => (r.active === false ? "inactive" : null),
  },
};

/** Search hit / resolve kinds that are not entity types map here (or are dropped). */
export const KIND_ALIASES: Record<string, EntityType | undefined> = { revision: "part_revision" };
export const entityTypeOf = (kind: string): EntityType | null => (isEntityType(kind) ? kind : (KIND_ALIASES[kind] ?? null));

export interface Described {
  code: string;
  title: string;
  status: string | null;
}

export function describe(type: EntityType, row: Row | null): Described {
  if (!row) return { code: "", title: "", status: null };
  const d = ENTITIES[type];
  const r = row as AnyRow;
  return { code: d.code(r), title: d.title(r), status: d.status(r) };
}

// Matches the glossary's tones (ui/human statusWord): an on-hold lot is a warning, not a failure;
// "expected" / "draft" / "consumed" are plain states, not warnings.
const TONES: Record<string, "ok" | "warn" | "bad"> = {
  released: "ok", operating: "ok", complete: "ok", built: "ok", tested: "ok", installed: "ok", shipped: "ok", closed: "ok", pass: "ok", done: "ok",
  open: "warn", in_progress: "warn", in_build: "warn", in_transit: "warn", in_deployment: "warn", constructing: "warn", commissioning: "warn", review: "warn", acknowledged: "warn",
  minor: "warn", major: "bad", quarantined: "warn", obsolete: "warn",
  scrapped: "bad", failed: "bad", fail: "bad", critical: "bad", returned: "bad", decommissioned: "bad", blocked: "bad",
};
/** "ok" | "warn" | "bad" | "" for a status or severity word (the Status pill itself reads the glossary). */
export const toneOf = (status: string | null | undefined) => TONES[status ?? ""] ?? "";
/** "in_progress" → "In progress" (sentence case, as the rest of the UI). */
export const words = (s: string | null | undefined) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ") : "");

/** D5: https://omegastar.exowatt.com/e/{type}/{id}. */
export function canonicalUrl(serverUrl: string | null | undefined, type: string, id: string) {
  const base = (serverUrl || "https://omegastar.exowatt.com").replace(/\/+$/, "").replace(/\/api\/v1$/, "");
  return `${base}/e/${type}/${id}`;
}
