// A P3 unit across the systems it lives in: its Omega Star record (serial, part, site, slot,
// commissioning, wiring) and its live state on the site EMS controller. The controller system is
// found by the unit's EMS link, else its provisioning, else the naming convention p3-<serial>, on
// a site EMS this window can reach; the page says which it used.

import { ConnectError, devSimEvents, devSimUnits, emsRequest, reachableEmsSites, type Method, type Reply } from "../../omega/connect";
import { data, toOsError } from "../../omega/data";
import { readSite, type Site } from "../commission/contract";
import { listPages, omegastarCall, type Call } from "../../omega/osRest";
import { CLASS_LABEL } from "../wiring/data";
import { nameOf } from "../wiring/graph";
import type { RawConnection, RawFl } from "../wiring/data";
import {
  alarmLines,
  commandLines,
  emsLogLines,
  eventLines,
  levelOf,
  policyPhrase,
  simLines,
  type Command,
  type Diagnostics,
  type EmsAlarm,
  type Live,
  type LogLine,
  type Metrics,
  type Policy,
  type SystemStatus,
} from "./model";
import { readJourney, unitHistoryTitle, type KnownSite, type UnitJourney } from "./words";

export type { Call };
export { omegastarCall };

/** "/api/v1/serials?serial_no=x" → ("/serials", { serial_no: "x" }). */
function splitPath(path: string): { path: string; query: Record<string, string> } {
  const [p, qs = ""] = path.split("?");
  const query: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(qs)) query[k] = v;
  return { path: p.replace(/^\/api\/v1(?=\/|$)/, "") || "/", query };
}

/**
 * Omegastar reads through omega.data, the signed-in session every other page uses (the desktop's key,
 * the web build's cookie, the dev server's proxy), as a `Call`. Read-only: anything but GET is refused.
 */
export const osCall: Call = async (method: Method, raw: string): Promise<Reply> => {
  if (method !== "GET") throw new ConnectError({ code: "read_only", message: "The Unit page only reads Omega Star.", status: 0 });
  const { path, query } = splitPath(raw);
  const t0 = Date.now();
  try {
    const body = await data.query<unknown>(path, query, { maxAgeMs: 5_000 });
    return { status: 200, body, contentType: "application/json", ms: Date.now() - t0 };
  } catch (e) {
    const err = toOsError(e);
    throw new ConnectError({ status: err.status, code: err.code ?? "error", message: err.message, hint: err.hint ?? "", ms: Date.now() - t0 });
  }
};

/** One EMS GET for a site: the real one routes by ems_site_id (connect.ts); tests pass a fake. */
export type EmsCall = (emsSite: string, path: string) => Promise<Reply>;
export const emsCall: EmsCall = (site, path) => emsRequest(site, "GET", path);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const items = <T>(r: Reply | null): T[] => {
  const b = r?.body as { items?: T[] } | T[] | undefined;
  return Array.isArray(b) ? b : Array.isArray(b?.items) ? b!.items! : [];
};
const orNull = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
/** Not found is an answer (null); any other failure is an error the page shows, never "no such unit". */
const or404 = <T>(p: Promise<T>): Promise<T | null> =>
  p.catch((e: { status?: number }) => {
    if (e?.status === 404) return null;
    throw e;
  });

// ---------- the Omega Star record ----------

export interface RawSerial {
  id: string;
  serial_no: string;
  part_id: string;
  status: string;
  attrs?: Record<string, unknown>;
  hw_version?: string | null;
  manufactured_on?: string | null;
}

export interface Commissioning {
  id: string;
  status: string;
  completed_at: string | null;
  functional_location_id: string | null;
  site_id: string;
  checklist: { code: string; title: string; status: string; at?: string | null; note?: string; by?: { agent_id?: string | null } | null }[];
}

export interface EmsTarget {
  site: string;
  system: string;
  /** How it was found: the unit's EMS link, its provisioning, or the p3-<serial> naming convention. */
  via: "ems_link" | "provisioning" | "convention";
  /** A controller for that site is reachable from this window. */
  reachable: boolean;
}

export interface Link {
  cls: string;
  /** "LV power from AC combiner" */
  text: string;
  lengthM: number;
  status: string;
  peer: string;
}

