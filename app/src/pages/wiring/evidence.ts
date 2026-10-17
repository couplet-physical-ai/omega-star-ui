import { listPages, type Call } from "../../omega/osRest";
import type { RawConnection } from "./data";

export type EvidenceSourceStatus = "illustrative" | "unresolved" | "derived" | "engineering" | "as_built" | "assumed" | "measured";
export type WiringVariant = "bench" | "deck" | "build" | "cable-schedule";
export type EvidencePlane = "power_dc" | "power_ac" | "control" | "network" | "ground";
export interface EvidenceQuantity {
  value: number | null;
  source_status: EvidenceSourceStatus;
  source: string;
}
export type EvidencePower = { available: false; note: string } | {
  available: true;
  note: string;
  poi_w: EvidenceQuantity;
  modules: { total: number; energised: number; exporting: number; curtailed: number };
  losses: { stage: string; w: EvidenceQuantity }[];
};
export interface WiringEvidence {
  contract: "exowatt-wiring-evidence@1";
  site_code: string;
  scenario: string;
  variant: WiringVariant;
  wiring_hash: string;
  classification: "simulated";
  source_repo: "https://github.com/Exowatt-ExoDyne/wiring";
  power: EvidencePower;
  network: { connections: number; endpoints: number; rings: number; note: string };
  bom: {
    note: string;
    unspecified_connections: number;
    equipment: { type: string; label: string; count: number; source_status: EvidenceSourceStatus }[];
    cables: { spec_id: string; description: string; plane: EvidencePlane; part_number: string | null; count: number; length_m: number; length_unknown: number; length_source_status: EvidenceSourceStatus; spec_status: EvidenceSourceStatus }[];
  };
}
export interface EvidenceLoad {
  evidence: (WiringEvidence & { documentId: string; publishedAt: string }) | null;
  error: string | null;
  rejected: number;
  truncated: boolean;
}

type Site = { id: string; code: string };
type Candidate = { evidence: NonNullable<EvidenceLoad["evidence"]>; time: bigint };
const CONTRACT = "exowatt-wiring-evidence@1";
const REPO = "https://github.com/Exowatt-ExoDyne/wiring";
const MAX_BYTES = 256 * 1024;
const MAX_ARRAY = 1000;
const MAX_PAGES = 10;
const HASH = /^sha256:[0-9a-f]{64}$/;
const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SOURCES = ["illustrative", "unresolved", "derived", "engineering", "as_built", "assumed", "measured"] as const;
const VARIANTS = ["bench", "deck", "build", "cable-schedule"] as const;
const PLANES = ["power_dc", "power_ac", "control", "network", "ground"] as const;
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const count = (v: unknown): v is number => finite(v) && Number.isSafeInteger(v);
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && v.trim().length > 0;
const hash = (v: unknown): v is string => typeof v === "string" && HASH.test(v);

function requireValue(ok: boolean): asserts ok {
  if (!ok) throw new Error("Invalid wiring evidence");
}
function object(v: unknown): Record<string, unknown> {
  requireValue(record(v));
  return v;
}
function string(v: unknown, max = 256): string {
  requireValue(text(v, max));
  return v;
}
function number(v: unknown, integer = false): number {
  requireValue(finite(v));
  if (integer) requireValue(count(v));
  return v;
}
function choice<T extends string>(v: unknown, choices: readonly T[]): T {
  requireValue(typeof v === "string" && choices.includes(v as T));
  return v as T;
}
function array<T>(v: unknown, parse: (item: unknown) => T): T[] {
  requireValue(Array.isArray(v) && v.length <= MAX_ARRAY);
  return v.map(parse);
}

