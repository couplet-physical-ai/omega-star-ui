import { OsError } from "../../omega/data";
import { browserMediaUrl, desktopMediaUrl, isDesktop, sha256, type MediaBlob } from "./media";
import { MAX_MEDIA } from "./evidence";

export interface SurveyFile { url: string; text: string }

/** The file arrived but isn't the one the survey recorded: said in words, never retried blindly. */
export class SurveyFileError extends Error {
  constructor(message: string, readonly fix: string) {
    super(message);
    this.name = "SurveyFileError";
  }
}
const MISMATCH = "The file doesn't match what the survey recorded, so it isn't shown.";

/**
 * The server sent the browser to the file store instead of streaming it (a server without `stream=true`):
 * the browser can't read that answer, so retrying can't help. Said plainly, with the way that works (R4a-02).
 */
export class BrowserScanError extends Error {
  constructor() {
    super("The 3D scan can't load in the browser yet.");
    this.name = "BrowserScanError";
  }
}
const mismatch = (detail: string) => new SurveyFileError(MISMATCH, detail);

/** Only verified CSV bytes become a preview/download; credentials never enter a URL. */
export async function loadSurveyFile(documentId: string, blob: MediaBlob, signal: AbortSignal): Promise<SurveyFile> {
  if (blob.contentType !== "text/csv" || !Number.isSafeInteger(blob.size) || blob.size <= 0 || blob.size > MAX_MEDIA) {
    throw new SurveyFileError("This scan file can't be previewed here.", "Unsupported survey file or size.");
  }
  signal.throwIfAborted();
  if (isDesktop()) return desktopFile(documentId, blob, signal);
  // stream=true: the bytes come through Omega Star (an S3 redirect carries no CORS headers for fetch).
  // redirect "manual": a server that ignores stream=true answers with a redirect the page can't follow; say so, don't fail as "network".
  const response = await fetch(`${browserMediaUrl(blob.blobId)}?stream=true`, { credentials: "same-origin", redirect: "manual", signal });
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) throw new BrowserScanError();
  if (!response.ok) throw new OsError(`Survey file unavailable (${response.status}); check your sign-in and retry.`, response.status);
  if (response.headers.get("content-type")?.split(";")[0].trim() !== "text/csv") throw mismatch("Survey file is not CSV.");
  const bytes = await boundedBytes(response, blob.size, signal);
  if (await sha256(bytes) !== blob.sha256) throw mismatch("Survey file hash differs from its document.");
  signal.throwIfAborted();
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "text/csv" }));
  return { text, url };
}

async function desktopFile(documentId: string, blob: MediaBlob, signal: AbortSignal): Promise<SurveyFile> {
  const url = await desktopMediaUrl(documentId, blob, signal);
  try {
    const response = await fetch(url, { signal });
    const text = await response.text();
    signal.throwIfAborted();
    return { url, text };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

async function boundedBytes(response: Response, size: number, signal: AbortSignal): Promise<Uint8Array> {
  if (Number(response.headers.get("content-length")) > size) throw mismatch("Survey file exceeds its declared size.");
  if (!response.body) throw mismatch("Survey file has no content.");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > size) throw mismatch("Survey file exceeds its declared size.");
      bytes.set(value, offset);
      offset += value.length;
    }
    if (offset !== size) throw mismatch("Survey file size differs from its document.");
    return bytes;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
