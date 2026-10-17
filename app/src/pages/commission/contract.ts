// The documents the commissioning flow passes around (PLAN.md), and lenient readers for what
// Omegastar and the site EMS send back. Consumers MUST ignore unknown fields and MUST reject an
// unknown major schema; everything else here is forgiving, so a server that adds a field (or
// nests one differently) doesn't break the page.

export const PROVISIONING_SCHEMA = "exowatt.p3-provisioning/v1";
export const RESULT_SCHEMA = "exowatt.p3-enrollment-result/v1";
export const SIM_SCENARIO = "p3-qr-sim";

export interface GpsFix {
  lat: number;
  lon: number;
  accuracy_m: number | null;
  captured_at: string;
  source: "phone" | "manual" | "site";
}

export interface ScanInfo {
  scanned_at: string;
  operator: string | null;
  gps: GpsFix | null;
  device: { kind: "phone" | "desktop" | "cli" | "sim"; id: string; app: string };
}

/** exowatt.p3-provisioning/v1 (Omegastar → client → site-controller). */
export interface ProvisioningDoc {
  schema: string;
  qr: string;
  unit: {
    serial_no: string;
    hw_version: string | null;
    manufactured_on: string | null;
    part_number?: string | null;
    part_revision?: string | null;
    omegastar_serial_id?: string | null;
  };
  deployment: {
    omegastar_site_id: string | null;
    site_code: string | null;
    site_name: string | null;
    ems_site_id: string | null;
    omegastar_functional_location_id?: string | null;
    slot_code: string | null;
    scenario: string | null;
    meta?: Record<string, unknown> | null;
  };
  provisioning: {
    omegastar_provisioning_id: string;
    protocol: string;
    host: string;
    port: number;
    plc_contract_version: string;
    module_id: number | null;
    nameplate_kw: number | null;
    ems_system_id: string | null;
  };
  commissioning: { omegastar_commissioning_id: string | null };
  scan: ScanInfo | null;
  warnings: string[];
  [extra: string]: unknown;
}

/** exowatt.p3-enrollment-result/v1 (site-controller → client → Omegastar). */
export interface EnrollmentResult {
  schema: string;
  result: "created" | "updated" | "unchanged" | string;
  serial_no: string;
  ems_site_id: string | null;
  ems_system_id: string | null;
  physical_asset_id?: string | null;
  module_id?: number | null;
  connected: boolean;
  outside_site_network?: boolean;
  plc_contract_version?: string | null;
  site_controller_version?: string | null;
  warnings: string[];
  enrolled_at?: string | null;
  updated_at?: string | null;
  [extra: string]: unknown;
}

/** GET /api/v1/enrollments/capabilities on the site. */
export interface Capabilities {
  schemas: string[];
  plc_contract_versions: string[];
  protocols: string[];
  default_port: number | null;
  ems_site_id: string | null;
}

export interface ChecklistItem {
  code: string;
  title: string;
  status: "pass" | "fail" | "na" | "pending" | string;
  at?: string | null;
  note?: string | null;
}

/** What POST /provisionings/{id}/enrolled tells us (however the server nests it). */
export interface LinkSummary {
  status: string | null;
  commissioningId: string | null;
  commissioningStatus: string | null;
  emsSiteId: string | null;
  emsSystemId: string | null;
  checklist: ChecklistItem[];
}

export interface Site {
  id: string;
  code: string;
  name: string;
  ems_site_id: string | null;
  address: string;
  lat: number | null;
  lon: number | null;
  status: string;
}

export type ProvisioningStatus = "planned" | "scanned" | "enrolled" | "failed" | "retired";
export const PROVISIONING_STATUSES: ProvisioningStatus[] = ["planned", "scanned", "enrolled", "failed", "retired"];

/** One unit's provisioning, as the Sites table shows it. */
export interface ProvisioningRow {
  id: string;
  serial: string;
  /** Omegastar's serial id, when the server sends it (joins the row to the mirror's installs, commissionings, EMS links). */
  serialId: string | null;
  hw: string | null;
  manufacturedOn: string | null;
  qr: string | null;
  siteId: string | null;
  slot: string | null;
  protocol: string;
  host: string;
  port: number | null;
  contract: string | null;
  moduleId: number | null;
  emsSystemId: string | null;
  status: string;
  scenario: string | null;
  lastScan: { at: string | null; lat: number | null; lon: number | null; accuracy: number | null; operator: string | null } | null;
  lastError: string | null;
  updatedAt: string | null;
  /** The last scan's own note and the device that made it ("curl (X04R1 relay verification)"). */
  scanNote?: string | null;
  device?: string | null;
  /** The site's last answer said the unit is online. */
  connected?: boolean | null;
  createdAt?: string | null;
  /** The functional location (slot) id, to name the slot when the row has no code. */
  flId?: string | null;
}

