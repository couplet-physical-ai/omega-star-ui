// Site-bound survey documents declare the recorded sensor artifact; a blob must corroborate it.
import { data, type QueryOpts, type QueryParams } from "../../omega/data";
import { isUuid, MAX_MEDIA } from "./evidence";
import type { MediaBlob } from "./media";

export const SURVEY_KIND = "survey-video";
export const SURVEY_LIDAR_KIND = "survey-lidar";
/** Omegastar's indexed kind for every non-video survey file (migration 0031); body `sensor_kind` decides. */
export const SURVEY_ARTIFACT_KIND = "survey-artifact";
export const SURVEY_SCHEMA = "exowatt.survey-native-document/1";

export interface SurveyFrame {
  id: string; definition: string; axes: string; units: string; bearingDeg: number;
  anchor: { lat: number; lon: number; elevationM: number };
  anchorStatus: string; transformStatus: string;
}

export interface SurveyArtifact extends MediaBlob {
  documentId: string; label: string; path: string; runId: string; robotId: string;
  sourceSiteId: string; targetSiteId: string;
  capturedAt: string; captureEndedAt: string;
  classification: string; provenance: string; receiptSha256?: string;
  frame: SurveyFrame; limitations: string[];
  /** Untrusted document events: use usageEvents/usageAt, never these raw rows, for display. */
  modeledResourceUsage: unknown[];
}

export interface SurveyVideo extends SurveyArtifact { sensorKind: "video" }
export interface SurveyLidar extends SurveyArtifact { sensorKind: "lidar" }
export interface SurveyDiscovery { videos: SurveyVideo[]; lidars: SurveyLidar[]; refused: number; truncated: boolean }

type Query = (path: string, query?: QueryParams, opts?: QueryOpts) => Promise<unknown>;
type Sensor = "video" | "lidar";
const SHA = /^[0-9a-f]{64}$/;
const ISO = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const sha = (v: unknown): v is string => typeof v === "string" && SHA.test(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
function dateMs(v: unknown): number {
  if (typeof v !== "string") return NaN;
  const fields = ISO.exec(v);
  if (!fields) return NaN;
  const [year, month, day, hour, minute, second] = fields.slice(1, 7).map(Number);
  const local = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return local.toISOString().slice(0, 19) === v.slice(0, 19) ? Date.parse(v) : NaN;
}
const timestamp = (v: unknown): v is string => Number.isFinite(dateMs(v));

function body(doc: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof doc.body !== "string") return null;
  try {
    const value: unknown = JSON.parse(doc.body);
    return record(value) && value.schema === SURVEY_SCHEMA ? value : null;
  } catch {
    return null;
  }
}

function anchor(value: unknown): SurveyFrame["anchor"] | null {
  if (!record(value) || !finite(value.lat) || !finite(value.lon) || !finite(value.elevation_m)) return null;
  return { lat: value.lat, lon: value.lon, elevationM: value.elevation_m };
}

function frameFields(v: Record<string, unknown>): boolean {
  return text(v.id) && text(v.definition) && text(v.axes) && text(v.units)
    && text(v.anchor_status) && text(v.transform_status) && finite(v.bearing_deg);
}

function frame(value: unknown): SurveyFrame | null {
  if (!record(value) || !frameFields(value)) return null;
  const a = anchor(value.anchor);
  if (!a) return null;
  return { id: value.id as string, definition: value.definition as string,
    axes: value.axes as string, units: value.units as string, bearingDeg: value.bearing_deg as number,
    anchor: a, anchorStatus: value.anchor_status as string, transformStatus: value.transform_status as string };
}

function validSize(v: unknown): v is number {
  return Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= MAX_MEDIA;
}

function validPath(v: unknown, sensor: Sensor): boolean {
  const filename = sensor === "video" ? "video.mp4" : "lidar.csv";
  return typeof v === "string" && v.endsWith(`/${filename}`) && !v.includes("..");
}

