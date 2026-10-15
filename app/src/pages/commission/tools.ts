// Page tools for Deployment › Commission ("deploy.commission") and Sites ("deploy.sites"). The
// commission tools drive the same run the page shows (./live.ts): an agent's scan plays out on
// the page step by step. Sites tools read Omegastar (or the demo) the way the Sites page does.
//
// Writes (acts: true): commission_scan_qr, commission_continue, sites_commission_unit.
// Reads: commission_status, sites_list, sites_list_provisionings.

import { agentApi } from "../../shell/agent/api";
import type { Tab } from "../../omega/types";
import { TAB_ARG, type PageTool, type ToolContext } from "../toolTypes";
import { PROVISIONING_STATUSES, SIM_SCENARIO, type ProvisioningRow, type Site } from "./contract";
import { demo } from "./demo";
import { openItems, outcome, STEP_IDS, stepInfo, summary, type Run, type StepId } from "./flow";
import { KIND, load, rerunFrom, resume, start, isBusy } from "./live";
import { parseP3Qr } from "./p3Qr";
import { effectiveMode, liveGaps, transportFor } from "./runtime";
import { loadProvisionings, loadSites } from "./sitesData";

const SITES = "deploy.sites";

// TAB_ARG is read through a getter (see deploy/tools.ts › TAB_ARG note: an import cycle).
const tabProp = { get tab() { return TAB_ARG; } };

function optStr(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

/** The Commission tab to use: `tab`, the one in view, the last seen, or a new one in Deployment. */
async function commissionTab(ctx: ToolContext, tab: unknown): Promise<Tab> {
  return ctx.ensureTab(KIND, optStr(tab, "tab"), { space: "deployment" });
}

/** A run, for an agent: the summary plus each step's facts, warnings and error. */
function report(run: Run, tab: Tab) {
  return {
    tab: tab.id,
    ...summary(run),
    steps: STEP_IDS.map((id) => {
      const s = run.steps[id];
      return {
        id,
        title: stepInfo(id).title,
        status: s.status,
        ms: s.ms === undefined ? null : Math.round(s.ms),
        tries: s.tries,
        note: s.note ?? null,
        facts: Object.fromEntries(s.facts.map((f) => [f.label, f.value])),
        warnings: s.warnings,
        error: s.error ?? null,
      };
    }),
    checklist: run.linked?.checklist ?? [],
    next: nextHint(run),
  };
}

/**
 * The page bridge gives a page tool 2 minutes; a run can take longer (a unit that is slow to come
 * online, a slow site). Past this budget the tool answers with the run so far (outcome
 * "running") and the run carries on in the tab; commission_status follows it.
 */
export const TOOL_BUDGET_MS = 90_000;

export async function within(tabId: string, p: Promise<Run>, budgetMs = TOOL_BUDGET_MS): Promise<Run> {
  p.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), budgetMs)));
  try {
    const run = await Promise.race([p, late]);
    if (run) return run;
  } finally {
    clearTimeout(timer);
  }
  const cur = (await load(tabId)).current;
  if (!cur) return p;
  return cur;
}

function nextHint(run: Run): string | null {
  const o = outcome(run);
  if (o === "running")
    return "Still running on the page (e.g. waiting for the unit to come online). Call commission_status until busy is false; it reports the same fields.";
  if (o === "failed") return "Fix what the error's hint says, then commission_continue to retry that step.";
  if (o === "ready") return "commission_continue runs the next step.";
  const open = openItems(run).map((c) => c.code);
  if (open.length)
    return `The commissioning is still open (${open.join(", ")}): once the unit is online, commission_continue {from: "enroll"} enrolls again, waits for it and links back.`;
  return null;
}

const RERUNNABLE: StepId[] = STEP_IDS.filter((id) => id !== "done");