// Extra JSON fields may evolve, but cannot smuggle unbounded structures or non-finite quantities.
function boundedJson(v: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (v === null || typeof v === "boolean") return true;
  if (typeof v === "number") return finite(v);
  if (typeof v === "string") return v.length <= 4096;
  if (Array.isArray(v)) return v.length <= MAX_ARRAY && v.every((item) => boundedJson(item, depth + 1));
  return record(v) && boundedObject(v, depth);
}
function boundedObject(v: Record<string, unknown>, depth: number): boolean {
  const entries = Object.entries(v);
  return entries.length <= MAX_ARRAY && entries.every(([key, value]) => key.length <= 256 && boundedJson(value, depth + 1));
}
function quantity(v: unknown): EvidenceQuantity {
  const q = object(v);
  const status = choice(q.source_status, SOURCES);
  requireValue(q.value === null ? status === "unresolved" : status !== "unresolved");
  return { value: q.value === null ? null : number(q.value), source_status: status, source: string(q.source, 4096) };
}
function power(v: unknown): EvidencePower {
  const p = object(v);
  const note = string(p.note, 4096);
  if (p.available === false) return { available: false, note };
  requireValue(p.available === true);
  const m = object(p.modules);
  const total = number(m.total, true);
  requireValue([m.energised, m.exporting, m.curtailed].every((value) => count(value) && value <= total));
  requireValue(number(m.exporting) + number(m.curtailed) <= number(m.energised));
  return {
    available: true, note, poi_w: quantity(p.poi_w),
    modules: { total: number(m.total, true), energised: number(m.energised, true), exporting: number(m.exporting, true), curtailed: number(m.curtailed, true) },
    losses: array(p.losses, (v) => {
      const loss = object(v);
      return { stage: string(loss.stage, 512), w: quantity(loss.w) };
    }),
  };
}
function network(v: unknown): WiringEvidence["network"] {
  const n = object(v);
  return { connections: number(n.connections, true), endpoints: number(n.endpoints, true), rings: number(n.rings, true), note: string(n.note, 4096) };
}
function equipment(v: unknown): WiringEvidence["bom"]["equipment"][number] {
  const e = object(v);
  return { type: string(e.type), label: string(e.label, 512), count: number(e.count, true), source_status: choice(e.source_status, SOURCES) };
}
function cable(v: unknown): WiringEvidence["bom"]["cables"][number] {
  const c = object(v);
  requireValue(number(c.length_unknown, true) <= number(c.count, true));
  return {
    spec_id: string(c.spec_id), description: string(c.description, 512), plane: choice(c.plane, PLANES),
    part_number: c.part_number === null ? null : string(c.part_number),
    count: number(c.count, true), length_m: number(c.length_m), length_unknown: number(c.length_unknown, true), length_source_status: choice(c.length_source_status, SOURCES), spec_status: choice(c.spec_status, SOURCES),
  };
}
function bom(v: unknown): WiringEvidence["bom"] {
  const b = object(v);
  return { note: string(b.note, 4096), unspecified_connections: number(b.unspecified_connections, true), equipment: array(b.equipment, equipment), cables: array(b.cables, cable) };
}
function readEvidence(b: Record<string, unknown>, site: Site): WiringEvidence {
  requireValue(boundedJson(b));
  requireValue(b.contract === CONTRACT && b.classification === "simulated" && b.source_repo === REPO);
  const variant = choice(b.variant, VARIANTS);
  const siteCode = `X04R1-WIR-${variant.toUpperCase()}-01`;
  requireValue(b.site_code === site.code && b.site_code === siteCode);
  requireValue(b.scenario === `wiring-${variant}/X04R1` && hash(b.wiring_hash));
  return {
    contract: CONTRACT, site_code: siteCode, scenario: b.scenario, variant, wiring_hash: b.wiring_hash,
    classification: "simulated", source_repo: REPO, power: power(b.power), network: network(b.network), bom: bom(b.bom),
  };
}

function calendarDate(year: number, month: number, day: number): boolean {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}
function timezone(v: string): boolean {
  if (v === "Z") return true;
  return Number(v.slice(1, 3)) <= 23 && Number(v.slice(4, 6)) <= 59;
}
function publishedTime(v: unknown): bigint {
  const value = string(v, 64);
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  requireValue(parts !== null);
  requireValue(calendarDate(Number(parts[1]), Number(parts[2]), Number(parts[3])));
  requireValue(Number(parts[4]) <= 23 && Number(parts[5]) <= 59 && Number(parts[6]) <= 59 && timezone(parts[8]));
  const milliseconds = Date.parse(`${value.slice(0, 19)}${parts[8]}`);
  requireValue(Number.isFinite(milliseconds));
  return BigInt(milliseconds) * 1_000_000n + BigInt((parts[7] ?? "").padEnd(9, "0"));
}

function jsonBody(v: unknown): unknown {
  requireValue(typeof v === "string" && v.length <= MAX_BYTES);
  requireValue(new TextEncoder().encode(v).byteLength <= MAX_BYTES);
  return JSON.parse(v) as unknown;
}
function publication(doc: Record<string, unknown>, body: Record<string, unknown>, site: Site): Candidate {
  requireValue(doc.entity_type === "site" && doc.entity_id === site.id && doc.blob_id === null);
  requireValue(typeof doc.id === "string" && UUID7.test(doc.id));
  string(doc.title, 512);
  const time = publishedTime(doc.created_at);
  const evidence = readEvidence(body, site);
  return { time, evidence: { ...evidence, documentId: doc.id, publishedAt: doc.created_at as string } };
}
const wiringContract = (v: unknown): boolean => typeof v === "string" && v.startsWith("exowatt-wiring-evidence@");
const wiringTitle = (v: unknown): boolean => typeof v === "string" && v.startsWith("Wiring evidence");