function validArtifact(a: Record<string, unknown>, sensor: Sensor): boolean {
  const mime = sensor === "video" ? "video/mp4" : "text/csv";
  return a.sensor_kind === sensor && a.content_type === mime && text(a.robot_id)
    && validPath(a.path, sensor) && sha(a.sha256) && validSize(a.size_bytes);
}

function capture(s: Record<string, unknown>): boolean {
  return timestamp(s.capture_started_at) && timestamp(s.capture_ended_at)
    && Date.parse(s.capture_started_at) <= Date.parse(s.capture_ended_at);
}

function validSourceExtras(s: Record<string, unknown>): boolean {
  const usage = s.modeled_resource_usage === undefined || Array.isArray(s.modeled_resource_usage);
  const receipt = s.receipt_sha256 === undefined || sha(s.receipt_sha256);
  return usage && receipt && Array.isArray(s.limitations) && s.limitations.every(text);
}

function validSource(s: Record<string, unknown>): boolean {
  return text(s.source_site_id) && text(s.source_run_id) && capture(s)
    && text(s.classification) && text(s.provenance) && frame(s.frame) !== null && validSourceExtras(s);
}

function envelopeMatches(doc: Record<string, unknown>, site: string, sensor: Sensor): boolean {
  const kinds = sensor === "video" ? [SURVEY_KIND] : [SURVEY_LIDAR_KIND, SURVEY_ARTIFACT_KIND];
  return (doc.kind == null || kinds.includes(doc.kind as string)) && (doc.schema == null || doc.schema === SURVEY_SCHEMA)
    && doc.entity_type === "site" && doc.entity_id === site;
}

function documentBody(doc: unknown, site: string, sensor: Sensor): Record<string, unknown> | null {
  if (!isUuid(site) || !record(doc) || !isUuid(doc.id) || !isUuid(doc.blob_id)) return null;
  return envelopeMatches(doc, site, sensor) ? body(doc) : null;
}

function artifactFrom(doc: Record<string, unknown>, site: string, sensor: Sensor,
  a: Record<string, unknown>, s: Record<string, unknown>, f: SurveyFrame): SurveyArtifact {
  const robotId = a.robot_id as string;
  return { documentId: doc.id as string, blobId: doc.blob_id as string, sha256: a.sha256 as string,
    size: a.size_bytes as number, contentType: a.content_type as string,
    label: `${robotId} ${sensor === "video" ? "camera" : "LiDAR"}`, path: a.path as string,
    runId: s.source_run_id as string, robotId, sourceSiteId: s.source_site_id as string,
    targetSiteId: site, capturedAt: s.capture_started_at as string, captureEndedAt: s.capture_ended_at as string,
    classification: s.classification as string, provenance: s.provenance as string,
    receiptSha256: s.receipt_sha256 as string | undefined, frame: f,
    limitations: s.limitations as string[], modeledResourceUsage: (s.modeled_resource_usage ?? []) as unknown[] };
}

function parseArtifact(doc: unknown, site: string, sensor: Sensor): SurveyArtifact | null {
  const b = documentBody(doc, site, sensor);
  if (!b || !record(doc) || !record(b.artifact) || !record(b.source) || !record(b.target)) return null;
  const { artifact: a, source: s, target: t } = b;
  if (!validArtifact(a, sensor) || !validSource(s) || t.site_id !== site) return null;
  const f = frame(s.frame);
  return f ? artifactFrom(doc, site, sensor, a, s, f) : null;
}

/** A video survey document bound to `site`, or null. Kept video-only for existing callers. */
export function parseSurveyDocument(doc: unknown, site: string): SurveyVideo | null {
  const artifact = parseArtifact(doc, site, "video");
  return artifact ? { ...artifact, sensorKind: "video" } : null;
}

/** A LiDAR CSV document bound to `site`, or null. */
export function parseSurveyLidarDocument(doc: unknown, site: string): SurveyLidar | null {
  const artifact = parseArtifact(doc, site, "lidar");
  return artifact ? { ...artifact, sensorKind: "lidar" } : null;
}