export const commissionTools: PageTool[] = [
  {
    name: "commission_scan_qr",
    description:
      "Commission a P3 from its QR: parse → resolve in Omegastar → locate → record the scan → enroll in the site EMS → link back. " +
      'qr is the label exactly as scanned, e.g. "exowatt://p3-v0-5-1-20261015-P3-SIM-0101". Runs on a Commission tab (opened in Deployment if none) so the person sees it; ' +
      "returns {outcome: done|warn|failed|ready, failedStep, error{status,code,message,hint}, serial, site, slot, provisioningId, commissioningId, emsSiteId, emsSystemId, steps[], checklist[]}. " +
      "Every step is idempotent, so scanning a unit again is safe. In demo mode (see commission_status.mode) the servers are simulated. stepThrough: run only the parse step. " +
      "A run still going after 90 s (a unit slow to come online) answers outcome: running and carries on in the tab; follow it with commission_status.",
    inputSchema: {
      type: "object",
      properties: {
        ...tabProp,
        qr: { type: "string", description: "The P3 QR code, exowatt://p3-v<MAJ>-<MIN>-<PATCH>-<YYYYMMDD>-<SERIAL>." },
        stepThrough: { type: "boolean", description: "Stop after the first step (continue with commission_continue). Default false: run all." },
      },
      required: ["qr"],
      additionalProperties: false,
    },
    acts: true,
    kinds: [KIND],
    async run(args, ctx) {
      const qr = optStr(args.qr, "qr");
      if (!qr) throw new Error("qr is required");
      const p = parseP3Qr(qr);
      if (!p.ok) throw new Error(`That isn't a P3 QR: ${p.error}`);
      const tab = await commissionTab(ctx, args.tab);
      if (isBusy(tab.id)) throw new Error(`Tab ${tab.id} is already commissioning a unit; wait for it (commission_status) or use another tab`);
      const settings = await agentApi.settings();
      const run = await within(tab.id, start(tab.id, p.qr, { mode: effectiveMode(settings), settings, single: args.stepThrough === true }));
      return report(run, tab);
    },
  },
  {
    name: "commission_continue",
    description:
      "Carry on the Commission tab's current run: retry the failed step (after its hint is dealt with) or take the next step of a step-through run. " +
      "Earlier steps aren't redone. from: run again from that step instead (it and the ones after it), e.g. \"enroll\" when the run finished with EMS-ONLINE open " +
      "because the PLC wasn't answering yet. single: one step only. Returns the same report as commission_scan_qr.",
    inputSchema: {
      type: "object",
      properties: {
        ...tabProp,
        from: { type: "string", enum: RERUNNABLE, description: "Run again from this step (safe: every step is idempotent)." },
        single: { type: "boolean", description: "Run one step, then stop. Default false: run to the end." },
      },
      additionalProperties: false,
    },
    acts: true,
    kinds: [KIND],
    async run(args, ctx) {
      const tab = await ctx.findTab(KIND, optStr(args.tab, "tab"));
      if (!tab) throw new Error("No Commission tab is open; start with commission_scan_qr");
      if (isBusy(tab.id)) throw new Error(`Tab ${tab.id} is busy; wait for it (commission_status)`);
      const from = optStr(args.from, "from");
      if (from && !RERUNNABLE.includes(from as StepId)) throw new Error(`from must be one of ${RERUNNABLE.join(", ")}`);
      const settings = await agentApi.settings();
      const o = { settings, single: args.single === true };
      const run = await within(tab.id, from ? rerunFrom(tab.id, from as StepId, o) : resume(tab.id, o));
      return report(run, tab);
    },
  },
  {
    name: "commission_status",
    description:
      "What the Commission page is doing: {mode: demo|live, liveGaps: what's missing to go live, busy, current: the run report (as commission_scan_qr) or null, history: recent runs " +
      "[{serial, outcome, failedStep, emsSystemId, startedAt}], samples: demo QR codes (demo mode only)}.",
    inputSchema: { type: "object", properties: { ...tabProp }, additionalProperties: false },
    acts: false,
    kinds: [KIND],
    async run(args, ctx) {
      const settings = await agentApi.settings();
      const mode = effectiveMode(settings);
      const tab = await ctx.findTab(KIND, optStr(args.tab, "tab"));
      const doc = tab ? await load(tab.id) : null;
      return {
        tab: tab?.id ?? null,
        mode,
        liveGaps: liveGaps(settings),
        busy: tab ? isBusy(tab.id) : false,
        current: tab && doc?.current ? report(doc.current, tab) : null,
        history: (doc?.history ?? []).map((h) => ({ id: h.id, serial: h.serial, qr: h.qr, outcome: h.outcome, failedStep: h.failedStep, emsSystemId: h.emsSystemId, startedAt: h.startedAt, mode: h.mode })),
        samples: mode === "demo" ? demo.samples() : [],
      };
    },
  },
];

async function sitesTransport() {
  const settings = await agentApi.settings();
  return transportFor(effectiveMode(settings));
}

const siteJson = (s: Site) => ({ id: s.id, code: s.code, name: s.name, emsSiteId: s.ems_site_id, address: s.address, lat: s.lat, lon: s.lon, status: s.status });

