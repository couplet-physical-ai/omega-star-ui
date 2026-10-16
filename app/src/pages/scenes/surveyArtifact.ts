import { browserMediaUrl, desktopMediaUrl, isDesktop, sha256, type MediaBlob } from "./media";
import { MAX_MEDIA } from "./evidence";

export interface SurveyFile { url: string; text: string }

/** Only verified CSV bytes become a preview/download; credentials never enter a URL. */
export async function loadSurveyFile(documentId: string, blob: MediaBlob, signal: AbortSignal): Promise<SurveyFile> {
  if (blob.contentType !== "text/csv" || !Number.isSafeInteger(blob.size) || blob.size <= 0 || blob.size > MAX_MEDIA) {
    throw new Error("Unsupported survey file or size");
  }
  signal.throwIfAborted();
  if (isDesktop()) return desktopFile(documentId, blob, signal);
  const response = await fetch(browserMediaUrl(blob.blobId), { credentials: "same-origin", signal });
  if (!response.ok) throw new Error("Survey file unavailable; check your sign-in and retry.");
  if (response.headers.get("content-type")?.split(";")[0].trim() !== "text/csv") throw new Error("Survey file is not CSV.");
  const bytes = await boundedBytes(response, blob.size, signal);
  if (await sha256(bytes) !== blob.sha256) throw new Error("Survey file hash differs from its document.");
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
  if (Number(response.headers.get("content-length")) > size) throw new Error("Survey file exceeds its declared size.");
  if (!response.body) throw new Error("Survey file has no content.");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > size) throw new Error("Survey file exceeds its declared size.");
      bytes.set(value, offset);
      offset += value.length;
    }
    if (offset !== size) throw new Error("Survey file size differs from its document.");
    return bytes;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
