// The two outside connections (Omegastar and a site's EMS), for the Commission and Sites pages.
// Calls go through Rust (app/src-tauri/src/connections.rs): Omegastar sends no CORS headers, a
// site EMS is often https://<ip> with its own CA, and keys stay in the keychain. In a plain
// browser there is no Rust, so live calls fail with code "needs_desktop" and the pages say so (demo
// the offline demo uses a local backend). The web build (served by Omegastar at /app/) calls Omegastar on its own origin instead,
// signed in by the SSO cookie; the site EMS still needs the desktop app there. On the devbox's dev
// server with OMEGA_DEV_PROXY=1, calls go through its proxy (devProxy.ts).

import { isDesktop } from ".";
import { caps, isWebDeploy } from "./platform";
import { isDemoMode } from "../demo/mode";
import { demoRequest } from "../demo/request";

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

/** No advice of the server's own: a read may simply go again; a write may have landed, so look first. */
const RETRY = "Try again in a moment.";
const LOOK = "It may have gone through. Check before you try again.";
/** A message for an answer with none of its own: never "HTTP 502". */
const said = (status: number) => (status >= 500 ? "Something went wrong on the server" : status === 404 ? "It wasn't found" : status === 401 ? "Your sign-in expired" : status === 403 ? "Your account can't do this" : "The request didn't go through");

/** Anything thrown, as a ConnectError (Rust rejects with a plain object). */
export function asConnectError(e: unknown): ConnectError {
  if (e instanceof ConnectError) return e;
  if (e && typeof e === "object" && "code" in e && "message" in e) return new ConnectError(e as ConnectError);
  return new ConnectError({ code: "error", message: e instanceof Error ? e.message : String(e), hint: RETRY });
}

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const COMMAND: Record<Service, string> = { omegastar: "omegastar_request", "site-ems": "site_ems_request" };

// ---------- the dev proxy (browser on the dev server only) ----------

/** What the dev server says about its proxy (/__dev/status): never a key. */
export interface DevProxy {
  enabled: boolean;
  /** The Omegastar host it forwards to, e.g. 127.0.0.1:8080 */
  omegastar: string | null;
  /** The ems_site_ids it reaches. */
  ems: string[];
  writes: boolean;
  /** The sim driver's files (events with reasons, the units it drives) are readable. */
  sim?: boolean;
}

let dev: DevProxy | null = null;

/** Asks the dev server whether its proxy is on; in the desktop app or a built page this is null without asking. */
export async function probeDevProxy(get: (url: string) => Promise<Response> = fetch, isDev: boolean = import.meta.env.DEV): Promise<DevProxy | null> {
  dev = null;
  if (isDemoMode() || isDesktop || !isDev) return null;
  try {
    const r = await get("/__dev/status");
    const j = r.ok && (r.headers.get("content-type") ?? "").includes("json") ? ((await r.json()) as DevProxy) : null;
    if (j?.enabled === true && Array.isArray(j.ems)) dev = j;
  } catch {
    /* no dev server proxy: behave as a plain browser */
  }
  return dev;
}

/** The proxy, when this page is using it (a browser on the dev server with OMEGA_DEV_PROXY=1). */
export const devProxy = (): DevProxy | null => (isDesktop ? null : dev);

/** For tests. */
export const setDevProxy = (d: DevProxy | null) => void (dev = d);

/** The sim driver's events for a system, newest first, through the dev proxy; null where there is none. */
export async function devSimEvents(systemId: string, limit = 200): Promise<Record<string, unknown>[] | null> {
  if (isDemoMode() || !devProxy()?.sim) return null;
  const r = await fetch(`/__dev/simlog?system_id=${encodeURIComponent(systemId)}&limit=${limit}`).catch(() => null);
  return r?.ok ? (((await r.json()) as { items?: Record<string, unknown>[] }).items ?? []) : null;
}