// Unrelated site documents are ignored; documents claiming to be wiring evidence are never silently substituted.
async function readDocument(v: unknown, site: Site): Promise<Candidate | null | false> {
  if (!record(v)) return false;
  let claimsEvidence = wiringTitle(v.title);
  try {
    const body = jsonBody(v.body);
    if (!record(body)) return claimsEvidence ? false : null;
    claimsEvidence = claimsEvidence || wiringContract(body.contract);
    if (body.contract !== CONTRACT) return claimsEvidence ? false : null;
    const candidate = publication(v, body, site);
    requireValue(await evidenceDocumentId(v.body as string) === (v.id as string).toLowerCase());
    return candidate;
  } catch {
    return claimsEvidence ? false : null;
  }
}
// Match the producer's content UUID byte-for-byte; graph alignment alone cannot detect a patched body.
export async function evidenceDocumentId(body: string): Promise<string> {
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const content = hex(await digest(body));
  const suffix = (await digest(`exowatt-wiring/v1/evidence/${content}`)).slice(0, 10);
  suffix[0] = 0x70 | (suffix[0] & 0x0f);
  suffix[2] = 0x80 | (suffix[2] & 0x3f);
  const id = `01a13cdbcc00${hex(suffix)}`;
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
}
function checkedCall(call: Call): Call {
  return async (method, path, body) => {
    const reply = await call(method, path, body);
    requireValue(reply.status >= 200 && reply.status < 300);
    const page = object(reply.body);
    if (!Array.isArray(page.items) || page.items.length > 200) throw new Error("The documents response was malformed or unbounded.");
    const cursor = page.next_cursor;
    if (cursor !== null && cursor !== undefined && !text(cursor, 4096)) throw new Error("The documents cursor was malformed or unbounded.");
    return reply;
  };
}
function newer(a: Candidate, b: Candidate | null): boolean {
  if (!b) return true;
  if (a.time !== b.time) return a.time > b.time;
  return a.evidence.documentId.toLowerCase() > b.evidence.documentId.toLowerCase();
}
function readError(v: unknown): string {
  if (record(v) && v.status === 404) return "This Omega Star server has no documents route for wiring evidence.";
  const message = v instanceof Error ? v.message : record(v) ? v.message : null;
  return typeof message === "string" && message.trim() ? `Wiring evidence could not be read: ${message.slice(0, 512)}` : "Wiring evidence could not be read.";
}

export async function loadEvidence(site: Site, call: Call): Promise<EvidenceLoad> {
  try {
    requireValue(text(site.id, 256) && text(site.code, 256));
    if (!globalThis.crypto?.subtle) throw new Error("Secure WebCrypto is required to verify evidence; use HTTPS or loopback.");
    const page = await listPages<unknown>(checkedCall(call), "/api/v1/documents", { entity_type: "site", entity_id: site.id }, MAX_PAGES);
    let latest: Candidate | null = null;
    let rejected = 0;
    for (const item of page.items) {
      const candidate = await readDocument(item, site);
      if (candidate === false) rejected++;
      else if (candidate && newer(candidate, latest)) latest = candidate;
    }
    return { evidence: latest?.evidence ?? null, error: null, rejected, truncated: page.truncated };
  } catch (error) {
    return { evidence: null, error: readError(error), rejected: 0, truncated: false };
  }
}

export function evidenceAlignment(evidence: WiringEvidence, connections: RawConnection[]): { status: "aligned" | "mismatch" | "unverified"; message: string } {
  const relevant = connections.filter((connection) => connection.scenario === evidence.scenario && connection.status !== "removed");
  const hashes = relevant.map((connection) => connection.route?.wiring_hash);
  if (hashes.some((value) => typeof value === "string" && value.trim().length > 0 && value !== evidence.wiring_hash))
    return { status: "mismatch", message: "Published runs in this scenario use a different wiring hash from this design evidence." };
  if (!hash(evidence.wiring_hash) || !hashes.length || hashes.some((value) => !hash(value)))
    return { status: "unverified", message: "Alignment is unverified: same-scenario runs are absent or some wiring hashes are missing or invalid." };
  return { status: "aligned", message: "All published runs in this scenario match this design hash; this is simulation evidence, not live telemetry." };
}
