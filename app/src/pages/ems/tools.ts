// Page tools for EMS (ops.ems): the fleet and one site as the page reads them (./data.ts), and showing the page.
// Read-only towards the EMS: nothing here (or on Omegastar's /ems routes) can command a site.

import { data, toOsError } from "../../omega/data";
import { omega } from "../../omega";
import { TAB_ARG, type PageTool } from "../toolTypes";
import { loadFleet, loadSite, problemOf } from "./data";
import { consoleUrl, faultSummary, filterSites, HEALTHS, healthOf, recentAlarms, slaFigure, sortFaults, sortSites, type EmsSite, type EmsSiteDetail } from "./model";

const KIND = "ops.ems";
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

const NOTE =
  "SOC is two numbers: soc_thermal_pct (the P3s' TES beds) and soc_electrical_pct (BESS), never averaged. Power and SOC are hourly means of the latest hour with metered minutes; null = not reported (heartbeat-only sites send none), never 0. heartbeat_age_s is liveness only. Fault raised_at times are UTC ISO from cloud-EMS alarm events (raised_source site = the site's own clock, heartbeat = first seen in a heartbeat, 30 s resolution); null = not known.";

async function signedIn() {
  const st = await data.status();
  if (!st.signedIn) throw new Error("Not signed in to Omegastar: sign in from Settings › Account first (omegastar_sign_in).");
}

/** The gateway's 503 integration_not_configured in words; other failures pass through. */
async function read<T>(load: () => Promise<T>): Promise<T> {
  await signedIn();
  try {
    return await load();
  } catch (e) {
    const err = toOsError(e);
    if (problemOf(err, "fleet") === "not-configured") throw new Error("The EMS gateway isn't configured on this Omegastar (no cloud-EMS reader yet): there is no EMS data to read.");
    throw err;
  }
}

/** A fleet row as agents read it: the two SOCs apart, the worst fault code, the SLA headline in words. */
function brief(s: EmsSite) {
  const f = faultSummary(s);
  return {
    site_id: s.site_id,
    name: s.name,
    location: s.location,
    health: healthOf(s.health),
    reasons: s.reasons,
    status: s.status,
    heartbeat_age_s: s.heartbeat_age_s,
    soc_thermal_pct: s.power?.soc_thermal_pct ?? null,
    soc_electrical_pct: s.power?.soc_electrical_pct ?? null,
    power_hour: s.power?.hour ?? null,
    delivered_kw: s.power?.delivered_kw ?? null,
    systems: s.systems,
    fault_codes: s.faults.length,
    faults_truncated: s.faults_truncated,
    worst_fault: f.worst,
    worst_fault_raised_at: f.raised_at,
    worst_severity: s.worst_severity,
    sla_status: s.sla?.status ?? null,
    sla_headline: slaFigure(s.sla) || null,
    console_url: consoleUrl(s.site_id),
  };
}

/** A site's detail for agents: fault codes worst first (with raised_at), alarms newest first (null when the history
 *  couldn't be read or this Omegastar's gateway doesn't read it yet). */
function detail(d: EmsSiteDetail) {
  const alarms = d.alarms ? recentAlarms(d.alarms) : null;
  return {
    ...d,
    site: { ...d.site, faults: sortFaults(d.site.faults).map((f) => ({ ...f, raised_at: f.raised_at ?? null, raised_source: f.raised_source ?? null })) },
    alarms,
    alarms_note: alarms
      ? "The site's newest alarms over the last 7 days (at most 10), newest first: active, or cleared with duration_s. source/clear_source say whether a time is the site's own (site) or from heartbeats (heartbeat); superseded = raised again while open."
      : `Alarm history unavailable${d.alarms_freshness?.error ? `: ${d.alarms_freshness.error}` : d.alarms === undefined ? ": this Omegastar's EMS gateway doesn't read alarm events yet" : ""}.`,
  };
}

export const emsTools: PageTool[] = [
  {
    name: "ems_fleet",
    description: `The EMS page's fleet: counts by health, the SLA period, freshness of each source and every cloud-EMS site worst first with {site_id, name, location, health, reasons, status, heartbeat_age_s, soc_thermal_pct, soc_electrical_pct, power_hour, delivered_kw, systems, fault_codes, worst_fault, worst_fault_raised_at, worst_severity, sla_status, sla_headline, console_url}. ${NOTE} Read-only.`,
    inputSchema: {
      type: "object",
      properties: { health: { type: "string", enum: [...HEALTHS], description: "Only sites of this health (red, amber, unknown or green)." } },
      additionalProperties: false,
    },
    acts: false,
    kinds: [KIND],
    async run(args) {
      const fleet = await read(loadFleet);
      const sites = filterSites(sortSites(fleet.sites), str(args.health));
      return { counts: fleet.counts, sla_period: fleet.sla_period, sources: fleet.sources, sites: sites.map(brief), note: NOTE };
    },
  },
  {
    name: "ems_site",
    description: `One cloud-EMS site as the EMS page shows it: the site (health, reasons, fault codes worst first with raised_at, SLA standing, latest power hour), its systems (fault_raised_at; null when the per-system read failed), the newest alarms of the last 7 days (alarms, at most 10, newest first; null when unavailable, see alarms_note), the last 24 hourly readings (oldest first) and freshness. ${NOTE} Read-only.`,
    inputSchema: {
      type: "object",
      properties: { site: { type: "string", description: "The cloud-EMS site id, e.g. site-3ad8f5d8 (ems_fleet lists them)." } },
      required: ["site"],
      additionalProperties: false,
    },
    acts: false,
    kinds: [KIND],
    async run(args) {
      const id = str(args.site);
      if (!id) throw new Error("site is required (a cloud-EMS site id; ems_fleet lists them)");
      const d = await read(() => loadSite(id));
      return { ...detail(d), summary: brief(d.site), note: NOTE };
    },
  },
  {
    name: "ems_open",
    description: "Show the EMS page (Operations): on one site when given, else the fleet. The EMS tab given (or the one in the space) switches, else a new one opens. Returns {tab}. Changes nothing in the EMS.",
    inputSchema: {
      type: "object",
      properties: {
        site: { type: "string", description: "A cloud-EMS site id; omit for the fleet." },
        tab: TAB_ARG,
        space: { type: "string", description: "The space for a new tab (default: the active one)." },
      },
      additionalProperties: false,
    },
    acts: true,
    kinds: [KIND],
    async run(args, ctx) {
      const params = { site: str(args.site) };
      const t = await ctx.findTab(KIND, str(args.tab) || undefined);
      if (t) {
        await omega.call("tab_update", { id: t.id, params });
        await omega.call("tab_select", { id: t.id });
        return { tab: t.id, created: false };
      }
      const s = await ctx.session();
      const tab = await ctx.open({ kind: KIND, params }, { space: str(args.space) || s.activeSpace, activate: true });
      return { tab: tab.id, created: true };
    },
  },
];
