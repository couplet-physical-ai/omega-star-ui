// Core files for the plugin host (coreUpload/coreBlob): raw bytes, not JSON. Browser builds fetch on this
// origin with the session cookie (the dev server's /os-api adds its key); the desktop app asks Rust.
import { checkBlobId, inlineBlobType, type CoreBlob, type UploadMeta } from "@exowatt/omegastar-sdk";
import { isDesktop } from ".";
import { asConnectError, ConnectError, failure, type Reply } from "./connect";
import { isWebDeploy } from "./platform";

/** The two byte calls; the paths are fixed (`/blobs`, `/blobs/<uuid>/content`), nothing else is reachable. */
export interface BlobIO {
  upload(bytes: Uint8Array, meta: UploadMeta): Promise<CoreBlob>;
  /** Typed only when a raster image: an object URL of HTML or SVG would run on this origin (`inlineBlobType`). */
  content(id: string): Promise<Blob>;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type Invoke = (command: string, args?: unknown, opts?: { headers: Record<string, string> }) => Promise<unknown>;

/** 64 MiB over a VPN takes a while; JSON calls keep their 20 s. */
const TIMEOUT_MS = 180_000;

const uploadHeaders = (meta: UploadMeta, typeHeader: string): Record<string, string> => ({
  [typeHeader]: meta.contentType,
  "x-blob-kind": meta.kind,
  ...(meta.filename ? { "x-filename": meta.filename } : {}),
});

async function fetchOk(f: Fetch, url: string, init: RequestInit): Promise<Response> {
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await f(url, { ...init, credentials: "same-origin", signal: ctl.signal });
    if (res.ok) return res;
    const text = await res.text().catch(() => "");
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* not JSON: keep the text */
    }
    throw failure(res.status, body, Date.now() - t0);
  } catch (e) {
    if (e instanceof ConnectError) throw e;
    const timeout = ctl.signal.aborted;
    throw new ConnectError({ code: timeout ? "timeout" : "network", message: timeout ? "Omega Star didn't answer in time" : "Can't reach Omega Star", hint: "Check you're on the Exowatt network or VPN, then try again.", ms: Date.now() - t0 });
  } finally {
    clearTimeout(timer);
  }
}

/** Browser builds: `base` is `/api/v1` (deployed web app) or `/os-api` (the dev server's proxy). */
export function fetchBlobIO(base: string, f: Fetch = (u, i) => fetch(u, i)): BlobIO {
  return {
    async upload(bytes, meta) {
      const res = await fetchOk(f, `${base}/blobs`, { method: "POST", headers: { Accept: "application/json", ...uploadHeaders(meta, "Content-Type") }, body: bytes as BodyInit });
      return (await res.json()) as CoreBlob;
    },
    async content(id) {
      const res = await fetchOk(f, `${base}/blobs/${checkBlobId(id)}/content?stream=true`, { method: "GET" });
      return new Blob([await res.arrayBuffer()], { type: inlineBlobType(res.headers.get("Content-Type")) });
    },
  };
}

const tauriInvoke: Invoke = async (command, args, opts) => (await import("@tauri-apps/api/core")).invoke(command, args as never, opts);

function binary(raw: unknown): Uint8Array<ArrayBuffer> {
  if (Object.prototype.toString.call(raw) === "[object ArrayBuffer]") return new Uint8Array(raw as ArrayBuffer);
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer as ArrayBuffer, raw.byteOffset, raw.byteLength);
  if (Array.isArray(raw)) return Uint8Array.from(raw as number[]);
  throw new ConnectError({ code: "error", message: "The desktop app sent the file in an unknown form", hint: "Update Omega Star, then try again." });
}

/** Desktop: Rust sends the bytes with the keychain token (connections.rs `omegastar_blob_*`). */
export function tauriBlobIO(invoke: Invoke = tauriInvoke): BlobIO {
  const call = <T>(command: string, args?: unknown, opts?: { headers: Record<string, string> }) => (invoke(command, args, opts) as Promise<T>).catch((e: unknown) => Promise.reject(asConnectError(e)));
  return {
    // Tauri reads a raw IPC body only as application/octet-stream, so the file's type travels as x-content-type.
    upload: async (bytes, meta) => (await call<Reply>("omegastar_blob_upload", bytes, { headers: uploadHeaders(meta, "x-content-type") })).body as CoreBlob,
    async content(id) {
      const blobId = checkBlobId(id);
      const [meta, raw] = await Promise.all([
        call<Reply>("omegastar_request", { args: { method: "GET", path: `/api/v1/blobs/${blobId}`, body: null } }),
        call<unknown>("omegastar_blob_content", { id: blobId }),
      ]);
      return new Blob([binary(raw)], { type: inlineBlobType((meta.body as CoreBlob).content_type) });
    },
  };
}

/** This window's byte path: the desktop app's Rust, else same-origin fetch. */
export const defaultBlobIO = (): BlobIO => (isDesktop ? tauriBlobIO() : fetchBlobIO(isWebDeploy ? "/api/v1" : "/os-api"));
