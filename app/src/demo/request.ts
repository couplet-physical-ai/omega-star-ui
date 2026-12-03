// The last-resort guard for legacy pages that use omega/connect instead of omega.data.
// Every response here is local; callers never reach the dev proxy, Rust, or same-origin API.
import type { Method, Service } from "../omega/connect";
import { queryDemoSeed } from "./demoBackend";
import { demoSeed } from "./seed";

export interface DemoReply {
  status: number;
  body: unknown;
  contentType: string;
  ms: number;
}
export interface DemoRequestError {
  status: number;
  code: string;
  message: string;
  hint: string;
}
export type DemoRequestResult = { reply: DemoReply } | { error: DemoRequestError };

const reply = (body: unknown): DemoRequestResult => ({ reply: { status: 200, body, contentType: "application/json", ms: 0 } });
const unavailable = (): DemoRequestResult => ({ error: {
  status: 503, code: "demo_unavailable", message: "Not available in the demo workspace.",
  hint: "This screen needs a live service; no request was sent.",
} });
const page = (items: unknown[]) => ({ items, next_cursor: null });

function query(path: string): Record<string, string> {
  const search = path.includes("?") ? path.slice(path.indexOf("?") + 1) : "";
  return Object.fromEntries(new URLSearchParams(search));
}
function pathname(path: string): string {
  return path.split("?")[0].replace(/^\/api\/v1/, "") || "/";
}

export function demoRequest(service: Service, method: Method, path: string, _body?: unknown): DemoRequestResult {
  if (service === "site-ems") return unavailable();
  if (method !== "GET") return unavailable();
  const route = pathname(path);
  if (route === "/platform/layout") return reply({ revision: "demo-v1", base_version: "0.8.3", overlays: [], plugins: [] });
  if (route === "/audit/head") return reply({ seq: demoSeed.auditRows[0]?.seq ?? 0 });
  if (route === "/audit") {
    const q = query(path);
    const after = Number(q.after_seq ?? 0);
    const before = Number(q.before_seq ?? Number.MAX_SAFE_INTEGER);
    const limit = Math.max(1, Math.min(200, Number(q.limit) || 200));
    const items = demoSeed.auditRows.filter((x) => x.seq > after && x.seq <= before).slice(-limit);
    return reply({ items, next_cursor: null });
  }
  if (route === "/connections") return reply(page([]));
  if (route === "/canvases" || route === "/canvases/invites" || route === "/canvases/notifications") return reply(page([]));
  if (route.startsWith("/canvases/")) return unavailable();
  const body = queryDemoSeed(route, query(path));
  if (body && typeof body === "object" && "not_available" in body) return unavailable();
  return reply(body);
}
