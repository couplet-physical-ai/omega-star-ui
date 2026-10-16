// Recorded survey cameras stored on a site: survey-video documents (exowatt.survey-native-document/1)
// whose blob must match the hash and size the document declares. Nothing is pinned here.

import { data, type QueryOpts, type QueryParams } from "../../omega/data";
import { isUuid, MAX_MEDIA } from "./evidence";
import type { MediaBlob } from "./media";

export const SURVEY_KIND = "survey-video";
export const SURVEY_SCHEMA = "exowatt.survey-native-document/1";

export interface SurveyVideo extends MediaBlob {
  documentId: string; label: string; path: string; runId: string;
  capturedAt?: string; provenance: string; limitations: string[];
}
type Query = (path: string, query?: QueryParams, opts?: QueryOpts) => Promise<unknown>;

const SHA = /^[0-9a-f]{64}$/;
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");

function body(doc: Record<string, unknown>): Record<string, unknown> | null {
  try {
    const value: unknown = typeof doc.body === "string" ? JSON.parse(doc.body) : null;
    return record(value) && value.schema === SURVEY_SCHEMA ? value : null;
  } catch {
    return null;
  }
}

const validArtifact = (a: Record<string, unknown>) => a.content_type === "video/mp4" && typeof a.sha256 === "string" && SHA.test(a.sha256)
  && typeof a.size_bytes === "number" && a.size_bytes > 0 && a.size_bytes <= MAX_MEDIA;

/** A survey camera from its document on `site`, or null when it is not one. */
export function parseSurveyDocument(doc: unknown, site: string): SurveyVideo | null {
  if (!record(doc) || !isUuid(doc.id) || !isUuid(doc.blob_id) || doc.kind !== SURVEY_KIND) return null;
  if (doc.entity_type !== "site" || doc.entity_id !== site) return null;
  const b = body(doc);
  if (!b || !record(b.artifact) || !validArtifact(b.artifact)) return null;
  const a = b.artifact, source = record(b.source) ? b.source : {};
  const limitations = Array.isArray(source.limitations) ? source.limitations.filter((l): l is string => typeof l === "string") : [];
  return {
    documentId: doc.id, blobId: doc.blob_id, sha256: a.sha256 as string, size: a.size_bytes as number, contentType: "video/mp4",
    label: `${str(a.robot_id) || str(a.path)} camera`, path: str(a.path), runId: str(source.source_run_id),
    capturedAt: str(source.capture_started_at) || undefined, provenance: str(source.provenance), limitations,
  };
}

function blobMatches(value: unknown, video: SurveyVideo) {
  return record(value) && value.id === video.blobId && value.sha256 === video.sha256 && value.size_bytes === video.size
    && value.content_type === "video/mp4";
}

/** The site's survey cameras, newest run first; documents whose blob differs are counted, never played. */
export async function discoverSurvey(site: string, signal: AbortSignal, query: Query = data.query): Promise<{ videos: SurveyVideo[]; refused: number }> {
  const opts = { maxAgeMs: 0, networkOnly: true, signal };
  const listed = await query("/documents", { kind: SURVEY_KIND, entity_type: "site", entity_id: site, limit: 100 }, opts);
  const items = record(listed) && Array.isArray(listed.items) ? listed.items : [];
  const parsed = items.map((doc) => parseSurveyDocument(doc, site)).filter((v): v is SurveyVideo => !!v);
  const videos: SurveyVideo[] = [];
  for (const video of parsed) {
    signal.throwIfAborted();
    if (blobMatches(await query(`/blobs/${video.blobId}`, undefined, opts), video)) videos.push(video);
  }
  videos.sort((a, b) => b.runId.localeCompare(a.runId) || a.path.localeCompare(b.path));
  return { videos, refused: items.length - videos.length };
}
