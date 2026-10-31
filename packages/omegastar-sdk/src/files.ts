// Files (`coreUpload`, `coreBlob`): what every host checks before bytes leave the window. The server's own
// limits are the same (`POST /api/v1/blobs`: raw bytes, at most 64 MiB, `x-filename`, `x-blob-kind`).
import { OmegastarRequestError } from "./errors";
import type { UploadData, UploadMeta, UploadOptions } from "./types";

/** The largest file Omega Star stores (64 MiB), checked before anything is sent. */
export const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = new Set(["blob", "record"]);
const MIME = /^[!#$%&'*+.^_`|~0-9a-z-]+\/[!#$%&'*+.^_`|~0-9a-z-]+(\s*;[\x20-\x7e]*)?$/i;

const refuse = (message: string, hint: string): never => {
  throw new OmegastarRequestError({ status: 0, code: "bad_request", message, hint });
};

/** Raster image types a browser draws without running anything (not SVG); `GET /blobs/{id}/content` shows only these inline. */
const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
const OCTETS = "application/octet-stream";

/** The media type a stored file may carry in this window: an inline raster image type, else `application/octet-stream`. */
export function inlineBlobType(type: string | null | undefined): string {
  const essence = (type ?? "").split(";")[0].trim().toLowerCase();
  return INLINE_TYPES.has(essence) ? essence : OCTETS;
}

/** `blob` retyped by `inlineBlobType`, so an object URL of it never renders HTML, SVG or script on the app's origin. */
export function inertBlob(blob: Blob): Blob {
  const type = inlineBlobType(blob.type);
  return type === blob.type ? blob : new Blob([blob], { type });
}

/** `id` when it is a blob id (a UUID), else a client-side `bad_request` (nothing is sent). */
export function checkBlobId(id: unknown): string {
  return typeof id === "string" && UUID.test(id) ? id.toLowerCase() : refuse("That isn't a file id", `Blob ids are UUIDs; got ${JSON.stringify(id)}.`);
}

const isBlob = (d: unknown): d is Blob => !!d && typeof (d as Blob).arrayBuffer === "function" && typeof (d as Blob).size === "number";
const isArrayBuffer = (d: unknown): d is ArrayBuffer => Object.prototype.toString.call(d) === "[object ArrayBuffer]";

function sizeOf(data: UploadData): number {
  if (isBlob(data)) return data.size;
  if (isArrayBuffer(data) || ArrayBuffer.isView(data)) return data.byteLength;
  return refuse("That isn't a file", "Pass a File, Blob, ArrayBuffer or Uint8Array.");
}

const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} MiB`;

function checkSize(size: number): void {
  if (size <= MAX_UPLOAD_BYTES) return;
  throw new OmegastarRequestError({ status: 0, code: "too_large", message: `That file is ${mb(size)}; Omega Star stores files up to 64 MiB`, hint: "Pick a smaller file (64 MiB at most)." });
}

/** A header-safe filename: accents dropped, anything outside printable ASCII becomes `_`, ≤ 255 characters. */
export function headerFilename(name: string): string | undefined {
  const ascii = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_").trim();
  return ascii ? ascii.slice(0, 255) : undefined;
}

function metaOf(data: UploadData, opts: UploadOptions): UploadMeta {
  const kind = opts.kind ?? "blob";
  if (!KINDS.has(kind)) refuse(`"${String(kind)}" isn't a file kind`, 'Use kind "blob" or "record".');
  const name = opts.filename ?? (typeof (data as File).name === "string" ? (data as File).name : undefined);
  const type = (opts.contentType ?? (isBlob(data) ? data.type : "")).trim();
  const filename = name === undefined ? undefined : headerFilename(name);
  return { ...(filename ? { filename } : {}), contentType: MIME.test(type) ? type : "application/octet-stream", kind };
}

/** Tight bytes (offset 0, whole buffer), so every transport can send them as-is. */
async function bytesOf(data: UploadData): Promise<Uint8Array> {
  if (isBlob(data)) return new Uint8Array(await data.arrayBuffer());
  const view = isArrayBuffer(data) ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return view.byteOffset === 0 && view.byteLength === view.buffer.byteLength ? view : view.slice();
}

/** Checks and normalizes one upload; refuses (status 0) before reading a file that is too large. */
export async function uploadInput(data: UploadData, opts: UploadOptions = {}): Promise<{ bytes: Uint8Array; meta: UploadMeta }> {
  checkSize(sizeOf(data));
  const meta = metaOf(data, opts);
  return { bytes: await bytesOf(data), meta };
}