export interface UnitRecord {
  serial: RawSerial;
  part: { part_number: string; name: string; part_class?: string; attrs?: Record<string, unknown> } | null;
  site: Site | null;
  slot: RawFl | null;
  commissioning: Commissioning | null;
  ems: EmsTarget | null;
  links: Link[];
  simulated: boolean;
  scenario: string | null;
  agents: Map<string, string>;
  /** The controller knows this unit but Omega Star has no serial for it. */
  notInOmegaStar?: true;
  /** Its journey (GET /serials/{id}/journey): where it went, what it's built with; null on a server without one. */
  journey?: UnitJourney | null;
}

async function findSerial(call: Call, ref: { serial?: string; fl?: string }): Promise<RawSerial | null> {
  if (ref.serial && UUID.test(ref.serial)) return ((await or404(call("GET", `/api/v1/serials/${encodeURIComponent(ref.serial)}`)))?.body ?? null) as RawSerial | null;
  if (ref.serial) return items<RawSerial>(await call("GET", `/api/v1/serials?serial_no=${encodeURIComponent(ref.serial)}`))[0] ?? null;
  if (!ref.fl) return null;
  // A slot: whichever unit is provisioned or installed there.
  const fl = (await orNull(call("GET", `/api/v1/functional-locations/${encodeURIComponent(ref.fl)}`)))?.body as RawFl | null;
  if (!fl) return null;
  const q = `site_id=${encodeURIComponent(fl.site_id)}&limit=200`;
  const [prov, inst] = await Promise.all([
    orNull(call("GET", `/api/v1/provisionings?${q}`)),
    orNull(call("GET", `/api/v1/installed-assets?${q}&current=true`)),
  ]);
  const hit = [
    ...items<{ serial_id: string; functional_location_id: string | null }>(inst),
    ...items<{ serial_id: string; functional_location_id: string | null }>(prov),
  ].find((x) => x.functional_location_id === fl.id);
  return hit ? ((await orNull(call("GET", `/api/v1/serials/${hit.serial_id}`)))?.body as RawSerial | null) : null;
}

/** "p3-" + the serial in lower case: how the simulated units are named on their controllers. */
export const conventionSystemId = (serialNo: string) => `p3-${serialNo.toLowerCase()}`;

/** Which reachable site EMS runs `system`: its systems/status list says. */
async function siteRunning(ems: EmsCall, sites: string[], system: string): Promise<string | null> {
  for (const site of sites) {
    const r = await ems(site, "/api/v1/systems/status?limit=500").catch(() => null);
    const list = ((r?.body as { systems?: SystemStatus[] })?.systems ?? []) as SystemStatus[];
    if (list.some((s) => s.system_id === system)) return site;
  }
  return null;
}

export async function resolveEms(
  ems: EmsCall,
  sites: string[],
  serialNo: string,
  link: { ems_site_id: string; ems_system_id: string } | null,
  provSystem: string | null,
): Promise<EmsTarget | null> {
  if (link) return { site: link.ems_site_id, system: link.ems_system_id, via: "ems_link", reachable: sites.includes(link.ems_site_id) };
  for (const [system, via] of [
    [provSystem, "provisioning"],
    [conventionSystemId(serialNo), "convention"],
  ] as const) {
    if (!system) continue;
    const site = await siteRunning(ems, sites, system);
    if (site) return { site, system, via, reachable: true };
  }
  return null;
}

function linksOf(conns: RawConnection[], slot: RawFl, fls: Map<string, RawFl>): Link[] {
  return conns.map((c) => {
    const outbound = c.from_functional_location_id === slot.id;
    const peerFl = fls.get(outbound ? c.to_functional_location_id : c.from_functional_location_id);
    const peer = peerFl ? nameOf(peerFl, fls) : "another place";
    return {
      cls: c.cable_class,
      text: `${CLASS_LABEL[c.cable_class] ?? c.cable_class} ${outbound ? "to" : "from"} ${peer}`,
      lengthM: c.length_m,
      status: c.status,
      peer: peerFl?.code ?? "",
    };
  });
}