/** Which systems the sim driver drives (from its state file), through the dev proxy; null where there is none. */
export async function devSimUnits(): Promise<string[] | null> {
  if (isDemoMode() || !devProxy()?.sim) return null;
  const r = await fetch("/__dev/sim/state").catch(() => null);
  return r?.ok ? (((await r.json()) as { units?: string[] }).units ?? []) : null;
}

/** A failed answer's body as a ConnectError: Omegastar's {error}, FastAPI's {detail, code}, or the proxy's own. */
function errorFrom(status: number, body: unknown, ms: number): ConnectError {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const e = (b.error && typeof b.error === "object" ? b.error : {}) as Record<string, unknown>;
  const detail = typeof b.detail === "string" ? b.detail : Array.isArray(b.detail) ? "Some details weren't accepted" : undefined;
  return new ConnectError({
    status,
    code: String(e.code ?? b.code ?? "error"),
    message: String(e.message ?? detail ?? said(status)),
    hint: String(e.hint ?? ""),
    body,
    ms,
  });
}

async function viaDevProxy(d: DevProxy, service: Service, method: Method, path: string, body: unknown, emsSite: string | undefined): Promise<Reply> {
  const rest = path.replace(/^\/api\/v1/, "");
  const site = emsSite ?? d.ems[0];
  if (service === "site-ems" && !site)
    throw new ConnectError({
      code: "not_configured",
      message: "This test server isn't connected to a site controller",
      hint: "Ask whoever runs this test server to connect a site, or open this page in the desktop app.",
    });
  const url = service === "omegastar" ? `/__dev/omegastar${rest}` : `/__dev/ems/${encodeURIComponent(site!)}${rest}`;
  const t0 = performance.now();
  const r = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch((e) => {
    throw new ConnectError({ code: "unreachable", message: "The test server didn't answer", hint: "Check your connection, then try again.", body: String(e) });
  });
  const ms = Math.round(performance.now() - t0);
  const type = r.headers.get("content-type") ?? "";
  const parsed = type.includes("json") ? await r.json().catch(() => null) : await r.text();
  if (!r.ok) throw errorFrom(r.status, parsed, ms);
  return { status: r.status, body: parsed, contentType: type, ms };
}

// ---------- calls ----------

/**
 * `npm run dev` in a plain browser (no desktop app, no dev proxy, not the hosted build): Omegastar
 * reads go through the data layer's /os-api proxy, so pages load; writes still need an app.
 */
export const devBrowserReads = (): boolean => !isDemoMode() && !isDesktop && !isWebDeploy && !devProxy() && !!import.meta.env?.DEV && import.meta.env.MODE !== "test";

async function devRead(path: string): Promise<Reply> {
  const { data } = await import("./data");
  const t0 = performance.now();
  const [p, qs] = path.split("?");
  const body = await data.query(p, Object.fromEntries(new URLSearchParams(qs ?? "")), { networkOnly: true }).catch((e: unknown) => {
    throw asConnectError(e);
  });
  return { status: 200, body, contentType: "application/json", ms: Math.round(performance.now() - t0) };
}

