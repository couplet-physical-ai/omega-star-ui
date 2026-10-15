// The two outside connections (Omegastar and a site's EMS), for the Commission and Sites pages.
// Calls go through Rust (client/app/src-tauri/src/connections.rs): Omegastar sends no CORS headers, a
// site EMS is often https://<ip> with its own CA, and keys stay in the keychain. In a plain
// browser there is no Rust, so live calls fail with code "needs_desktop" and the pages use demo
// mode. The web build (served by Omegastar at /app/) calls Omegastar on its own origin instead,
// signed in by the SSO cookie; the site EMS still needs the desktop app there.

import { isDesktop } from ".";
import { isWebDeploy } from "./platform";

export type Service = "omegastar" | "site-ems";

export interface Reply {
  status: number;
  /** JSON when the server sent JSON, else the text (an SVG label). */
  body: unknown;
  contentType: string;
  ms: number;
}

/** What a failed call looks like everywhere: the page, the tools, the log. status 0 = no answer. */
export class ConnectError extends Error {
  status: number;
  code: string;
  hint: string;
  body: unknown;
  ms: number;
  constructor(e: { status?: number; code?: string; message?: string; hint?: string; body?: unknown; ms?: number }) {
    super(e.message || "the call failed");
    this.name = "ConnectError";
    this.status = typeof e.status === "number" ? e.status : 0;
    this.code = e.code || "error";
    this.hint = e.hint || "";
    this.body = e.body;
    this.ms = typeof e.ms === "number" ? e.ms : 0;
  }
  toJSON() {
    return { status: this.status, code: this.code, message: this.message, hint: this.hint };
  }
}

/** Anything thrown, as a ConnectError (Rust rejects with a plain object). */
export function asConnectError(e: unknown): ConnectError {
  if (e instanceof ConnectError) return e;
  if (e && typeof e === "object" && "code" in e && "message" in e) return new ConnectError(e as ConnectError);
  return new ConnectError({ code: "error", message: e instanceof Error ? e.message : String(e), hint: "Retry; it is safe, every step is idempotent." });
}

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const COMMAND: Record<Service, string> = { omegastar: "omegastar_request", "site-ems": "site_ems_request" };

/** One call. Resolves with the 2xx answer; rejects with a ConnectError. */
export async function request(service: Service, method: Method, path: string, body?: unknown): Promise<Reply> {
  if (!isDesktop && isWebDeploy && service === "omegastar") return sameOriginRequest(method, path, body);
  if (!isDesktop)
    throw new ConnectError({
      code: "needs_desktop",
      message: `Live calls to ${service === "omegastar" ? "Omegastar" : "the site EMS"} need the Omega Star desktop app`,
      hint: "In a browser, use demo mode (Settings › Connections › Mode), or open this page in the desktop app.",
    });
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<Reply>(COMMAND[service], { args: { method, path, body: body ?? null } });
  } catch (e) {
    throw asConnectError(e);
  }
}

const TIMEOUT_MS = 20_000;
const CODES: Record<number, string> = { 400: "bad_request", 401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "conflict", 422: "unprocessable", 429: "rate_limited" };
const HINTS: Record<number, string> = {
  401: "Your Omegastar session ended. Reload the page to sign in again.",
  403: "You're signed in but may not do this. Ask an Omegastar admin for access.",
  404: "Not found. Check the QR and that the unit has a provisioning in Omegastar.",
  409: "It conflicts with what the server already has. Read the message, fix the record, then Retry.",
  422: "The server couldn't accept the document. Check the provisioning's fields in Omegastar.",
  429: "Rate limited. Wait a moment, then Retry.",
};
const RETRY = "Retry; it is safe, every step is idempotent.";
const codeFor = (status: number) => CODES[status] ?? (status >= 500 ? "server_error" : "http_error");
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Omegastar's {error: {code, message, hint}} (or a bare {code, message, hint}) from a failed answer. */
function failure(status: number, body: unknown, ms: number): ConnectError {
  const o = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const e = (o.error && typeof o.error === "object" ? o.error : o) as Record<string, unknown>;
  const message = str(e.message) ?? str(o.error) ?? (typeof body === "string" ? str(body.slice(0, 300)) : undefined);
  return new ConnectError({
    status,
    code: str(e.code) ?? codeFor(status),
    message: message ?? `Omegastar answered ${status}`,
    hint: str(e.hint) ?? HINTS[status] ?? RETRY,
    body,
    ms,
  });
}

/** The web build's Omegastar call: `path` on this origin, with the session cookie (no key, no Rust). */
export async function sameOriginRequest(method: Method, path: string, body?: unknown): Promise<Reply> {
  if (!path.startsWith("/api/v1/") || path.includes("#") || path.split("?")[0].split("/").some((s) => s === "." || s === ".."))
    throw new ConnectError({ code: "bad_request", message: `${JSON.stringify(path)} isn't under /api/v1/`, hint: "Paths start with /api/v1/ and stay under it, e.g. /api/v1/p3/resolve?qr=…." });
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    const headers: Record<string, string> = body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" };
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin", signal: ctl.signal });
  } catch (e) {
    const timeout = ctl.signal.aborted;
    throw new ConnectError({
      code: timeout ? "timeout" : "network",
      message: timeout ? "Omegastar didn't answer in time" : "The call to Omegastar failed",
      hint: "Check the network (Omegastar is only reachable from the office), then Retry.",
      body: e instanceof Error ? e.message : String(e),
      ms: Date.now() - t0,
    });
  } finally {
    clearTimeout(timer);
  }
  const contentType = res.headers.get("Content-Type") ?? "";
  const text = await res.text().catch(() => "");
  let parsed: unknown = text;
  if (text && /json/i.test(contentType)) {
    try {
      parsed = JSON.parse(text);
    } catch {
      /* not JSON after all: keep the text */
    }
  }
  const ms = Date.now() - t0;
  if (!res.ok) throw failure(res.status, parsed, ms);
  return { status: res.status, body: parsed, contentType, ms };
}

/** Forget the site's cached sign-in (the next call signs in again). */
export async function resetSiteLogin(): Promise<void> {
  if (!isDesktop) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("connections_reset").catch(() => {});
}