function blobMatches(value: unknown, artifact: SurveyArtifact): boolean {
  return record(value) && value.id === artifact.blobId && value.kind === "blob"
    && value.sha256 === artifact.sha256 && value.size_bytes === artifact.size
    && value.content_type === artifact.contentType;
}

function page(value: unknown): { items: unknown[]; next_cursor: string | null } {
  if (!record(value) || !Array.isArray(value.items)) throw new Error("Survey document list is malformed");
  if (value.next_cursor !== null && !text(value.next_cursor)) throw new Error("Survey document cursor is missing or invalid");
  return { items: value.items, next_cursor: value.next_cursor as string | null };
}

function addUnique(items: unknown[], pageItems: unknown[], ids: Set<string>): void {
  for (const item of pageItems) {
    if (record(item) && isUuid(item.id)) {
      if (ids.has(item.id)) continue;
      ids.add(item.id);
    }
    items.push(item);
  }
}

async function listSite(site: string, signal: AbortSignal, query: Query, opts: QueryOpts) {
  const items: unknown[] = [], seen = new Set<string>(), ids = new Set<string>();
  let cursor: string | null = null;
  for (let n = 0; n < 10; n++) {
    signal.throwIfAborted();
    const q: QueryParams = { entity_type: "site", entity_id: site, limit: 100 };
    const result = page(await query("/documents", cursor ? { ...q, cursor } : q, opts));
    signal.throwIfAborted();
    addUnique(items, result.items, ids);
    if (!result.next_cursor) return { items, truncated: false };
    if (seen.has(result.next_cursor)) return { items, truncated: true };
    seen.add(result.next_cursor);
    cursor = result.next_cursor;
  }
  return { items, truncated: true };
}

async function verified<T extends SurveyArtifact>(docs: unknown[], site: string, signal: AbortSignal, query: Query,
  opts: QueryOpts, parse: (doc: unknown, site: string) => T | null): Promise<{ artifacts: T[]; refused: number }> {
  const artifacts: T[] = [];
  let refused = 0;
  for (const doc of docs) {
    signal.throwIfAborted();
    const artifact = parse(doc, site);
    if (!artifact) { refused++; continue; }
    const blob = await query(`/blobs/${artifact.blobId}`, undefined, opts);
    signal.throwIfAborted();
    if (blobMatches(blob, artifact)) artifacts.push(artifact);
    else refused++;
  }
  return { artifacts, refused };
}

const byCapture = (a: SurveyArtifact, b: SurveyArtifact) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt)
  || a.runId.localeCompare(b.runId) || a.path.localeCompare(b.path) || b.documentId.localeCompare(a.documentId);

function sensorOf(doc: unknown): Sensor | null {
  if (!record(doc)) return null;
  if (doc.kind === SURVEY_KIND) return "video";
  if (doc.kind === SURVEY_LIDAR_KIND) return "lidar";
  const value = body(doc);
  if (!value || !record(value.artifact)) return null;
  const sensor = value.artifact.sensor_kind;
  return sensor === "video" || sensor === "lidar" ? sensor : null;
}

/** Site-list discovery supports body-typed legacy documents and newer indexed kinds without a migration. */
export async function discoverSurvey(site: string, signal: AbortSignal, query: Query = data.query): Promise<SurveyDiscovery> {
  signal.throwIfAborted();
  if (!isUuid(site)) throw new Error("Survey site id is not a UUID");
  const opts: QueryOpts = { maxAgeMs: 0, networkOnly: true, signal };
  const listed = await listSite(site, signal, query, opts);
  const videos = await verified(listed.items.filter((doc) => sensorOf(doc) === "video"), site, signal, query, opts, parseSurveyDocument);
  const lidars = await verified(listed.items.filter((doc) => sensorOf(doc) === "lidar"), site, signal, query, opts, parseSurveyLidarDocument);
  return { videos: videos.artifacts.sort(byCapture), lidars: lidars.artifacts.sort(byCapture),
    refused: videos.refused + lidars.refused, truncated: listed.truncated };
}
