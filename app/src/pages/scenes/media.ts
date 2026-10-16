// Where a document's video blob plays from. Browser builds stream /blobs/{id}/content with the
// person's cookie (or the dev proxy's key); the desktop app asks Rust, which holds the token.

import { toOsError } from "../../omega/data";
import { isWebDeploy } from "../../omega/platform";
import { isUuid, MAX_MEDIA } from "./evidence";

export interface MediaBlob { blobId: string; sha256: string; size: number; contentType: string }
type Invoke = (command: string, args: { documentId: string; blobId: string }) => Promise<unknown>;

export const isDesktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Same-origin content URL for browser builds (deployed /api/v1, else the dev proxy's /os-api). */
export function browserMediaUrl(blobId: string): string {
  if (!isUuid(blobId)) throw new Error("Blob id is not a UUID");
  return `${isWebDeploy ? "/api/v1" : "/os-api"}/blobs/${blobId}/content`;
}

const tauriInvoke: Invoke = async (command, args) => (await import("@tauri-apps/api/core")).invoke<unknown>(command, args);

/** Desktop: Rust checks the person, the document's declared hash and size, then returns the bytes. */
export async function desktopMediaUrl(documentId: string, blob: MediaBlob, signal: AbortSignal, invoke: Invoke = tauriInvoke): Promise<string> {
  signal.throwIfAborted();
  if (!isUuid(documentId) || !isUuid(blob.blobId)) throw new Error("Document or blob id is not a UUID");
  let raw: unknown;
  try {
    raw = await invoke("os_survey_media", { documentId, blobId: blob.blobId });
  } catch (error) {
    throw toOsError(error);
  }
  signal.throwIfAborted();
  const bytes = binaryBytes(raw);
  if (bytes.byteLength > MAX_MEDIA || bytes.byteLength !== blob.size) throw new Error("Media size differs from its document");
  if ((await sha256(bytes)) !== blob.sha256) throw new Error("Media content hash differs from its document");
  signal.throwIfAborted();
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: blob.contentType }));
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

function binaryBytes(raw: unknown): Uint8Array {
  if (Object.prototype.toString.call(raw) === "[object ArrayBuffer]") return new Uint8Array(raw as ArrayBuffer);
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  throw new Error("Desktop media returned an unsupported binary response");
}
