// At a glance (exodyne.glance): where every P3 unit is in its lifecycle, which workstreams are
// writing to Omegastar right now, and the few things that need someone. Everything is read over
// REST (no route of its own) and summed up here, in pure functions the tests run over a fake.

import feedsJson from "../../../../catalog/feeds.json";
import type { Site } from "../commission/contract";
import { readSite } from "../commission/contract";
import { pickUnit, unitState } from "../../omega/data/operating";
import { STAGES as RAIL_STAGES, STATUS_STAGE, type StageId } from "../entity/lifecycle";
import { listPages, omegastarCall, type Call } from "../../omega/osRest";

export type { Call };
export { omegastarCall };

// ---------- the catalog (catalog/feeds.json) ----------

export interface Workstream {
  id: string;
  name: string;
  writes: string;
  page: string;
}

export interface FeedRule {
  agents: string[];
  entities?: string[];
  anyOf?: { sitePrefix?: string; scenarioPrefix?: string; codePrefix?: string };
  to: string;
}

export interface Feeds {
  workstreams: Workstream[];
  rules: FeedRule[];
}

export const FEEDS = feedsJson as Feeds;

// ---------- the server's shapes ----------

export interface RawPart {
  id: string;
  part_number: string;
  name: string;
  part_class?: string;
  attrs?: Record<string, unknown>;
}
export interface RawSerial {
  id: string;
  serial_no: string;
  part_id: string;
  status: string;
}
export interface RawCommissioning {
  id: string;
  serial_id: string;
  site_id: string;
  ems_link_id: string | null;
  status: string;
  /** EMS-ONLINE passing is what makes a unit Operate (omega/data/operating.ts). */
  checklist?: { code: string; status: string }[];
}
export interface RawEmsLink {
  id: string;
  serial_id: string;
  active: boolean;
  ems_site_id?: string;
}
export interface RawInstall {
  id?: string;
  serial_id: string;
  site_id: string;
  valid_to: string | null;
}
export interface RawFault {
  id: string;
  site_id: string | null;
  source: string;
  severity: string;
  title: string;
  status: string;
  occurred_at: string;
  scenario: string | null;
}
export interface RawConnection {
  id: string;
  site_id: string;
  cable_part_id: string | null;
  status: string;
  scenario: string | null;
}
export interface AuditRow {
  seq: number;
  agent_id: string | null;
  entity_type: string;
  action: string;
  occurred_at: string;
  payload: Record<string, unknown> | null;
}

export interface AuditWindow {
  rows: AuditRow[];
  /** The log ran past this many rows within the hour: counts are lower bounds. */
  truncated: boolean;
}

export interface GlanceSnapshot {
  sites: Site[];
  parts: RawPart[];
  serials: RawSerial[];
  commissionings: RawCommissioning[];
  emsLinks: RawEmsLink[];
  installs: RawInstall[];
  faults: RawFault[];
  connections: RawConnection[];
  /** More runs exist than were read (the page cap): counts of them are lower bounds. */
  connectionsTruncated?: boolean;
  agents: { id: string; name: string }[];
  audit: AuditWindow;
}

// ---------- reads ----------

/** A P3 unit part says so in Omegastar: attrs.unit_kind "p3" (set by the part's producer). */
export const isP3Part = (p: RawPart): boolean => p.attrs?.unit_kind === "p3";

/** Pages of /audit read at most (200 rows each), newest first, until they reach an hour back. */
export const AUDIT_PAGES = 25;
const HOUR = 3_600_000;

/** The last hour of the audit log. /audit pages forward from a seq, so this reads back from the head. */
export async function loadAudit(call: Call, now: number, maxPages = AUDIT_PAGES): Promise<AuditWindow> {
  const head = Number(((await call("GET", "/api/v1/audit/head")).body as { seq?: number })?.seq ?? 0);
  const rows: AuditRow[] = [];
  for (let k = 1; k <= maxPages && head - (k - 1) * 200 > 0; k += 5) {
    const ks = [k, k + 1, k + 2, k + 3, k + 4].filter((i) => i <= maxPages && head - (i - 1) * 200 > 0);
    const pages = await Promise.all(
      ks.map((i) =>
        call("GET", `/api/v1/audit?after_seq=${Math.max(0, head - i * 200)}&limit=200`).then((r) =>
          ((r.body as { items?: AuditRow[] })?.items ?? []).filter((x) => x.seq <= head - (i - 1) * 200),
        ),
      ),
    );
    rows.push(...pages.flat());
    const oldest = Math.min(...rows.map((r) => Date.parse(r.occurred_at)));
    if (oldest < now - HOUR) return { rows, truncated: false };
  }
  return { rows, truncated: head > maxPages * 200 };
}

