import { request } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

const PREFIX = "/scene-evidence";
const KEY = /^[a-z0-9][a-z0-9-]{0,95}$/;
const RESPONSE_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified", "cache-control"];

function localRequest(req: IncomingMessage): boolean {
  const address = req.socket?.remoteAddress ?? "";
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
}

export function evidencePath(path: string): string | null {
  if (path === "/manifest") return "/api/story";
  const match = /^\/(media|evidence)\/([^/]+)$/.exec(path);
  return match && KEY.test(match[2]) ? `/story/${match[1]}/${match[2]}` : null;
}

function fail(res: ServerResponse, status: number, message: string) {
  if (res.headersSent) return res.destroy();
  for (const key of RESPONSE_HEADERS) res.removeHeader(key);
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify({ error: message }));
}

export function forwardEvidence(req: IncomingMessage, res: ServerResponse) {
  if (!localRequest(req)) return fail(res, 403, "Scene evidence requires a loopback request; remote transport is pending");
  if (req.method !== "GET" && req.method !== "HEAD") return fail(res, 405, "Scene evidence is read-only");
  const path = evidencePath(req.url ?? "");
  if (!path) return fail(res, 404, "Unknown scene evidence path");
  const headers: Record<string, string> = {};
  for (const key of ["range", "if-range", "if-none-match", "if-modified-since"]) {
    const value = req.headers[key];
    if (typeof value === "string") headers[key] = value;
  }
  // Fixed existing adapter; person cookies/keys never leave the shell's own data transport.
  const upstream = request({ hostname: "127.0.0.1", port: 8300, path, method: req.method, headers }, (reply) => {
    if (reply.statusCode && reply.statusCode >= 300 && reply.statusCode !== 304 && reply.statusCode < 400) {
      reply.resume();
      return fail(res, 502, "Evidence adapter redirects are refused");
    }
    res.statusCode = reply.statusCode ?? 502;
    for (const key of RESPONSE_HEADERS) {
      const value = reply.headers[key];
      if (value !== undefined) res.setHeader(key, value);
    }
    reply.on("error", () => fail(res, 502, "Evidence stream unavailable"));
    reply.pipe(res);
  });
  upstream.setTimeout(8000, () => upstream.destroy(new Error("Evidence adapter timeout")));
  upstream.on("error", () => fail(res, 502, "Existing scene adapter is unavailable"));
  res.on("close", () => upstream.destroy());
  upstream.end();
}

export function sceneEvidenceProxy(): Plugin {
  return {
    name: "exodyne-scene-evidence",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(PREFIX, forwardEvidence);
    },
  };
}
