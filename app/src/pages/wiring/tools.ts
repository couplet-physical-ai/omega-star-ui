// Page tool for Deployment › Wiring & cables ("deploy.connections"): a site's cable runs, their
// summary and the site BOM, read live from Omegastar the way the page reads them. Read-only: runs
// are planned into Omegastar by their producers.

import { agentApi } from "../../shell/agent/api";
import type { Site } from "../commission/contract";
import { omegastarGaps, omegastarHost } from "../../omega/osRest";
import type { PageTool } from "../toolTypes";
import {
  CABLE_CLASSES,
  STATUSES,
  bomView,
  filterRows,
  loadSites,
  loadWiring,
  newestWiredSite,
  omegastarCall,
  partLabel,
  sortRows,
  summarise,
  toRows,
  type Call,
} from "./data";

import { evidenceAlignment } from "./evidence";
import { inPlane, PLANES, type Plane } from "./graph";

const KIND = "deploy.connections";

function optStr(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

function pickSite(sites: Site[], q: string | undefined, wired: string | null): Site {
  const want = q?.trim().toLowerCase();
  const s = want
    ? (sites.find((x) => [x.id, x.code, x.name].some((v) => v.toLowerCase() === want)) ?? sites.find((x) => x.name.toLowerCase().includes(want)))
    : (sites.find((x) => x.id === wired) ?? sites[0]);
  if (!s) throw new Error(want ? `No site matches ${JSON.stringify(q)}; sites: ${sites.map((x) => x.code).join(", ")}` : "Omegastar has no sites");
  return s;
}

/** For tests: the call the tool uses instead of the settings' choice. */
let callOverride: Call | null = null;
export const setWiringCall = (c: Call | null) => void (callOverride = c);

async function source(): Promise<{ call: Call; server?: string }> {
  if (callOverride) return { call: callOverride };
  const s = await agentApi.settings().catch(() => null);
  const gaps = omegastarGaps(s);
  if (gaps.length) throw new Error(`Not connected to Omegastar (needs ${gaps.join(", ")}): sign in from Settings › Account first (omegastar_sign_in).`);
  return { call: omegastarCall, server: omegastarHost(s) };
}

export const wiringTools: PageTool[] = [
  {
    name: "connections_list",
    description:
      "A site's cable runs from Omegastar (deploy.connections), as the Wiring & cables page shows them: {server, site, summary {runs, metres, classes, statuses, sourceStatuses, scenarios, simulated, specPending}, bom {runs, kit, slots}, runs: [{id, from, fromPort, to, toPort, class, status, lengthM, sourceStatus, cable, scenario, simulated}]}. " +
      `site: id, code or name (default: the site with the newest run). class: ${CABLE_CLASSES.join(", ")}. status: ${STATUSES.join(", ")}. ` +
      'cable is the part number, or "spec pending (electrical design)" when the run has no cable part yet. Includes designEvidence (recorded simulated power/network/BOM, never live telemetry) and hash alignment. Plane network includes copper Ethernet stored as control. Read live; fails when Omegastar is not connected.',
    inputSchema: {
      type: "object",
      properties: {
        site: { type: "string", description: "Site id, code or name." },
        class: { type: "string", enum: [...CABLE_CLASSES] },
        plane: { type: "string", enum: PLANES.map((p) => p.id) },
        status: { type: "string", enum: [...STATUSES] },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 1000,
          description: "Most runs returned (default 200); summary covers loaded runs (truncated is explicit), BOM is computed by Omegastar for the site.",
        },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds: [KIND],
    async run(args) {
      const { call, server } = await source();
      const [sites, wired] = await Promise.all([loadSites(call), newestWiredSite(call).catch(() => null)]);
      const site = pickSite(sites, optStr(args.site, "site"), wired);
      const data = await loadWiring(site, call);
      const rows = toRows(data);
      const plane = optStr(args.plane, "plane") ?? "all";
      if (!PLANES.some((p) => p.id === plane)) throw new Error("Unknown wiring plane");
      const shown = sortRows(filterRows(rows, { cls: optStr(args.class, "class"), status: optStr(args.status, "status") }).filter((r) => inPlane(r, plane as Plane)), "from");
      const evidence = data.evidence.evidence;
      const limit = typeof args.limit === "number" ? Math.max(1, Math.min(1000, Math.floor(args.limit))) : 200;
      return {
        ...(server ? { server } : {}),
        site: { id: site.id, code: site.code, name: site.name },
        summary: summarise(rows),
        bom: bomView(data.bom),
        designEvidence: evidence ? { ...evidence, alignment: evidenceAlignment(evidence, data.connections) } : null,
        evidenceStatus: { error: data.evidence.error, rejected: data.evidence.rejected, truncated: data.evidence.truncated },
        ...(data.bomError ? { bomError: data.bomError } : {}),
        ...(data.truncated.length ? { truncated: data.truncated } : {}),
        total: shown.length,
        runs: shown.slice(0, limit).map((r) => ({
          id: r.id,
          from: r.from.code,
          fromPort: r.from.port,
          to: r.to.code,
          toPort: r.to.port,
          class: r.cls,
          plane: r.plane,
          lotId: r.lotId,
          testBlobId: r.testBlobId,
          status: r.status,
          lengthM: r.lengthM,
          sourceStatus: r.sourceStatus,
          cable: partLabel(r),
          scenario: r.scenario,
          simulated: r.simulated,
        })),
      };
    },
  },
];
