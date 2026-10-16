// Demo mode: an in-page Omegastar over a capture of the devbox server (fixtures/omegastar-local.json:
// two simulated sites, their runs, functional locations and BOMs). It answers the same GETs the
// live page makes, paged by cursor, so demo and live go through one code path. Read-only.

import { ConnectError } from "../../omega/connect";
import fixture from "./fixtures/omegastar-local.json";
import type { Call, RawConnection, RawFl, SiteBom } from "./data";

interface Fixture {
  sites: unknown[];
  connections: RawConnection[];
  functional_locations: RawFl[];
  boms: Record<string, SiteBom>;
}

const data = fixture as unknown as Fixture;
const FILTERS = ["site_id", "status", "scenario", "cable_part_id", "from_functional_location_id", "to_functional_location_id"];

/** One page of `items` (newest id first, as Omegastar lists), the cursor being the offset. */
function page(items: { id?: unknown }[], q: URLSearchParams) {
  const sorted = [...items].sort((a, b) => String(b.id).localeCompare(String(a.id)));
  const limit = Math.min(200, Math.max(1, Number(q.get("limit") ?? 50)));
  const from = Number(q.get("cursor") ?? 0);
  const next = from + limit < sorted.length ? String(from + limit) : null;
  return { items: sorted.slice(from, from + limit), next_cursor: next };
}

const matches = (row: Record<string, unknown>, q: URLSearchParams, keys: string[]) => keys.every((k) => !q.get(k) || row[k] === q.get(k));

function answer(path: string, q: URLSearchParams): unknown {
  if (path === "/api/v1/sites") return page(data.sites as { id: string }[], q);
  if (path === "/api/v1/connections")
    return page(
      data.connections.filter((c) => matches(c as unknown as Record<string, unknown>, q, FILTERS)),
      q,
    );
  if (path === "/api/v1/functional-locations")
    return page(
      data.functional_locations.filter((f) => matches(f as unknown as Record<string, unknown>, q, ["site_id"])),
      q,
    );
  const bom = /^\/api\/v1\/sites\/([^/]+)\/bom$/.exec(path);
  if (bom && data.boms[decodeURIComponent(bom[1])]) return data.boms[decodeURIComponent(bom[1])];
  throw new ConnectError({ status: 404, code: "not_found", message: `The demo has no ${path}` });
}

/** The demo's Call: GETs only (the page never writes). */
export const demoCall: Call = async (method, path) => {
  if (method !== "GET") throw new ConnectError({ status: 405, code: "read_only", message: "The wiring demo is read-only" });
  const [p, query = ""] = path.split("?");
  return { status: 200, body: structuredClone(answer(p, new URLSearchParams(query))), contentType: "application/json", ms: 0 };
};

export const DEMO_NOTE = "Captured from the devbox Omegastar: simulated sites, illustrative lengths.";
