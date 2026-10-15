// Page tool for Deployment › Wiring & cables ("deploy.connections"): a site's cable runs, their
// summary and the site BOM, read the way the page reads them (Omegastar when Settings › Connections
// has it, else the captured demo). Read-only: runs are planned into Omegastar by their producers.

import { agentApi } from "../../shell/agent/api";
import type { Site } from "../commission/contract";
import { omegastarHost } from "../sheets/inventory/omegastar";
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
  wiringMode,
  type Call,
} from "./data";
import { demoCall } from "./demo";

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

async function source(): Promise<{ call: Call; mode: string; server?: string }> {
  if (callOverride) return { call: callOverride, mode: "test" };
  const s = await agentApi.settings().catch(() => null);
  return wiringMode(s) === "live" ? { call: omegastarCall, mode: "live", server: omegastarHost(s) } : { call: demoCall, mode: "demo" };
}

export const wiringTools: PageTool[] = [
  {
    name: "connections_list",
    description:
      "A site's cable runs from Omegastar (deploy.connections), as the Wiring & cables page shows them: {mode, site, summary {runs, metres, classes, statuses, sourceStatuses, scenarios, simulated, specPending}, bom {runs, kit, slots}, runs: [{id, from, fromPort, to, toPort, class, status, lengthM, sourceStatus, cable, scenario, simulated}]}. " +
      `site: id, code or name (default: the site with the newest run). class: ${CABLE_CLASSES.join(", ")}. status: ${STATUSES.join(", ")}. ` +
      'cable is the part number, or "spec pending (electrical design)" when the run has no cable part yet. In demo mode the data is a capture of simulated sites.',
    inputSchema: {
      type: "object",
      properties: {
        site: { type: "string", description: "Site id, code or name." },
        class: { type: "string", enum: [...CABLE_CLASSES] },
        status: { type: "string", enum: [...STATUSES] },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 1000,
          description: "Most runs returned (default 200); the summary and BOM always cover the whole site.",
        },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds: [KIND],
    async run(args) {
      const { call, mode, server } = await source();
      const [sites, wired] = await Promise.all([loadSites(call), newestWiredSite(call).catch(() => null)]);
      const site = pickSite(sites, optStr(args.site, "site"), wired);
      const data = await loadWiring(site, call);
      const rows = toRows(data);
      const shown = sortRows(filterRows(rows, { cls: optStr(args.class, "class"), status: optStr(args.status, "status") }), "from");
      const limit = typeof args.limit === "number" ? Math.max(1, Math.min(1000, Math.floor(args.limit))) : 200;
      return {
        mode,
        ...(server ? { server } : {}),
        site: { id: site.id, code: site.code, name: site.name },
        summary: summarise(rows),
        bom: bomView(data.bom),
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