// ---------- readers ----------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(+v) ? +v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : obj(x).message ?? JSON.stringify(x))).map(String) : []);

/** "exowatt.p3-provisioning/v1" → ["exowatt.p3-provisioning", 1]. */
export function schemaParts(s: unknown): [string, number] | null {
  const m = /^(.+)\/v(\d+)(?:\.\d+)*$/.exec(typeof s === "string" ? s.trim() : "");
  return m ? [m[1], +m[2]] : null;
}

/** Throws (with code schema_major) unless `doc.schema` is `expected`'s name with the same major. */
export function checkSchema(doc: unknown, expected: string): void {
  const want = schemaParts(expected)!;
  // A login or proxy page (captive Wi-Fi, an expired session) answers 200 with HTML, not data.
  if (typeof doc === "string" || doc === null || doc === undefined)
    throw Object.assign(new Error("The answer is a web page, not data."), { code: "not_data", hint: "Sign in again, or finish the Wi-Fi login page, then retry." });
  const got = schemaParts(obj(doc).schema);
  if (!got) throw schemaError(`The answer has no schema (expected ${expected}).`);
  if (got[0] !== want[0]) throw schemaError(`The answer is ${got[0]}, not ${want[0]}.`);
  if (got[1] !== want[1]) throw schemaError(`The answer is ${got[0]}/v${got[1]}; this app reads /v${want[1]}. Update Omega Star.`);
}

function schemaError(message: string) {
  return Object.assign(new Error(message), { code: "schema_major", hint: "The server speaks a newer contract. Update Omega Star, or ask for the server's v1 endpoint." });
}

/** A provisioning doc with every section present (unknown fields kept). */
export function readProvisioningDoc(raw: unknown): ProvisioningDoc {
  checkSchema(raw, PROVISIONING_SCHEMA);
  const d = obj(raw);
  const u = obj(d.unit), dep = obj(d.deployment), p = obj(d.provisioning), c = obj(d.commissioning);
  const id = str(p.omegastar_provisioning_id);
  if (!id) throw Object.assign(new Error("The provisioning has no omegastar_provisioning_id."), { code: "bad_document", hint: "Check the unit's provisioning in Omega Star." });
  return {
    ...d,
    schema: String(d.schema),
    qr: str(d.qr) ?? "",
    unit: { ...u, serial_no: str(u.serial_no) ?? "", hw_version: str(u.hw_version), manufactured_on: str(u.manufactured_on) },
    deployment: {
      ...dep,
      omegastar_site_id: str(dep.omegastar_site_id),
      site_code: str(dep.site_code),
      site_name: str(dep.site_name),
      ems_site_id: str(dep.ems_site_id),
      slot_code: str(dep.slot_code),
      scenario: str(dep.scenario),
    },
    provisioning: {
      ...p,
      omegastar_provisioning_id: id,
      protocol: str(p.protocol) ?? "opcua",
      host: str(p.host) ?? "",
      port: num(p.port) ?? 0,
      plc_contract_version: str(p.plc_contract_version) ?? "",
      module_id: num(p.module_id),
      nameplate_kw: num(p.nameplate_kw),
      ems_system_id: str(p.ems_system_id),
    },
    commissioning: { ...c, omegastar_commissioning_id: str(c.omegastar_commissioning_id) },
    scan: d.scan && typeof d.scan === "object" ? (d.scan as ScanInfo) : null,
    warnings: strs(d.warnings),
  };
}

export function readEnrollmentResult(raw: unknown): EnrollmentResult {
  checkSchema(raw, RESULT_SCHEMA);
  const d = obj(raw);
  return {
    ...d,
    schema: String(d.schema),
    result: str(d.result) ?? "updated",
    serial_no: str(d.serial_no) ?? "",
    ems_site_id: str(d.ems_site_id),
    ems_system_id: str(d.ems_system_id),
    connected: d.connected === true,
    outside_site_network: d.outside_site_network === true,
    warnings: strs(d.warnings),
  };
}

export function readCapabilities(raw: unknown): Capabilities {
  const d = obj(raw);
  return {
    schemas: strs(d.schemas),
    plc_contract_versions: strs(d.plc_contract_versions),
    protocols: strs(d.protocols),
    default_port: num(d.default_port),
    ems_site_id: str(d.ems_site_id),
  };
}

function readChecklist(v: unknown): ChecklistItem[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => obj(x))
    .filter((x) => str(x.code))
    .map((x) => ({ code: str(x.code)!, title: str(x.title) ?? str(x.code)!, status: str(x.status) ?? "pending", at: str(x.at), note: str(x.note) }));
}

