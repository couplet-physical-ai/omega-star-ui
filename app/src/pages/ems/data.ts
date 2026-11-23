// EMS reads: Omegastar's EMS gateway (GET /api/v1/ems/*), live from cloud-EMS behind the server's short cache.
// No delta follows them, so a shown page asks again every 30 s; a hidden one asks nothing.

import { data, useQuery, type OsError, type QueryState } from "../../omega/data";
import type { EmsFleet, EmsSiteDetail } from "./model";

export const REFRESH_MS = 30_000;

const sitePath = (id: string) => `/ems/sites/${encodeURIComponent(id)}`;
const opts = (visible: boolean) => ({ maxAgeMs: REFRESH_MS, refreshMs: visible ? REFRESH_MS : 0 });

export function useEmsFleet(visible: boolean): QueryState<EmsFleet> {
  return useQuery<EmsFleet>("/ems/sites", undefined, opts(visible));
}

export function useEmsSite(id: string | null, visible: boolean): QueryState<EmsSiteDetail> {
  return useQuery<EmsSiteDetail>(id ? sitePath(id) : null, undefined, opts(visible));
}

export type Problem = "not-configured" | "no-gateway" | "not-found" | "failed";

/** A failed read, sorted: the gateway switched off (503 integration_not_configured) is calm, not an error.
 *  A 404 on the fleet is a server without the gateway; on a site, a site cloud-EMS doesn't know. */
export function problemOf(err: OsError | null | undefined, read: "fleet" | "site"): Problem | null {
  if (!err) return null;
  if (err.code === "integration_not_configured") return "not-configured";
  if (err.status === 404) return read === "fleet" ? "no-gateway" : "not-found";
  return "failed";
}

/** The same reads for agents (page tools). */
export const loadFleet = () => data.query<EmsFleet>("/ems/sites", undefined, { maxAgeMs: 10_000 });
export const loadSite = (id: string) => data.query<EmsSiteDetail>(sitePath(id), undefined, { maxAgeMs: 10_000 });