/** A unit only its controller knows (opened from the site strip, no serial in Omega Star). */
function controllerOnly(system: string, site: string): UnitRecord {
  return {
    serial: { id: "", serial_no: system, part_id: "", status: "" },
    part: null,
    site: null,
    slot: null,
    commissioning: null,
    ems: { site, system, via: "convention", reachable: true },
    links: [],
    simulated: false,
    scenario: null,
    agents: new Map(),
    notInOmegaStar: true,
  };
}

export async function loadUnitRecord(
  call: Call,
  ems: EmsCall,
  ref: { serial?: string; fl?: string; system?: string; ems?: string },
  sites?: string[],
): Promise<UnitRecord | null> {
  const serial = await findSerial(call, ref);
  if (!serial) return ref.system && ref.ems ? controllerOnly(ref.system, ref.ems) : null;
  const sid = encodeURIComponent(serial.id);
  const [part, links, comms, installs, provs, agents, reach, journey] = await Promise.all([
    orNull(call("GET", `/api/v1/parts/${encodeURIComponent(serial.part_id)}`)),
    orNull(call("GET", `/api/v1/ems-links?serial_id=${sid}`)),
    orNull(call("GET", `/api/v1/commissionings?serial_id=${sid}`)),
    orNull(call("GET", `/api/v1/installed-assets?serial_id=${sid}&current=true`)),
    orNull(call("GET", `/api/v1/provisionings?serial_id=${sid}`)),
    listPages<{ id: string; name: string }>(call, "/api/v1/agents").catch(() => ({ items: [] })),
    sites ? Promise.resolve(sites) : reachableEmsSites().catch(() => [] as string[]),
    orNull(call("GET", `/api/v1/serials/${sid}/journey`)),
  ]);
  const inst = items<{ site_id: string; functional_location_id: string | null }>(installs)[0] ?? null;
  const prov = items<{ site_id: string; functional_location_id: string | null; ems_system_id?: string | null }>(provs)[0] ?? null;
  const comm = items<Commissioning>(comms).sort((a, b) => (a.status === "complete" ? -1 : b.status === "complete" ? 1 : 0))[0] ?? null;
  const flId = inst?.functional_location_id ?? prov?.functional_location_id ?? comm?.functional_location_id ?? null;
  const siteId = inst?.site_id ?? prov?.site_id ?? comm?.site_id ?? null;
  const [siteReply, flPage] = await Promise.all([
    siteId ? orNull(call("GET", `/api/v1/sites/${encodeURIComponent(siteId)}`)) : null,
    siteId ? listPages<RawFl>(call, "/api/v1/functional-locations", { site_id: siteId }).catch(() => ({ items: [] as RawFl[] })) : { items: [] as RawFl[] },
  ]);
  const fls = new Map(flPage.items.map((f) => [f.id, f]));
  const slot = flId ? (fls.get(flId) ?? null) : null;
  const conns = slot
    ? (
        await Promise.all(
          ["from", "to"].map((side) =>
            listPages<RawConnection>(call, "/api/v1/connections", { [`${side}_functional_location_id`]: slot.id }).catch(() => ({
              items: [] as RawConnection[],
            })),
          ),
        )
      ).flatMap((p) => p.items)
    : [];
  const link = items<{ ems_site_id: string; ems_system_id: string; active: boolean }>(links).find((l) => l.active) ?? null;
  const partBody = (part?.body ?? null) as UnitRecord["part"];
  const attrs = serial.attrs ?? {};
  return {
    serial,
    part: partBody,
    site: siteReply ? readSite(siteReply.body) : null,
    slot,
    commissioning: comm,
    ems: await resolveEms(ems, reach, serial.serial_no, link, prov?.ems_system_id ?? null),
    links: linksOf(conns, slot ?? ({ id: "" } as RawFl), fls),
    simulated: attrs.simulated === true || attrs.classification === "simulated" || partBody?.part_class === "simulated",
    scenario: typeof attrs.scenario === "string" ? attrs.scenario : null,
    agents: new Map(agents.items.map((a) => [a.id, a.name])),
    journey: readJourney(journey?.body ?? null),
  };
}

// ---------- the sim driver ----------

