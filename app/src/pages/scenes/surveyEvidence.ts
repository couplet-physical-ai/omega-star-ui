import { data, toOsError, type OsStatus, type QueryParams, type QueryOpts } from "../../omega/data";

export const SURVEY_SITE = "01a201a0-1c80-7357-8f71-9ba7554ee99d";
export const SURVEY_RUN = "SURVEY-SIM3-ISAAC-20261015T213105Z";
const RECEIPT_AT = "2026-10-15T22:40:59Z";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_BLOB = 64 * 1024 * 1024;
const PINS = [
  { path: "bundle/artifacts/robot-0/video.mp4", robot: "dexi-5-sim", label: "DEXI-5 camera", size: 58431522,
    sha: "8fdf99dc0c221704eb5c57ae2efcb45c7f5f769d6c77bbea94fbbbdf0257c199",
    body: "818218209c1c60cb7df308446764062190e38dab0d863a6363e5d8ce83ba2f5a" },
  { path: "bundle/artifacts/robot-1/video.mp4", robot: "go2-sim", label: "Go2 camera", size: 36531097,
    sha: "cc84b000bee96c141506c8991ab27d8abb195c11b3d5e1b0942fbf10b05416c5",
    body: "b3b25058a847ef802fef55307513c42d3e798d947c0f270debfa4135f3ed592d" },
] as const;