const rowJson = (r: ProvisioningRow) => ({
  provisioningId: r.id,
  serial: r.serial,
  qr: r.qr,
  slot: r.slot,
  endpoint: `${r.protocol}://${r.host}:${r.port ?? ""}`,
  contract: r.contract,
  moduleId: r.moduleId,
  status: r.status,
  scenario: r.scenario,
  emsSystemId: r.emsSystemId,
  lastScan: r.lastScan,
  lastError: r.lastError,
});

async function findSite(sites: Site[], q: unknown): Promise<Site> {
  const want = optStr(q, "site")?.trim().toLowerCase();
  if (!want) {
    if (sites.length === 1) return sites[0];
    throw new Error(`site is required: one of ${sites.map((s) => `${s.code} (${s.name})`).join(", ")}`);
  }
  const s = sites.find((x) => [x.id, x.code, x.name, x.ems_site_id ?? ""].some((v) => v.toLowerCase() === want)) ?? sites.find((x) => x.name.toLowerCase().includes(want));
  if (!s) throw new Error(`No site matches ${JSON.stringify(q)}; sites: ${sites.map((x) => x.code).join(", ")}`);
  return s;
}

export const sitesTools: PageTool[] = [
  {
    name: "sites_list",
    description: "Omegastar's sites: [{id, code, name, emsSiteId, address, lat, lon, status}] (demo sites in demo mode).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    acts: false,
    kinds: [SITES],
    async run() {
      const t = await sitesTransport();
      return { mode: t.mode, sites: (await loadSites(t)).map(siteJson) };
    },
  },
  {
    name: "sites_list_provisionings",
    description:
      "The P3 units provisioned at a site: [{provisioningId, serial, qr, slot, endpoint, contract, moduleId, status, scenario, emsSystemId, lastScan{at,lat,lon,accuracy,operator}, lastError}]. " +
      `site: its id, code, name or EMS site id (optional when there is one site). status: one of ${PROVISIONING_STATUSES.join(", ")}. units: "sim" (scenario set, e.g. ${SIM_SCENARIO}) or "real".`,
    inputSchema: {
      type: "object",
      properties: {
        site: { type: "string", description: "Site id, code, name or EMS site id." },
        status: { type: "string", enum: PROVISIONING_STATUSES },
        units: { type: "string", enum: ["all", "sim", "real"] },
      },
      additionalProperties: false,
    },
    acts: false,
    kinds: [SITES],
    async run(args) {
      const t = await sitesTransport();
      const site = await findSite(await loadSites(t), args.site);
      const status = optStr(args.status, "status");
      if (status && !PROVISIONING_STATUSES.includes(status as never)) throw new Error(`status must be one of ${PROVISIONING_STATUSES.join(", ")}`);
      let rows = await loadProvisionings(t, site.id, { status });
      if (args.units === "sim") rows = rows.filter((r) => !!r.scenario);
      if (args.units === "real") rows = rows.filter((r) => !r.scenario);
      return { mode: t.mode, site: siteJson(site), count: rows.length, units: rows.map(rowJson) };
    },
  },
  {
    name: "sites_commission_unit",
    description:
      "Open the Commission page with a unit's QR filled in, for a person to run (it doesn't run it; commission_scan_qr does). " +
      "Name the unit by provisioningId or serial (and site if serials repeat). Returns {tab, qr}.",
    inputSchema: {
      type: "object",
      properties: {
        provisioningId: { type: "string" },
        serial: { type: "string" },
        site: { type: "string", description: "Site id, code or name (narrows a serial)." },
      },
      additionalProperties: false,
    },
    acts: true,
    kinds: [SITES],
    async run(args, ctx) {
      const t = await sitesTransport();
      const id = optStr(args.provisioningId, "provisioningId");
      const serial = optStr(args.serial, "serial")?.toLowerCase();
      if (!id && !serial) throw new Error("provisioningId or serial is required");
      const sites = await loadSites(t);
      const scope = args.site ? [await findSite(sites, args.site)] : sites;
      for (const s of scope) {
        const row = (await loadProvisionings(t, s.id)).find((r) => (id ? r.id === id : r.serial.toLowerCase() === serial));
        if (!row) continue;
        if (!row.qr) throw new Error(`${row.serial} has no QR yet (its serial needs hw_version and manufactured_on in Omegastar)`);
        const tab = await ctx.open({ kind: KIND, params: { qr: row.qr } }, { space: "deployment", activate: true, title: `Commission ${row.serial}` });
        return { tab: tab.id, qr: row.qr, serial: row.serial };
      }
      throw new Error(`No unit ${id ?? args.serial} found${args.site ? " at that site" : ""}`);
    },
  },
];