export async function loadGlance(call: Call = omegastarCall, now = Date.now()): Promise<GlanceSnapshot> {
  const list = <T>(path: string, q: Record<string, string> = {}) => listPages<T>(call, path, q).then((r) => r.items);
  const [sites, parts, commissionings, emsLinks, installs, open, acked, connections, agents, audit] = await Promise.all([
    list<unknown>("/api/v1/sites"),
    list<RawPart>("/api/v1/parts"),
    list<RawCommissioning>("/api/v1/commissionings"),
    list<RawEmsLink>("/api/v1/ems-links"),
    list<RawInstall>("/api/v1/installed-assets"),
    list<RawFault>("/api/v1/faults", { status: "open" }),
    list<RawFault>("/api/v1/faults", { status: "acknowledged" }),
    listPages<RawConnection>(call, "/api/v1/connections"),
    list<{ id: string; name: string }>("/api/v1/agents"),
    loadAudit(call, now),
  ]);
  const p3 = parts.filter(isP3Part);
  const serials = (await Promise.all(p3.map((p) => list<RawSerial>("/api/v1/serials", { part_id: p.id })))).flat();
  return {
    sites: sites.map(readSite).filter((s): s is Site => !!s),
    parts: p3,
    serials,
    commissionings,
    emsLinks,
    installs,
    faults: [...open, ...acked],
    connections: connections.items,
    connectionsTruncated: connections.truncated,
    agents,
    audit,
  };
}

// ---------- the P3 lifecycle ----------

/**
 * The rail's stages and names are the serial page's (entity/lifecycle.ts STAGES), and a unit's place
 * on it is the serial page's derivation (omega/data/operating.ts unitState): Operate once installed,
 * commissioned, EMS-ONLINE passed and its EMS link active; Commission while that is under way; else
 * its serial status (STATUS_STAGE). So At a glance and a unit's own record tell one story.
 */
const HINT: Record<StageId, string> = {
  procure: "planned, parts on order",
  build: "in build or tested at the factory",
  ship: "on the way to site",
  deploy: "installed, not yet commissioned",
  commission: "commissioning under way",
  operate: "operating: commissioned and online in the site EMS",
};
const WORDS: Record<StageId, string> = {
  procure: "planned",
  build: "in build",
  ship: "shipping",
  deploy: "installed",
  commission: "commissioning",
  operate: "operating",
};

export const STAGES = RAIL_STAGES.map((st) => ({ ...st, hint: HINT[st.id] }));
export type Stage = StageId;

export interface Unit {
  id: string;
  serial: string;
  /** Omegastar's serial status (planned, in_build, built, tested, shipped, installed, …). */
  status: string;
  /** null for returned and retired units (off the rail). */
  stage: Stage | null;
  site: Site | null;
  simulated: boolean;
}

/** A part made by a simulation says so (part_class or attrs.classification "simulated"). */
export const isSimPart = (p: RawPart | undefined) => !!p && (p.part_class === "simulated" || p.attrs?.classification === "simulated");

const byKey = <T>(rows: T[], key: (r: T) => string) => {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return m;
};

/** One row per P3 unit with its stage, derived as the serial page derives it. */
export function units(s: Pick<GlanceSnapshot, "sites" | "parts" | "serials" | "commissionings" | "emsLinks" | "installs">): Unit[] {
  const parts = new Map(s.parts.map((p) => [p.id, p]));
  const sites = new Map(s.sites.map((x) => [x.id, x]));
  const installs = byKey(s.installs, (i) => i.serial_id);
  const comms = byKey(s.commissionings, (c) => c.serial_id);
  const links = byKey(s.emsLinks, (l) => l.serial_id);
  const linkById = new Map(s.emsLinks.map((l) => [l.id, l]));
  return s.serials.map((x) => {
    const u = pickUnit(installs.get(x.id) as never, comms.get(x.id) as never, links.get(x.id) as never, (id) => (linkById.get(id) ?? null) as never);
    const state = unitState(x as never, u.openInstall, u.commissioning, u.link);
    const stage: Stage | null = state === "operating" ? "operate" : state === "commissioning" ? "commission" : state ? (STATUS_STAGE[state] ?? null) : null;
    const siteId = u.openInstall?.site_id ?? u.commissioning?.site_id;
    return { id: x.id, serial: x.serial_no, status: x.status, stage, site: (siteId && sites.get(siteId)) || null, simulated: isSimPart(parts.get(x.part_id)) };
  });
}

