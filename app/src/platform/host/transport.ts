// The host's transport (CONTRACT §4.3, §7.1): config APIs at /api/v1/x/<slug>/…, core routes under /api/v1,
// all through connect.ts (Rust with the keychain token on desktop, the session cookie on the web); files
// (raw bytes) through omega/blobs.ts on the same two paths.
import { OmegastarRequestError, type HostTransport, type HttpMethod } from "@exowatt/omegastar-sdk";
import { defaultBlobIO, type BlobIO } from "../../omega/blobs";
import { request, type Reply, type Service } from "../../omega/connect";
import type { ApiDetail, ApiSpec } from "../types";

export type Send = (service: Service, method: HttpMethod, path: string, body?: unknown) => Promise<Reply>;

/** How long an API's spec (for endpoint methods) is trusted before it is fetched again. */
export const SPEC_TTL_MS = 60_000;
const enc = encodeURIComponent;

const refuse = (path: string): never => {
  throw new OmegastarRequestError({ status: 0, code: "bad_request", message: "That address isn't one a plugin can call", hint: path });
};

/** A relative path with no `.`/`..` segments and no fragment (`?query` allowed). */
function checkRelative(path: string): string {
  const p = path.split("?")[0];
  if (path.includes("#") || p.startsWith("/") || p.split("/").some((s) => s === "." || s === "..")) refuse(path);
  return path;
}

/** A core path: starts with one `/`, then a relative path. */
const checkCore = (path: string): string => (path.startsWith("/") && !path.startsWith("//") ? `/${checkRelative(path.slice(1))}` : refuse(path));

/** `GET` for collections and query endpoints; the spec's method (default `POST`) for the rest. */
export function methodIn(spec: ApiSpec, name: string): HttpMethod {
  if (spec.collections?.[name]) return "GET";
  const ep = spec.endpoints?.[name];
  if (!ep) throw new OmegastarRequestError({ status: 404, code: "not_found", message: `No endpoint "${name}" in API "${spec.slug}"`, hint: `GET /api/v1/platform/apis/${spec.slug}/docs.md lists its names.` });
  return ep.kind === "query" ? "GET" : (ep.method ?? "POST");
}

export function createTransport(send: Send = request, now: () => number = Date.now, blobs?: BlobIO): HostTransport {
  const io = () => blobs ?? defaultBlobIO();
  const call = async <T>(method: HttpMethod, path: string, body?: unknown) => (await send("omegastar", method, path, body)).body as T;
  const specs = new Map<string, { at: number; p: Promise<ApiSpec> }>();
  const spec = (slug: string): Promise<ApiSpec> => {
    const hit = specs.get(slug);
    if (hit && now() - hit.at < SPEC_TTL_MS) return hit.p;
    const p = call<ApiDetail>("GET", `/api/v1/platform/apis/${enc(slug)}`).then((d) => d.spec);
    specs.set(slug, { at: now(), p });
    p.catch(() => specs.get(slug)?.p === p && specs.delete(slug));
    return p;
  };
  return {
    api: async <T>(slug: string, method: HttpMethod, path: string, body?: unknown) => call<T>(method, `/api/v1/x/${enc(slug)}/${checkRelative(path)}`, body),
    methodOf: async (slug, name) => methodIn(await spec(slug), name),
    core: async <T>(method: HttpMethod, path: string, body?: unknown) => call<T>(method, `/api/v1${checkCore(path)}`, body),
    upload: (bytes, meta) => io().upload(bytes, meta),
    blob: (id) => io().content(id),
  };
}