/** The site whose units exodyne-ems-day drives (it only writes to the :8610 sandbox and its simulator). */
export const SIM_DRIVER_SITE = "site-exodyne-local";

/**
 * Whether the sim driver writes this unit's hive az/el, engine state and alarms (the simulator leaves
 * them at 0): the driver's state file lists it (dev proxy), else, where that file can't be read, the
 * unit is on the site it drives.
 */
export async function simDriven(t: EmsTarget, units: Promise<string[] | null> = devSimUnits()): Promise<boolean> {
  const listed = await units.catch(() => null);
  return listed ? listed.includes(t.system) : t.site === SIM_DRIVER_SITE;
}

// ---------- live, from the controller ----------

/** One poll: the system's status row, metrics, diagnostics, the site policy and its recent commands. */
export async function pollLive(ems: EmsCall, t: EmsTarget): Promise<Live> {
  const id = encodeURIComponent(t.system);
  const [status, metrics, diag, flow, cmds] = await Promise.all([
    ems(t.site, "/api/v1/systems/status?limit=500"),
    orNull(ems(t.site, `/api/v1/systems/${id}/metrics`)),
    orNull(ems(t.site, `/api/v1/systems/${id}/diagnostics`)),
    orNull(ems(t.site, "/api/v1/site/power-flow")),
    orNull(ems(t.site, `/api/v1/commands?system_id=${id}&limit=20`)),
  ]);
  const systems = ((status.body as { systems?: SystemStatus[] })?.systems ?? []) as SystemStatus[];
  return {
    status: systems.find((s) => s.system_id === t.system) ?? null,
    metrics: (metrics?.body ?? null) as Metrics | null,
    diag: (diag?.body ?? null) as Diagnostics | null,
    policy: ((flow?.body as { policy?: Policy })?.policy ?? null) as Policy | null,
    commands: items<Command>(cmds),
  };
}

// ---------- the log ----------

export interface LogResult {
  lines: LogLine[];
  /** Sources that couldn't be read, and why (e.g. "EMS logs: the key lacks can_view_logs"). */
  gaps: string[];
}

const by = (agents: Map<string, string>, id: string | null | undefined) => (id ? (agents.get(id) ?? "an agent") : null);

/** Omega Star's side: serial history, faults, commissioning checklist, scans and measurements. */
/** One serial history row (GET /serials/{id}/history, what the serial page's timeline reads). */
export interface HistoryRow {
  at: string;
  kind: string;
  title: string;
  ref: { kind: string; id: string; code: string; title: string };
  agent_id?: string | null;
  key_id?: string | null;
}

/** The serial's history as log lines, so this log tells the same story as its record's timeline. */
export function historyLines(rows: HistoryRow[], agents: Map<string, string>, sites: readonly KnownSite[] = []): LogLine[] {
  return rows.map((h) => {
    const sev = /^(critical|major|minor|info)\b/i.exec(h.title)?.[1];
    const bol = /\b([A-Z0-9]+-(?:SIM-)?BOL-[A-Z0-9-]+)\b/.exec(h.title)?.[1] ?? null;
    return {
      id: `hist:${h.kind}:${h.key_id ?? h.ref.id}:${h.at}`,
      at: h.at,
      source: "omegastar",
      text: h.title ? unitHistoryTitle(h.title, sites) : h.kind.replace(/_/g, " "),
      raw: h.title,
      kind: h.kind,
      level: h.kind === "fault" || h.kind === "ncr" ? levelOf(sev) : "info",
      by: by(agents, h.agent_id),
      shipment: bol,
    };
  });
}

/**
 * Omega Star's side: the serial's history (the serial page's timeline: builds, moves, installs,
 * commissioning, faults), plus wiring faults on its slot. A server without /history gets the rows
 * read one by one instead (serial audit, faults, scans, measurements, commissioning checklist).
 */
export async function omegastarLog(call: Call, u: UnitRecord): Promise<LogLine[]> {
  const hist = await listPages<HistoryRow>(call, `/api/v1/serials/${encodeURIComponent(u.serial.id)}/history`, {}, 3).catch(() => null);
  if (!hist) return legacyLog(call, u);
  const site = u.slot && u.site ? await orNull(call("GET", `/api/v1/faults?site_id=${encodeURIComponent(u.site.id)}&limit=200`)) : null;
  const flFaults = items<FaultRow>(site).filter((f) => f.functional_location_id === u.slot?.id && f.scenario?.startsWith("wiring"));
  return [...historyLines(hist.items, u.agents, u.site ? [u.site] : []), ...flFaults.flatMap((f) => faultLines(f, "wiring", u.agents))];
}