/** POST /provisionings/{id}/enrolled's answer: the provisioning (doc or row) and its commissioning. */
export function readLinkSummary(raw: unknown): LinkSummary {
  const d = obj(raw);
  const prov = obj(d.provisioning);
  const c = obj(d.commissioning);
  const link = obj(c.ems_link ?? d.ems_link);
  const checklist = readChecklist(c.checklist ?? c.items ?? d.checklist ?? d.items);
  return {
    status: str(d.status) ?? str(prov.status),
    commissioningId: str(c.omegastar_commissioning_id) ?? str(c.id) ?? str(d.commissioning_id),
    commissioningStatus: str(c.status),
    emsSiteId: str(link.ems_site_id) ?? str(d.ems_site_id) ?? str(obj(d.deployment).ems_site_id),
    emsSystemId: str(link.ems_system_id) ?? str(d.ems_system_id) ?? str(prov.ems_system_id),
    checklist,
  };
}

export function readSite(raw: unknown): Site | null {
  const d = obj(raw);
  const id = str(d.id);
  if (!id) return null;
  return {
    id,
    code: str(d.code) ?? id.slice(0, 8),
    name: str(d.name) ?? str(d.code) ?? id,
    ems_site_id: str(d.ems_site_id),
    address: str(d.address) ?? "",
    lat: num(d.lat),
    lon: num(d.lon),
    status: str(d.status) ?? "",
  };
}

/** `{items: [...]}` (Omegastar lists) or a bare array. */
export function listItems(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const d = obj(raw);
  return Array.isArray(d.items) ? d.items : Array.isArray(d.data) ? d.data : [];
}

/** Omegastar's `next_cursor` (null on the last page). */
export function nextCursor(raw: unknown): string | null {
  return str(obj(raw).next_cursor);
}

const DEVICE_WORD: Record<string, string> = { phone: "phone or iPad", desktop: "desktop app", cli: "command line", sim: "simulator" };

/** A provisioning row from GET /provisionings, flat (table columns) or as a provisioning doc. */
export function readProvisioningRow(raw: unknown): ProvisioningRow | null {
  const d = obj(raw);
  const isDoc = typeof d.schema === "string";
  const u = obj(d.unit), dep = obj(d.deployment), p = isDoc ? obj(d.provisioning) : d;
  const serialObj = obj(d.serial);
  const id = str(p.omegastar_provisioning_id) ?? str(d.id);
  if (!id) return null;
  // Omegastar's last_scan is {scan_id, qr, note, scan: {scanned_at, operator, gps, device}}.
  const ls = obj(d.last_scan ?? d.scan);
  const scan = Object.keys(obj(ls.scan)).length ? obj(ls.scan) : ls;
  const gps = obj(scan.gps);
  const result = obj(d.last_result);
  const lastError = str(obj(result.error).message) ?? str(result.error) ?? str(result.message);
  return {
    id,
    serial: str(d.serial_no) ?? str(u.serial_no) ?? str(serialObj.serial_no) ?? str(d.serial) ?? "—",
    serialId: str(d.serial_id) ?? str(u.omegastar_serial_id) ?? str(serialObj.id),
    hw: str(d.hw_version) ?? str(u.hw_version) ?? str(serialObj.hw_version),
    manufacturedOn: str(d.manufactured_on) ?? str(u.manufactured_on) ?? str(serialObj.manufactured_on),
    qr: str(d.qr) ?? str(ls.qr),
    siteId: str(d.site_id) ?? str(dep.omegastar_site_id),
    slot: str(d.slot_code) ?? str(dep.slot_code) ?? str(d.functional_location_code),
    protocol: str(p.protocol) ?? "opcua",
    host: str(p.host) ?? "",
    port: num(p.port),
    contract: str(p.plc_contract_version),
    moduleId: num(p.module_id),
    emsSystemId: str(p.ems_system_id) ?? str(result.ems_system_id),
    status: str(d.status) ?? "planned",
    scenario: str(d.scenario) ?? str(dep.scenario),
    lastScan: Object.keys(scan).length
      ? { at: str(scan.scanned_at) ?? str(scan.at), lat: num(gps.lat), lon: num(gps.lon), accuracy: num(gps.accuracy_m), operator: str(scan.operator) }
      : null,
    lastError: str(d.status) === "failed" ? lastError : null,
    updatedAt: str(d.updated_at),
    scanNote: str(ls.note),
    device: DEVICE_WORD[str(obj(scan.device).kind) ?? ""] ?? str(obj(scan.device).app),
    connected: typeof result.connected === "boolean" ? result.connected : null,
    createdAt: str(d.created_at),
    flId: str(d.functional_location_id) ?? str(dep.omegastar_functional_location_id),
  };
}
