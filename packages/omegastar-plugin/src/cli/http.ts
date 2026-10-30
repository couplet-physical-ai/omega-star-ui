// Talking to Omegastar from the CLI: server URL, the caller's key (Bearer), and the platform error shape.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_SERVER = "https://omegastar.exowatt.com";
export const KEY_FILE = join(homedir(), ".config", "omegastar", "key");

export class OmegastarHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly hint?: string,
  ) {
    super(message);
  }
}

export function serverUrl(flag: string | undefined): string {
  const url = flag || process.env.OMEGASTAR_URL || DEFAULT_SERVER;
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--; // trailing slashes off, without a /\/+$/ rescan per slash
  return url.slice(0, end);
}

/** The key from `OMEGASTAR_KEY`, else `~/.config/omegastar/key`. */
export function readKey(file = KEY_FILE): string {
  const env = process.env.OMEGASTAR_KEY?.trim();
  if (env) return env;
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  throw new Error(`no Omegastar key: set OMEGASTAR_KEY or write it to ${file} (an SSO-minted key; self-minted keys can't publish)`);
}

export interface Client {
  server: string;
  json<T>(method: string, path: string, body?: unknown): Promise<T>;
  text(path: string): Promise<string>;
  upload<T>(path: string, bytes: Uint8Array, contentType: string): Promise<T>;
}

async function failure(res: Response): Promise<OmegastarHttpError> {
  const text = await res.text();
  try {
    const e = (JSON.parse(text) as { error: { code: string; message: string; hint?: string } }).error;
    return new OmegastarHttpError(res.status, e.code, e.message, e.hint);
  } catch {
    return new OmegastarHttpError(res.status, `http_${res.status}`, text.slice(0, 300) || res.statusText);
  }
}

/** A client for `<server>/api/v1`. Every call is bounded by `timeoutMs`. */
export function client(server: string, key: string, timeoutMs = 120_000): Client {
  const call = async (method: string, path: string, body?: BodyInit, type?: string): Promise<Response> => {
    const headers: Record<string, string> = { Authorization: `Bearer ${key}`, Accept: "application/json" };
    if (type) headers["Content-Type"] = type;
    const res = await fetch(`${server}/api/v1${path}`, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw await failure(res);
    return res;
  };
  const parse = async <T>(res: Response): Promise<T> => (res.status === 204 ? (null as T) : ((await res.json()) as T));
  return {
    server,
    json: async (method, path, body) => parse(await call(method, path, body === undefined ? undefined : JSON.stringify(body), body === undefined ? undefined : "application/json")),
    text: async (path) => (await call("GET", path)).text(),
    upload: async (path, bytes, type) => parse(await call("POST", path, new Blob([bytes as Uint8Array<ArrayBuffer>]), type)),
  };
}

export function describeError(e: unknown): string {
  if (!(e instanceof OmegastarHttpError)) return e instanceof Error ? e.message : String(e);
  const hint = e.hint ? `\n  hint: ${e.hint}` : "";
  const extra = e.code === "not_verified" ? "\n  this key is not owner-verified: use an SSO-minted key" : "";
  return `Omegastar ${e.status} ${e.code}: ${e.message}${hint}${extra}`;
}