async function legacyLog(call: Call, u: UnitRecord): Promise<LogLine[]> {
  const sid = encodeURIComponent(u.serial.id);
  const [audit, faults, scans, meas, siteFaults] = await Promise.all([
    orNull(call("GET", `/api/v1/audit?entity_id=${sid}&limit=200`)),
    orNull(call("GET", `/api/v1/faults?serial_id=${sid}&limit=200`)),
    orNull(call("GET", `/api/v1/scans?entity_id=${sid}&limit=100`)),
    orNull(call("GET", `/api/v1/measurements?serial_id=${sid}&limit=100`)),
    u.slot && u.site ? orNull(call("GET", `/api/v1/faults?site_id=${encodeURIComponent(u.site.id)}&limit=200`)) : null,
  ]);
  const lines: LogLine[] = [];
  for (const a of items<{ id: string; action: string; occurred_at: string; payload: Record<string, unknown>; agent_id: string | null }>(audit)) {
    const text =
      a.action === "serial.created"
        ? "Created in Omega Star"
        : a.action === "serial.status_changed"
          ? unitHistoryTitle(`Status -> ${String(a.payload?.status ?? "?")}`)
          : a.action.replace(/[._]/g, " ");
    lines.push({ id: `audit:${a.id}`, at: a.occurred_at, source: "omegastar", text, by: by(u.agents, a.agent_id) });
  }
  const unitFaults = items<FaultRow>(faults);
  const flFaults = items<FaultRow>(siteFaults).filter((f) => f.functional_location_id === u.slot?.id && !unitFaults.some((x) => x.id === f.id));
  lines.push(
    ...unitFaults.flatMap((f) => faultLines(f, "omegastar", u.agents)),
    ...flFaults.flatMap((f) => faultLines(f, f.scenario?.startsWith("wiring") ? "wiring" : "omegastar", u.agents)),
  );
  for (const s of items<{ id: string; occurred_at: string; meta?: Record<string, unknown>; agent_id: string | null }>(scans))
    lines.push({
      id: `scan:${s.id}`,
      at: s.occurred_at,
      source: "omegastar",
      text: `Scanned${s.meta?.agent ? ` by ${String(s.meta.agent)}` : ""}`,
      by: by(u.agents, s.agent_id),
    });
  for (const m of items<{
    id: string;
    occurred_at: string;
    name: string;
    value: number | null;
    unit: string | null;
    pass: boolean | null;
    agent_id: string | null;
  }>(meas))
    lines.push({
      id: `meas:${m.id}`,
      at: m.occurred_at,
      source: "omegastar",
      text: `Measured ${m.name.replace(/_/g, " ")}: ${m.value ?? "—"}${m.unit ? ` ${m.unit}` : ""}${m.pass === false ? " (fail)" : m.pass ? " (pass)" : ""}`,
      level: m.pass === false ? "warning" : "info",
      by: by(u.agents, m.agent_id),
    });
  const c = u.commissioning;
  if (c) {
    for (const it of c.checklist ?? [])
      if (it.at && it.status !== "pending")
        lines.push({
          id: `chk:${c.id}:${it.code}`,
          at: it.at,
          source: "omegastar",
          text: `Commissioning: ${it.title} — ${it.status}`,
          level: it.status === "fail" ? "warning" : "info",
          by: by(u.agents, it.by?.agent_id),
        });
    if (c.completed_at) lines.push({ id: `comm:${c.id}`, at: c.completed_at, source: "omegastar", text: "Commissioned", by: null });
  }
  return lines;
}

interface FaultRow {
  id: string;
  functional_location_id: string | null;
  source: string;
  severity: string;
  title: string;
  occurred_at: string;
  acknowledged_at: string | null;
  closed_at: string | null;
  scenario: string | null;
  agent_id: string | null;
}

