// A dev-server-only proxy so the live pages run in a plain browser on the devbox: the page calls
// /__dev/omegastar/* and /__dev/ems/<ems_site_id>/*, and this middleware forwards them to the
// loopback Omegastar and site-EMS controllers with keys read from ~/.config/exodyne/*.env. It is
// mounted only by `vite` (serve) with OMEGA_DEV_PROXY=1; keys stay in this process (never in the
// bundle or a response), targets must be loopback, and only GETs pass unless writes are allowed.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Target {
  /** Base URL, loopback only, e.g. http://127.0.0.1:8610 */
  url: string;
  header: [string, string];
}

export interface ProxyConfig {
  /** The exodyne-ems-day sim driver's files (events.jsonl, driver-state.json), read-only. */
  simDir: string | null;
  omegastar: Target | null;
  /** ems_site_id → controller */
  ems: Record<string, Target>;
  /** Let POST/PATCH/PUT/DELETE through to Omegastar (never to a site EMS). */
  writes: boolean;
}

/** KEY=VALUE lines (comments, `export`, quotes allowed); never executed. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

export function isLoopback(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

/** A site-EMS env file's read key: EMS_SITE_API_KEY, else another *_API_KEY (never an operator key). */
function emsKey(env: Record<string, string>): string | null {
  if (env.EMS_SITE_API_KEY) return env.EMS_SITE_API_KEY;
  const k = Object.keys(env).find((n) => n.endsWith("_API_KEY") && !n.includes("OPERATOR"));
  return k ? env[k] : null;
}

/**
 * The targets from the env files: Omegastar from the file whose OMEGASTAR_URL is `omegastarUrl`
 * (default the devbox's http://127.0.0.1:8080), with the key named by `keyName` (default
 * OMEGASTAR_KEY_ORB_OMEGASTAR), and one site EMS per file with EMS_SITE_URL + EMS_SITE_ID and a
 * read key. Anything not on loopback is left out.
 */
export function configFrom(files: Record<string, string>, opts: { keyName?: string; omegastarUrl?: string; writes?: boolean } = {}): ProxyConfig {
  const cfg: ProxyConfig = { simDir: null, omegastar: null, ems: {}, writes: !!opts.writes };
  const want = (opts.omegastarUrl ?? "http://127.0.0.1:8080").replace(/\/+$/, "");
  for (const text of Object.values(files)) {
    const env = parseEnv(text);
    const osKey = env[opts.keyName ?? "OMEGASTAR_KEY_ORB_OMEGASTAR"];
    if (env.OMEGASTAR_URL?.replace(/\/+$/, "") === want && osKey && isLoopback(want))
      cfg.omegastar = { url: want, header: ["Authorization", `Bearer ${osKey}`] };
    const key = emsKey(env);
    if (env.EMS_SITE_URL && env.EMS_SITE_ID && key && isLoopback(env.EMS_SITE_URL))
      cfg.ems[env.EMS_SITE_ID] = { url: env.EMS_SITE_URL, header: ["X-API-Key", key] };
  }
  return cfg;
}

export function loadConfig(dir = join(homedir(), ".config", "exodyne")): ProxyConfig {
  const files: Record<string, string> = {};
  try {
    for (const f of readdirSync(dir)) if (f.endsWith(".env")) files[f] = readFileSync(join(dir, f), "utf8");
  } catch {
    /* no config dir: the proxy answers with nothing configured */
  }
  const env = process.env;
  const cfg = configFrom(files, {
    keyName: env.OMEGA_DEV_OMEGASTAR_KEY,
    omegastarUrl: env.OMEGA_DEV_OMEGASTAR_URL,
    writes: env.OMEGA_DEV_PROXY_WRITES === "1",
  });
  const sim = env.OMEGA_DEV_SIM_DIR ?? join(homedir(), "projects", "exodyne", ".scratch", "ems-day");
  return { ...cfg, simDir: existsSync(sim) ? sim : null };
}