/** One call. Resolves with the 2xx answer; rejects with a ConnectError. `emsSite` picks the site EMS when more than one is reachable. */
export async function request(service: Service, method: Method, path: string, body?: unknown, opts: { emsSite?: string } = {}): Promise<Reply> {
  if (isDemoMode()) {
    const result = demoRequest(service, method, path, body);
    if ("error" in result) throw new ConnectError(result.error);
    return result.reply;
  }
  const d = devProxy();
  if (d) return viaDevProxy(d, service, method, path, body, opts.emsSite);
  if (!isDesktop && isWebDeploy && service === "omegastar") return sameOriginRequest(method, path, body);
  if (service === "omegastar" && method === "GET" && devBrowserReads()) return devRead(path);
  if (!isDesktop || (service === "site-ems" && !caps.directSiteEms))
    throw new ConnectError({
      code: "needs_desktop",
      message: service === "omegastar" ? "This needs the Omega Star desktop app" : "Reaching a site controller needs the Omega Star desktop app",
      hint: "Open this page in the desktop app.",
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
  401: "Your sign-in expired. Reload the page to sign in again.",
  403: "Your account can't do this. Ask an Omega Star admin for access.",
  404: "It wasn't found. Check the label, then try again.",
  409: "It clashes with what's already saved. Fix the record, then try again.",
  422: "Some details weren't accepted. Check the record's fields, then try again.",
  429: "Too many tries at once. Wait a moment, then try again.",
};
const codeFor = (status: number) => CODES[status] ?? (status >= 500 ? "server_error" : "http_error");
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Omegastar's {error: {code, message, hint}} (or a bare {code, message, hint}) from a failed answer. */
export function failure(status: number, body: unknown, ms: number, method: Method = "GET"): ConnectError {
  const o = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const e = (o.error && typeof o.error === "object" ? o.error : o) as Record<string, unknown>;
  const message = str(e.message) ?? str(o.error) ?? (typeof body === "string" ? str(body.slice(0, 300)) : undefined);
  return new ConnectError({
    status,
    code: str(e.code) ?? codeFor(status),
    message: message ?? said(status),
    hint: str(e.hint) ?? HINTS[status] ?? (method === "GET" ? RETRY : LOOK),
    body,
    ms,
  });
}

/** The web build's Omegastar call: `path` on this origin, with the session cookie (no key, no Rust). */
export async function sameOriginRequest(method: Method, path: string, body?: unknown): Promise<Reply> {
  if (!path.startsWith("/api/v1/") || path.includes("#") || path.split("?")[0].split("/").some((s) => s === "." || s === ".."))
    throw new ConnectError({ code: "bad_request", message: "That address isn't one Omega Star can open", hint: "", body: path });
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
      message: timeout ? "Omega Star didn't answer in time" : "Can't reach Omega Star",
      hint: "Check you're on the Exowatt network or VPN, then try again.",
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
  if (!res.ok) throw failure(res.status, parsed, ms, method);
  return { status: res.status, body: parsed, contentType, ms };
}

/** Forget the site's cached sign-in (the next call signs in again). */
export async function resetSiteLogin(): Promise<void> {
  if (!caps.directSiteEms) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("connections_reset").catch(() => {});
}

// ---------- site EMS by ems_site_id ----------

let configured: { id: string | null } | null = null;

/** The ems_site_id of the site EMS in Settings › Connections (its capabilities say), cached. */
async function configuredEmsSite(): Promise<string | null> {
  if (!configured) {
    const r = await request("site-ems", "GET", "/api/v1/enrollments/capabilities").catch(() => null);
    const id = (r?.body as { ems_site_id?: unknown } | undefined)?.ems_site_id;
    configured = { id: typeof id === "string" ? id : null };
  }
  return configured.id;
}

/** The site EMS controllers this window can read: the dev proxy's, or the one in Settings › Connections. */
export async function reachableEmsSites(): Promise<string[]> {
  const d = devProxy();
  if (d) return d.ems;
  if (!caps.directSiteEms) return [];
  const id = await configuredEmsSite();
  return id ? [id] : [];
}

/**
 * A GET (or other call) to the site EMS that runs `emsSite`. The desktop app reaches one site EMS
 * (Settings › Connections); a unit on another site says so instead of asking the wrong controller.
 */
export async function emsRequest(emsSite: string, method: Method, path: string, body?: unknown): Promise<Reply> {
  if (devProxy() || !caps.directSiteEms) return request("site-ems", method, path, body, { emsSite });
  const id = await configuredEmsSite();
  if (id !== emsSite)
    throw new ConnectError({
      code: "not_configured",
      message: id ? "This unit is on a different site from the one Omega Star is connected to" : "Omega Star isn't connected to this unit's site",
      hint: "Connect to its site in Settings › Connections to see it live.",
      body: { connected: id, wanted: emsSite },
    });
  return request("site-ems", method, path, body);
}

/** For tests: forget the cached Settings site. */
export const resetEmsSites = () => void (configured = null);