export interface SurveyVideo { documentId: string; blobId: string; path: string; label: string; sha256: string; size: number }
type Query = (path: string, query?: QueryParams, opts?: QueryOpts) => Promise<unknown>;
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
function requireValue(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
const checkAbort = (signal: AbortSignal) => signal.throwIfAborted();

export function surveyPerson(status: OsStatus): boolean {
  if (!status.signedIn || !status.account?.personId) return false;
  if (!["session", "oauth", "oauth_key", "personal", "personal_key"].includes(status.via ?? "")) return false;
  try {
    const url = new URL(status.serverUrl);
    return ["https://omegastar.exowatt.com", "https://omegastar.exowatt.com:18444"].includes(url.origin)
      && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

function logicalDocumentId(digest: string): string {
  const ms = Date.parse(RECEIPT_AT);
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 6; i++) bytes[i] = Math.floor(ms / 2 ** (8 * (5 - i))) & 255;
  bytes.set(Uint8Array.from(digest.match(/../g)!.slice(0, 10), (hex) => parseInt(hex, 16)), 6);
  bytes[6] = 0x70 | (bytes[6] & 15);
  bytes[8] = 0x80 | (bytes[8] & 63);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function validateSurveyDocument(value: unknown): Promise<SurveyVideo | null> {
  requireValue(record(value) && typeof value.body === "string", "Survey document body is unavailable");
  requireValue(value.body.length <= 65536, "Survey document body exceeds the review bound");
  const body: unknown = JSON.parse(value.body);
  requireValue(record(body) && body.schema === "exowatt.survey-native-document/1", "Unsupported survey document schema");
  requireValue(record(body.artifact), "Survey artifact metadata is unavailable");
  const artifact = body.artifact;
  if (artifact.content_type !== "video/mp4") return null;
  const pin = PINS.find((p) => p.path === artifact.path);
  requireValue(pin, "Survey video is outside the accepted capture");
  requireValue(value.title === videoTitle(pin.path), "Survey document title differs from the accepted capture");
  requireValue(value.entity_type === "site" && value.entity_id === SURVEY_SITE, "Survey document belongs to another site");
  requireValue(typeof value.blob_id === "string" && UUID.test(value.blob_id), "Survey blob identity is invalid");
  const digest = await sha256(new TextEncoder().encode(value.body));
  requireValue(digest === pin.body, "Survey document differs from the accepted source, scenario or artifact");
  requireValue(value.id === logicalDocumentId(digest), "Survey document logical identity is invalid");
  return { documentId: value.id as string, blobId: value.blob_id, path: pin.path, label: pin.label, sha256: pin.sha, size: pin.size };
}

function validateBlob(value: unknown, video: SurveyVideo) {
  requireValue(record(value) && value.id === video.blobId, "Survey blob readback identity differs");
  requireValue(value.sha256 === video.sha256 && value.size_bytes === video.size
    && value.content_type === "video/mp4" && value.kind === "blob", "Survey blob metadata differs from the accepted video");
  requireValue(value.key === `sha256/${video.sha256.slice(0, 2)}/${video.sha256.slice(2, 4)}/${video.sha256}`,
    "Survey blob storage key differs from the accepted content address");
}

const videoTitle = (path: string) => `X04R1 recorded simulation survey: ${path} (${SURVEY_RUN})`;

function candidates(value: unknown): { ids: string[]; cursor: string | null } {
  requireValue(record(value) && Array.isArray(value.items), "Survey document list is unavailable");
  requireValue(value.items.length <= 100, "Survey document page exceeds the review bound");
  requireValue(value.next_cursor === null || typeof value.next_cursor === "string", "Survey document cursor is invalid");
  const rows = value.items.filter((item) => record(item) && item.entity_type === "site" && item.entity_id === SURVEY_SITE
    && PINS.some((pin) => item.title === videoTitle(pin.path)));
  requireValue(rows.every((item) => typeof item.id === "string" && UUID.test(item.id)), "Survey document identity is invalid");
  return { ids: rows.map((item) => item.id as string), cursor: value.next_cursor as string | null };
}

export async function discoverSurvey(status: OsStatus, signal: AbortSignal, query: Query = data.query): Promise<SurveyVideo[]> {
  requireValue(surveyPerson(status), "Sign in to actual OmegaStar with an existing person account to review native survey evidence");
  const ids = await listSurveyDocuments(signal, query);
  const videos: SurveyVideo[] = [];
  for (const id of ids) {
    checkAbort(signal);
    const video = await validateSurveyDocument(await query(`/documents/${id}`, undefined, { maxAgeMs: 0, networkOnly: true, signal }));
    checkAbort(signal);
    if (!video) continue;
    requireValue(video.documentId === id, "Survey document GET returned another identity");
    requireValue(!videos.some((item) => item.path === video.path), "Survey contains duplicate logical video documents");
    validateBlob(await query(`/blobs/${video.blobId}`, undefined, { maxAgeMs: 0, networkOnly: true, signal }), video);
    checkAbort(signal);
    videos.push(video);
  }
  requireValue(videos.length === 2, "Native survey publication pending: both accepted camera documents are required");
  return videos.sort((a, b) => a.path.localeCompare(b.path));
}

async function listSurveyDocuments(signal: AbortSignal, query: Query): Promise<string[]> {
  const ids = new Set<string>(), cursors = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 5; page++) {
    checkAbort(signal);
    const listed = candidates(await query("/documents", { entity_type: "site", entity_id: SURVEY_SITE, limit: 100, cursor }, { maxAgeMs: 0, networkOnly: true, signal }));
    checkAbort(signal);
    listed.ids.forEach((id) => ids.add(id));
    requireValue(ids.size <= 24, "Survey candidate count exceeds the review bound");
    if (listed.cursor === null) return [...ids];
    requireValue(listed.cursor.length <= 2048 && !cursors.has(listed.cursor), "Survey pagination repeated or returned an invalid cursor");
    cursors.add(listed.cursor);
    cursor = listed.cursor;
  }
  throw new Error("Survey discovery exceeded five pages; publication remains pending");
}

export function hostedSurveyUrl(video: SurveyVideo): string {
  requireValue(UUID.test(video.blobId), "Survey blob identity is invalid");
  return `/api/v1/blobs/${video.blobId}/content`;
}

export async function desktopSurveyUrl(video: SurveyVideo, signal: AbortSignal,
  invoke: (command: string, args: { documentId: string }) => Promise<unknown> = async (command, args) =>
    (await import("@tauri-apps/api/core")).invoke<unknown>(command, args)): Promise<string> {
  checkAbort(signal);
  requireValue(UUID.test(video.documentId), "Survey document identity is invalid");
  let raw: unknown;
  try { raw = await invoke("os_survey_media", { documentId: video.documentId }); }
  catch (error) { throw toOsError(error); }
  checkAbort(signal);
  const bytes = binaryBytes(raw);
  requireValue(bytes.byteLength <= MAX_BLOB && bytes.byteLength === video.size, "Survey media size differs from the accepted video");
  requireValue(await sha256(bytes) === video.sha256, "Survey media content hash differs from the accepted video");
  checkAbort(signal);
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "video/mp4" }));
}

function binaryBytes(raw: unknown): Uint8Array {
  if (Object.prototype.toString.call(raw) === "[object ArrayBuffer]") return new Uint8Array(raw as ArrayBuffer);
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  throw new Error("Native survey media returned an unsupported binary response");
}