const SOURCE: Record<string, string> = { ems: "the site EMS", robot: "a robot", human: "a person", test: "a test", sim: "a simulation" };
const SEV: Record<string, string> = { critical: "Critical", major: "Major", minor: "Minor", info: "Info", warning: "Warning" };

function faultLines(f: FaultRow, source: LogLine["source"], agents: Map<string, string>): LogLine[] {
  const who = SOURCE[f.source] ?? f.source;
  return [
    { id: `fault:${f.id}`, at: f.occurred_at, source, text: `${SEV[f.severity.toLowerCase()] ?? f.severity} fault from ${who}: ${f.title}`, level: levelOf(f.severity), by: by(agents, f.agent_id) },
    ...(f.acknowledged_at ? [{ id: `fault-ack:${f.id}`, at: f.acknowledged_at, source, text: `Fault acknowledged: ${f.title}` }] : []),
    ...(f.closed_at ? [{ id: `fault-close:${f.id}`, at: f.closed_at, source, text: `Fault closed: ${f.title}` }] : []),
  ];
}

/** The controller's side: alarms, events and logs for this system, and the commands sent to it. */
export async function emsLog(ems: EmsCall, t: EmsTarget): Promise<LogResult> {
  const id = encodeURIComponent(t.system);
  const [alarms, events, cmds, logs] = await Promise.all([
    orNull(ems(t.site, `/api/v1/alarms?system_id=${id}&limit=200`)),
    orNull(ems(t.site, "/api/v1/events?limit=500")),
    orNull(ems(t.site, `/api/v1/commands?system_id=${id}&limit=100`)),
    ems(t.site, `/api/v1/logs?system_id=${id}&limit=200`).then(
      (r) => ({ r, gap: null as string | null }),
      (e: { status?: number; message?: string }) => ({
        r: null,
        gap: e?.status === 403 ? "The site EMS's own logs aren't shown: this key may not read them." : "The site EMS's own logs couldn't be read just now.",
      }),
    ),
  ]);
  const evs = ((events?.body as { events?: { id: string; at: string; source: string; kind: string; message: string }[] })?.events ?? []) as Parameters<
    typeof eventLines
  >[0];
  const logItems = ((logs.r?.body as { items?: unknown[]; logs?: unknown[] })?.items ?? (logs.r?.body as { logs?: unknown[] })?.logs ?? []) as Parameters<
    typeof emsLogLines
  >[0];
  const sim = await devSimEvents(t.system).catch(() => null);
  return {
    lines: [
      ...alarmLines(items<EmsAlarm>(alarms)),
      ...eventLines(evs, t.system),
      ...commandLines(items<Command>(cmds)),
      ...emsLogLines(logItems),
      ...simLines(sim ?? []),
    ],
    gaps: [logs.gap].filter((x): x is string => !!x),
  };
}

// ---------- site live (the glance page's strip) ----------

export interface SiteLive {
  site: string;
  units: number;
  online: number;
  kw: number;
  avgSoc: number | null;
  headline: string | null;
  /** The decision in a few words (policyPhrase). */
  phrase: string | null;
  /** The controller's system ids, for opening a unit. */
  systems: string[];
}

export async function siteLive(ems: EmsCall, site: string): Promise<SiteLive> {
  const [status, flow] = await Promise.all([ems(site, "/api/v1/systems/status?limit=500"), orNull(ems(site, "/api/v1/site/power-flow"))]);
  const systems = ((status.body as { systems?: SystemStatus[] })?.systems ?? []) as SystemStatus[];
  const socs = systems.map((s) => s.soc_pct).filter((x): x is number => typeof x === "number");
  return {
    site,
    units: systems.length,
    online: systems.filter((s) => s.connectivity === "online").length,
    kw: systems.reduce((n, s) => n + (s.power_kw ?? 0), 0),
    avgSoc: socs.length ? socs.reduce((a, b) => a + b, 0) / socs.length : null,
    headline: ((flow?.body as { policy?: Policy })?.policy?.headline ?? null) as string | null,
    phrase: policyPhrase(((flow?.body as { policy?: Policy })?.policy ?? null) as Policy | null),
    systems: systems.map((s) => s.system_id).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  };
}