/** Where a /__dev/ request goes: the upstream URL and its auth header, or why it can't. */
export function route(cfg: ProxyConfig, method: string, url: string): { target: string; header: [string, string] } | { status: number; error: string } {
  const os = /^\/__dev\/omegastar(\/[^?#]*)(\?.*)?$/.exec(url);
  const ems = /^\/__dev\/ems\/([^/]+)(\/[^?#]*)(\?.*)?$/.exec(url);
  const write = method !== "GET" && method !== "HEAD";
  if (os) {
    if (!cfg.omegastar) return { status: 503, error: "No loopback Omegastar in ~/.config/exodyne" };
    if (write && !cfg.writes) return { status: 405, error: "The dev proxy passes GETs only (OMEGA_DEV_PROXY_WRITES=1 lets writes through to Omegastar)" };
    return { target: `${cfg.omegastar.url}/api/v1${os[1]}${os[2] ?? ""}`, header: cfg.omegastar.header };
  }
  if (ems) {
    const t = cfg.ems[decodeURIComponent(ems[1])];
    if (!t) return { status: 404, error: `No loopback site EMS for ${decodeURIComponent(ems[1])}` };
    if (write) return { status: 405, error: "The dev proxy never sends commands to a site EMS" };
    return { target: `${t.url}/api/v1${ems[2]}${ems[3] ?? ""}`, header: t.header };
  }
  return { status: 404, error: "Unknown dev proxy path" };
}

// ---------- the sim driver's files (read-only) ----------

/** One line of events.jsonl: a command with its reason, or a scripted event (misaim, trip, reset, alarm_ack). */
export type SimEvent = Record<string, unknown> & { at: string; kind: string; system_id?: string };

/** /__dev/simlog (or /__dev/sim/events) ?system_id=&limit= (newest first) and /__dev/sim/state (which units the driver drives, and when it last ran). */
export function simAnswer(dir: string | null, url: string, read: (path: string) => string = (p) => readFileSync(p, "utf8")): [number, unknown] {
  if (!dir) return [404, { error: { code: "dev_proxy", message: "No sim driver files on this machine", hint: "" } }];
  const u = new URL(url, "http://dev");
  try {
    if (u.pathname === "/__dev/sim/state") {
      const st = JSON.parse(read(join(dir, "driver-state.json"))) as { at?: string; applied?: boolean; units?: Record<string, unknown> };
      return [200, { at: st.at ?? null, applied: st.applied ?? null, units: Object.keys(st.units ?? {}).sort() }];
    }
    if (u.pathname === "/__dev/sim/events" || u.pathname === "/__dev/simlog") {
      const sys = u.searchParams.get("system_id");
      const limit = Math.min(500, Math.max(1, Number(u.searchParams.get("limit") ?? 200)));
      const rows = read(join(dir, "events.jsonl"))
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l) as SimEvent;
          } catch {
            return null;
          }
        })
        .filter((r): r is SimEvent => !!r && (!sys || r.system_id === sys));
      return [200, { items: rows.reverse().slice(0, limit) }];
    }
  } catch {
    console.warn("[omega-dev-proxy] sim_read_failed");
    return [404, { error: { code: "dev_proxy", message: "The sim driver's file isn't readable", hint: "Check the sim driver files and the dev server diagnostics." } }];
  }
  return [404, { error: { code: "dev_proxy", message: "Unknown sim path", hint: "" } }];
}

/** What the page may know: that it is on, the Omegastar host, and which EMS sites it reaches (never a key). */
export const status = (cfg: ProxyConfig) => ({
  enabled: true,
  sim: !!cfg.simDir,
  omegastar: cfg.omegastar ? new URL(cfg.omegastar.url).host : null,
  ems: Object.keys(cfg.ems).sort(),
  writes: cfg.writes,
});

const send = (res: ServerResponse, code: number, body: unknown) => {
  res.statusCode = code;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
};

async function readBody(req: IncomingMessage): Promise<Buffer | undefined> {
  if (req.method === "GET" || req.method === "HEAD") return undefined;
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

export function devProxyMiddleware(cfg: ProxyConfig) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url ?? "";
    if (!url.startsWith("/__dev/")) return next();
    const address = req.socket?.remoteAddress ?? "";
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address))
      return send(res, 403, { error: { code: "dev_proxy", message: "The dev proxy requires a loopback connection", hint: "Use an SSH local forward to the dev server." } });
    if (url === "/__dev/status") return send(res, 200, status(cfg));
    if (url.startsWith("/__dev/sim"))
      return req.method === "GET"
        ? send(res, ...simAnswer(cfg.simDir, url))
        : send(res, 405, { error: { code: "dev_proxy", message: "The sim driver's files are read-only here", hint: "" } });
    const r = route(cfg, req.method ?? "GET", url);
    if ("status" in r) return send(res, r.status, { error: { code: "dev_proxy", message: r.error, hint: "" } });
    void forward(req, res, r);
  };
}

/** The vite plugin: `plugins: [devProxy()]` mounts the middleware on `vite` only, when OMEGA_DEV_PROXY=1. */
export function devProxy() {
  return {
    name: "omega-dev-proxy",
    apply: "serve" as const,
    configureServer(server: { middlewares: { use(fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void): void } }) {
      if (process.env.OMEGA_DEV_PROXY !== "1") return;
      const cfg = loadConfig();
      server.middlewares.use(devProxyMiddleware(cfg));
    },
  };
}

async function forward(req: IncomingMessage, res: ServerResponse, r: { target: string; header: [string, string] }) {
  try {
    const body = await readBody(req);
    const up = await fetch(r.target, {
      method: req.method,
      headers: { [r.header[0]]: r.header[1], accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body?.length ? new Uint8Array(body) : undefined,
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    });
    if (up.status >= 300 && up.status < 400) throw new Error("The dev proxy refuses upstream redirects");
    res.statusCode = up.status;
    res.setHeader("content-type", up.headers.get("content-type") ?? "application/json");
    res.setHeader("cache-control", "no-store");
    res.end(Buffer.from(await up.arrayBuffer()));
  } catch {
    console.warn("[omega-dev-proxy] upstream_request_failed");
    send(res, 502, {
      error: { code: "unreachable", message: "The dev proxy couldn't reach the local service", hint: "Check the local service and the dev server diagnostics." },
    });
  }
}