export function stageCounts(us: Unit[]): Record<Stage, number> {
  const out = Object.fromEntries(STAGES.map((st) => [st.id, 0])) as Record<Stage, number>;
  for (const u of us) if (u.stage) out[u.stage] += 1;
  return out;
}

/** "a, b and c" */
export const joinAnd = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "57 P3 units tracked: 17 planned, 2 installed and 38 operating." (stages with none are left out) */
export function lifecycleSentence(us: Unit[]): string {
  const tracked = us.filter((u) => u.stage);
  if (!tracked.length) return "No P3 units in Omegastar yet.";
  const c = stageCounts(us);
  const parts = STAGES.filter((st) => c[st.id] > 0).map((st) => `${c[st.id].toLocaleString("en-US")} ${WORDS[st.id]}`);
  return `${plural(tracked.length, "P3 unit")} tracked: ${joinAnd(parts)}.`;
}

// ---------- what feeds Omega Star ----------

export type Health = "active" | "idle" | "quiet";
export const ACTIVE_MS = 15 * 60_000;
export const IDLE_MS = 2 * HOUR;

export function health(lastAt: number | null, now: number): Health {
  if (lastAt === null) return "quiet";
  return now - lastAt < ACTIVE_MS ? "active" : now - lastAt < IDLE_MS ? "idle" : "quiet";
}

interface RowFacts {
  agent: string;
  entity: string;
  site: string;
  scenario: string;
  code: string;
}

function ruleMatches(r: FeedRule, f: RowFacts): boolean {
  if (!r.agents.includes(f.agent)) return false;
  if (r.entities && !r.entities.includes(f.entity)) return false;
  if (!r.anyOf) return true;
  const { sitePrefix, scenarioPrefix, codePrefix } = r.anyOf;
  return (
    (!!sitePrefix && f.site.startsWith(sitePrefix)) ||
    (!!scenarioPrefix && f.scenario.startsWith(scenarioPrefix)) ||
    (!!codePrefix && f.code.startsWith(codePrefix))
  );
}

/** The workstream an audit row belongs to: the first rule that matches, else null (another writer). */
export function classify(row: AuditRow, agentName: string, siteCode: (id: string) => string, feeds: Feeds = FEEDS): string | null {
  const p = row.payload ?? {};
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const facts = { agent: agentName, entity: row.entity_type, site: siteCode(s(p.site_id)), scenario: s(p.scenario), code: s(p.code) };
  return feeds.rules.find((r) => ruleMatches(r, facts))?.to ?? null;
}

export interface FeedRow extends Workstream {
  lastHour: number;
  lastAt: number | null;
  health: Health;
}

export interface FeedStats {
  rows: FeedRow[];
  /** Writers in no rule (tests, demos, people), with their writes in the hour. */
  others: { name: string; lastHour: number }[];
  truncated: boolean;
}

export function feedStats(s: Pick<GlanceSnapshot, "audit" | "agents" | "sites">, now: number, feeds: Feeds = FEEDS): FeedStats {
  const agents = new Map(s.agents.map((a) => [a.id, a.name]));
  const codes = new Map(s.sites.map((x) => [x.id, x.code]));
  const per = new Map<string, { n: number; last: number | null }>(feeds.workstreams.map((w) => [w.id, { n: 0, last: null }]));
  const others = new Map<string, number>();
  for (const row of s.audit.rows) {
    const at = Date.parse(row.occurred_at);
    const name = row.agent_id ? (agents.get(row.agent_id) ?? "unknown agent") : "people";
    const ws = classify(row, name, (id) => codes.get(id) ?? "", feeds);
    const recent = now - at <= HOUR;
    if (!ws || !per.has(ws)) {
      if (recent) others.set(name, (others.get(name) ?? 0) + 1);
      continue;
    }
    const p = per.get(ws)!;
    if (recent) p.n += 1;
    if (p.last === null || at > p.last) p.last = at;
  }
  return {
    rows: feeds.workstreams.map((w) => {
      const p = per.get(w.id)!;
      return { ...w, lastHour: p.n, lastAt: p.last, health: health(p.last, now) };
    }),
    others: [...others].map(([name, lastHour]) => ({ name, lastHour })).sort((a, b) => b.lastHour - a.lastHour),
    truncated: s.audit.truncated,
  };
}

