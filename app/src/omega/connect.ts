// The two outside connections (Omegastar and a site's EMS), for the Commission and Sites pages.
// Calls go through Rust (client/app/src-tauri/src/connections.rs): Omegastar sends no CORS headers, a
// site EMS is often https://<ip> with its own CA, and keys stay in the keychain. In a plain
// browser there is no Rust, so live calls fail with code "needs_desktop" and the pages use demo
// mode.

import { isDesktop } from ".";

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

/** Forget the site's cached sign-in (the next call signs in again). */
export async function resetSiteLogin(): Promise<void> {
  if (!isDesktop) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("connections_reset").catch(() => {});
}
