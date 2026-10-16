// Demo mode: an in-page Omegastar over a capture of the devbox server (fixtures/omegastar-local.json),
// answering the GETs the page makes. The audit rows are packed in the capture; they are unpacked
// here with times relative to the capture, and the page reads "now" as the capture time.

import { ConnectError } from "../../omega/connect";
import type { Call } from "./data";
import fixture from "./fixtures/omegastar-local.json";

interface Packed {
  captured_at: string;
  agents: { id: string; name: string }[];
  sites: { id: string }[];
  audit_head: { seq: number };
  audit: { actions: string[]; rows: (number | string)[][] };
  [list: string]: unknown;
}

const data = fixture as unknown as Packed;

/** The moment the capture was taken: demo times read from here. */
export const DEMO_NOW = Date.parse(data.captured_at);

const auditRows = data.audit.rows.map((r) => {
  const [seq, agent, action, secs, site, scenario, code] = r as [number, number, number, number, number?, string?, string?];
  const name = data.audit.actions[action];
  const payload: Record<string, unknown> = {};
  if (site !== undefined && site >= 0) payload.site_id = data.sites[site].id;
  if (scenario) payload.scenario = scenario;
  if (code) payload.code = code;
  return {
    seq,
    agent_id: agent >= 0 ? data.agents[agent].id : null,
    entity_type: name.split(".")[0],
    action: name,
    occurred_at: new Date(DEMO_NOW - secs * 1000).toISOString(),
    payload,
  };
});

const LISTS: Record<string, string> = {
  "/api/v1/sites": "sites",
  "/api/v1/parts": "parts",
  "/api/v1/serials": "serials",
  "/api/v1/commissionings": "commissionings",
  "/api/v1/ems-links": "ems_links",
  "/api/v1/installed-assets": "installed_assets",
  "/api/v1/faults": "faults",
  "/api/v1/connections": "connections",
  "/api/v1/agents": "agents",
};

function answer(path: string, q: URLSearchParams): unknown {
  if (path === "/api/v1/audit/head") return data.audit_head;
  if (path === "/api/v1/audit") {
    const after = Number(q.get("after_seq") ?? 0);
    const limit = Math.min(200, Number(q.get("limit") ?? 50));
    return {
      items: auditRows
        .filter((r) => r.seq > after)
        .sort((a, b) => a.seq - b.seq)
        .slice(0, limit),
      next_cursor: null,
    };
  }
  const key = LISTS[path];
  if (!key) throw new ConnectError({ status: 404, code: "not_found", message: `The demo has no ${path}` });
  const rows = (data[key] as Record<string, unknown>[]).filter((r) => ["status", "part_id", "site_id"].every((k) => !q.get(k) || r[k] === q.get(k)));
  return { items: rows, next_cursor: null };
}

/** The demo's Call: GETs only. */
export const demoCall: Call = async (method, path) => {
  if (method !== "GET") throw new ConnectError({ status: 405, code: "read_only", message: "The demo is read-only" });
  const [p, query = ""] = path.split("?");
  return { status: 200, body: structuredClone(answer(p, new URLSearchParams(query))), contentType: "application/json", ms: 0 };
};