/** "2 min ago", "3 h ago", or the date. */
export function ago(at: number | null, now: number): string {
  if (at === null) return "not in the last hour";
  const s = Math.max(0, (now - at) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
}

// ---------- needs attention ----------

export interface Attention {
  id: "faults" | "commission" | "specs";
  text: string;
  detail?: string;
  page: string;
  params?: Record<string, string>;
}

/** At most three lines, each only when there is something to say. */
export function attention(s: Pick<GlanceSnapshot, "faults" | "connections" | "sites" | "connectionsTruncated">, us: Unit[], now: number): Attention[] {
  const out: Attention[] = [];
  const codes = new Map(s.sites.map((x) => [x.id, x.code]));
  const faults = [...s.faults].sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
  if (faults.length) {
    const f = faults[0];
    const where = f.site_id ? codes.get(f.site_id) : null;
    out.push({
      id: "faults",
      text: `${plural(faults.length, "open fault")}`,
      detail: `Newest: ${f.title}${where ? ` at ${where}` : ""}, ${ago(Date.parse(f.occurred_at), now)}`,
      page: "ops.board",
    });
  }
  const waiting = us.filter((u) => u.stage === "deploy").length;
  if (waiting) out.push({ id: "commission", text: `${plural(waiting, "unit")} installed but not commissioned`, page: "deploy.sites" });
  const pending = s.connections.filter((c) => !c.cable_part_id && c.status !== "removed");
  if (pending.length) {
    const sitesWith = new Set(pending.map((c) => c.site_id)).size;
    out.push({
      id: "specs",
      text: `${pending.length.toLocaleString("en-US")}${s.connectionsTruncated ? "+" : ""} cable run${pending.length === 1 ? "" : "s"} waiting on electrical design for a cable spec`,
      detail: sitesWith > 1 ? `across ${sitesWith} sites` : undefined,
      page: "deploy.connections",
    });
  }
  return out.slice(0, 3);
}

// ---------- how much of it is simulated ----------

/** One quiet line: all simulated (with the scenario tags), part of it, or nothing to say. */
export function simLine(s: Pick<GlanceSnapshot, "faults" | "connections">, us: Unit[]): string | null {
  const scenarios = [...new Set([...s.faults, ...s.connections].map((x) => x.scenario).filter((x): x is string => !!x))].sort();
  const simUnits = us.filter((u) => u.simulated).length;
  const records = us.length + s.faults.length + s.connections.length;
  const simRecords = simUnits + [...s.faults, ...s.connections].filter((x) => x.scenario).length;
  if (!records) return null;
  const tags = scenarios.length ? ` (scenarios: ${scenarios.join(", ")})` : "";
  if (simRecords === records) return `All data on this page is simulated${tags}.`;
  if (simRecords === 0) return null;
  return `${simRecords * 2 >= records ? "Mostly" : "Partly"} simulated: ${simUnits} of ${us.length.toLocaleString("en-US")} units are simulated parts${tags}.`;
}

// ---------- site live (the strip under the rail) ----------

/** Units linked (EMS link, active) to sites no controller here answers for: "42 units link to SIM-EMU-…". */
export function unreachableLinks(links: RawEmsLink[], reachable: string[]): { site: string; units: number }[] {
  const by = new Map<string, number>();
  for (const l of links) if (l.active && l.ems_site_id && !reachable.includes(l.ems_site_id)) by.set(l.ems_site_id, (by.get(l.ems_site_id) ?? 0) + 1);
  return [...by].map(([site, units]) => ({ site, units })).sort((a, b) => b.units - a.units);
}

/** "site-exodyne-wiring · 12 of 12 units online · 296 kW · battery 100 % on average" */
export function siteLiveLine(s: { site: string; units: number; online: number; kw: number; avgSoc: number | null }): string {
  const parts = [`${s.online} of ${plural(s.units, "unit")} online`, `${s.kw.toLocaleString("en-US", { maximumFractionDigits: s.kw < 10 ? 1 : 0 })} kW`];
  if (s.avgSoc !== null) parts.push(`battery ${Math.round(s.avgSoc)} % on average`);
  return parts.join(" · ");
}
