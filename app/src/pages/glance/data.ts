// At a glance (exodyne.glance): where every P3 unit is in its lifecycle, which workstreams are
// writing to Omegastar right now, and the few things that need someone. Everything is read over
// REST (no route of its own) and summed up here, in pure functions the tests run over a fake.

import feedsJson from "../../../../catalog/feeds.json";
import type { Site } from "../commission/contract";
import { readSite } from "../commission/contract";
import { STAGES as RAIL_STAGES, STATUS_STAGE, type StageId } from "../entity/lifecycle";
import { listPages, omegastarCall, type Call } from "../../omega/osRest";
import { explainCode, isSimulated, scenarioName, scenarioOf } from "../../ui/human";
import { fleetIndex, ONLINE_WORDS, siteStep, type UnitFacts } from "../../omega/fleet";
import { distinctUnitNames } from "../../ui/human/helpers";
import { emsSiteName, siteName, unitName, withoutSimTail } from "../home/words";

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
  /** When the serial last changed (its status, mostly): Home's "since Oct 16". */
  updated_at?: string | null;
}
export interface RawCommissioning {
  id: string;
  serial_id: string;
  site_id: string;
  ems_link_id: string | null;
  status: string;
  completed_at?: string | null;
  updated_at?: string | null;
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
  code?: string | null;
  serial_id?: string | null;
  attrs?: Record<string, unknown>;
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

/** What the rail needs, which arrives before the faults, feeds and runs (the page draws it first). */
export type GlanceUnits = Pick<GlanceSnapshot, "sites" | "parts" | "serials" | "commissionings" | "emsLinks" | "installs">;

/** Installed units whose part isn't flagged P3 (older sim runs) are read one by one, at most this many. */
export const EXTRA_SERIALS = 50;

/**
 * Everything the page shows. `onUnits` gets the units' part as soon as it is read, so the rail can
 * be drawn while the audit log (the slow part) is still coming.
 */
export async function loadGlance(call: Call = omegastarCall, now = Date.now(), onUnits?: (u: GlanceUnits) => void): Promise<GlanceSnapshot> {
  const list = <T>(path: string, q: Record<string, string> = {}) => listPages<T>(call, path, q).then((r) => r.items);
  const rest = Promise.all([
    list<RawFault>("/api/v1/faults", { status: "open" }),
    list<RawFault>("/api/v1/faults", { status: "acknowledged" }),
    listPages<RawConnection>(call, "/api/v1/connections"),
    list<{ id: string; name: string }>("/api/v1/agents"),
    loadAudit(call, now),
  ]);
  rest.catch(() => {}); // awaited below; this only keeps an early failure from being reported as unhandled
  const [sites, parts, commissionings, emsLinks, installs] = await Promise.all([
    list<unknown>("/api/v1/sites"),
    list<RawPart>("/api/v1/parts"),
    list<RawCommissioning>("/api/v1/commissionings"),
    list<RawEmsLink>("/api/v1/ems-links"),
    list<RawInstall>("/api/v1/installed-assets"),
  ]);
  const p3 = parts.filter(isP3Part);
  const serials = (await Promise.all(p3.map((p) => list<RawSerial>("/api/v1/serials", { part_id: p.id })))).flat();
  // Units installed at a site whose part isn't flagged P3 still count: the Overview counts them too.
  const have = new Set(serials.map((x) => x.id));
  const missing = [...new Set(installs.filter((i) => !i.valid_to).map((i) => i.serial_id))].filter((id) => !have.has(id)).slice(0, EXTRA_SERIALS);
  const extra = (
    await Promise.all(
      missing.map((id) =>
        call("GET", `/api/v1/serials/${encodeURIComponent(id)}`).then(
          (r) => r.body as RawSerial,
          () => null,
        ),
      ),
    )
  ).filter((x): x is RawSerial => !!x && typeof x.id === "string" && typeof x.serial_no === "string");
  const p3Ids = new Set(p3.map((p) => p.id));
  const extraParts = parts.filter((p) => !p3Ids.has(p.id) && extra.some((x) => x.part_id === p.id));
  const u: GlanceUnits = {
    sites: sites.map(readSite).filter((x): x is Site => !!x),
    parts: [...p3, ...extraParts],
    serials: [...serials, ...extra],
    commissionings,
    emsLinks,
    installs,
  };
  onUnits?.(u);
  const [open, acked, connections, agents, audit] = await rest;
  return { ...u, faults: [...open, ...acked], connections: connections.items, connectionsTruncated: connections.truncated, agents, audit };
}

// ---------- the P3 lifecycle ----------

/**
 * The rail's stages and names are the serial page's (entity/lifecycle.ts STAGES). An installed unit's
 * place is omega/fleet's siteStep, the split the Overview and Sites count: Install (installed, nothing
 * commissioned yet), Commission (commissioned or under way, not online), Operate (online). Before it is
 * installed, its serial status says (STATUS_STAGE). A serial marked installed or deploying with no
 * install record sits off the rail ("unplaced"): it is a data check, not a unit on site.
 */
const HINT: Record<StageId, string> = {
  procure: "planned, parts on order",
  build: "being built or tested",
  ship: "on the road to site",
  deploy: "installed, not commissioned yet",
  commission: "commissioned or under way, not online yet",
  operate: ONLINE_WORDS,
};
const WORDS: Partial<Record<StageId, string>> = {
  procure: "planned",
  build: "in build",
  ship: "on the road",
};
/** Serial statuses that say "at a site": without an install record the unit is unplaced. */
const ON_SITE = new Set(["installed", "in_deployment"]);
/** The off-rail list (`stage=unplaced`): what it is, in the rail's words. */
export const UNPLACED = { label: "No install recorded", hint: "marked installed or deploying, but no site install is recorded" } as const;

export const STAGES = RAIL_STAGES.map((st) => ({ ...st, hint: HINT[st.id] }));
export type Stage = StageId;

export interface Unit {
  id: string;
  serial: string;
  /** The unit in words: "P3 #0094", "QR unit 1"; the serial number when it isn't one we mint. */
  name: string;
  /** Omegastar's serial status (planned, in_build, built, tested, shipped, installed, …). */
  status: string;
  /** null for returned and retired units (off the rail). */
  stage: Stage | null;
  site: Site | null;
  simulated: boolean;
  /** The simulation that made it, when it says. */
  scenario: string | null;
  /** Online in a site EMS (fleet.ts: the same definition the Overview counts). */
  online: boolean;
  /** Its newest commissioning is complete. */
  commissioned: boolean;
  /** It has an open install. */
  installed: boolean;
  /** Its status says it is at a site, but no install is recorded (off the rail, a data check). */
  unplaced: boolean;
  /** When its serial last changed (≈ when it reached its status). */
  since?: string | null;
}

/** A part made by a simulation says so (part_class or attrs.classification "simulated"). */
export const isSimPart = (p: RawPart | undefined) => !!p && (p.part_class === "simulated" || p.attrs?.classification === "simulated");

/** One row per P3 unit with its stage, derived as the serial page and the Overview derive it (omega/fleet). */
export function units(s: GlanceUnits): Unit[] {
  const parts = new Map(s.parts.map((p) => [p.id, p]));
  const sites = new Map(s.sites.map((x) => [x.id, x]));
  const idx = fleetIndex({ installs: s.installs, commissionings: s.commissionings, emsLinks: s.emsLinks });
  // Runs reuse numbers ("P3 #0001" is a Mideast, a QR bench and a live-demo unit): only those get the run's name.
  const names = distinctUnitNames(s.serials.map((x) => x.serial_no));
  return s.serials.map((x) => {
    const f = idx.of(x.id, x.status);
    const { stage, unplaced } = placeOf(f);
    const part = parts.get(x.part_id);
    const code = explainCode(x.serial_no);
    return {
      id: x.id,
      serial: x.serial_no,
      name: names.get(x.serial_no) ?? unitName(x.serial_no),
      status: x.status,
      stage,
      site: (f.siteId && sites.get(f.siteId)) || null,
      simulated: isSimPart(part) || isSimulated(part) || !!code?.isSim,
      scenario: scenarioOf(part) ?? (code?.isSim && code.run ? code.run : null),
      online: f.online,
      commissioned: f.commissioned,
      installed: f.installed && !!stage,
      unplaced,
      since: x.updated_at ?? null,
    };
  });
}

const TERMINAL = new Set(["returned", "retired"]);

/** A unit's stage: fleet's siteStep once installed (or online), else its serial status; unplaced when that says "on site". */
function placeOf(f: UnitFacts): { stage: Stage | null; unplaced: boolean } {
  const state = f.state;
  if (state && TERMINAL.has(state)) return { stage: null, unplaced: false };
  const step = siteStep(f);
  if (step) return { stage: step === "online" ? "operate" : step === "commission" ? "commission" : "deploy", unplaced: false };
  if (state === "commissioning") return { stage: "commission", unplaced: false };
  if (state && ON_SITE.has(state)) return { stage: null, unplaced: true };
  return { stage: state ? (STATUS_STAGE[state] ?? null) : null, unplaced: false };
}

export function stageCounts(us: Unit[]): Record<Stage, number> {
  const out = Object.fromEntries(STAGES.map((st) => [st.id, 0])) as Record<Stage, number>;
  for (const u of us) if (u.stage) out[u.stage] += 1;
  return out;
}

/** "a, b and c" */
export const joinAnd = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * "121 P3 units: 81 in build, 28 installed (16 online) and 12 with no install recorded." Installed and
 * online are the Overview's tiles (omega/fleet); stages with none are left out.
 */
export function lifecycleSentence(us: Unit[]): string {
  const tracked = us.filter((u) => u.stage || u.unplaced);
  if (!tracked.length) return "No P3 units in Omega Star yet.";
  const c = stageCounts(us);
  const parts = STAGES.filter((st) => WORDS[st.id] && c[st.id] > 0).map((st) => `${c[st.id].toLocaleString("en-US")} ${WORDS[st.id]}`);
  const installed = us.filter((u) => u.installed).length;
  const online = us.filter((u) => u.online && u.stage).length;
  if (installed) parts.push(`${installed.toLocaleString("en-US")} installed (${online ? `${online.toLocaleString("en-US")} online` : "none online yet"})`);
  else if (online) parts.push(`${online.toLocaleString("en-US")} online`);
  // Being installed (in_deployment) is the start of Install; marked installed with no record is a data check.
  const starting = us.filter((u) => u.unplaced && u.status === "in_deployment").length;
  const unplaced = us.filter((u) => u.unplaced).length - starting;
  if (starting) parts.push(`${starting.toLocaleString("en-US")} being installed`);
  if (unplaced) parts.push(`${unplaced.toLocaleString("en-US")} with no install recorded`);
  return `${plural(tracked.length, "P3 unit")}: ${joinAnd(parts)}.`;
}

/** "3 things need someone." / "Nothing needs anyone right now." */
export const needsSentence = (n: number) => (n ? `${n === 1 ? "1 thing needs" : `${n} things need`} someone.` : "Nothing needs anyone right now.");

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
      const who = writerName(name);
      if (recent) others.set(who, (others.get(who) ?? 0) + 1);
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

/**
 * A writer that is in no workstream, in words: "heartbeat-dodo-sim-2" → "Sim computer check-ins",
 * "Omega Star (EXOMAC-FA)#3b39052a" → "Omega Star desktop (EXOMAC-FA)". Others keep their name.
 */
export function writerName(name: string): string {
  if (/^heartbeat-/i.test(name)) return "Sim computer check-ins";
  const app = name.match(/^Omega Star \(([^)]+)\)#[0-9a-f]+$/i);
  // Someone's own Omega Star app; the computer's host name is no one's business on this page (R1 #33).
  if (app) return "Omega Star apps";
  if (name === "people") return "People";
  return name.replace(/#[0-9a-f]{6,}$/i, "");
}

/** "2 min ago", "3 h ago", or the date; "—" when nothing in the window. */
export function ago(at: number | null, now: number): string {
  if (at === null) return "—";
  const s = Math.max(0, (now - at) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 30 * 86400) return `${Math.round(s / 86400)} d ago`;
  return new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
}

// ---------- needs attention ----------

export interface Attention {
  id: "faults" | "commission" | "specs";
  text: string;
  detail?: string;
  page: string;
  params?: Record<string, string>;
  /** The button's words: "Review faults", "Commission them". */
  action?: string;
}

const COMMISSION_PAGE = "deploy.commission";

/** At most three lines, each only when there is something to say. */
export function attention(s: Pick<GlanceSnapshot, "faults" | "connections" | "sites" | "connectionsTruncated">, us: Unit[], now: number): Attention[] {
  const out: Attention[] = [];
  const sites = new Map(s.sites.map((x) => [x.id, x]));
  const faults = [...s.faults].sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
  if (faults.length) {
    const f = faults[0];
    const where = new Set(faults.map((x) => x.site_id ?? ""));
    const one = where.size === 1 && f.site_id ? siteName(sites.get(f.site_id)) : "";
    const at = f.site_id && !one ? siteName(sites.get(f.site_id)) : "";
    out.push({
      id: "faults",
      text: `${plural(faults.length, "open fault")}${one ? ` at ${one}` : ""}`,
      detail: `newest: ${withoutSimTail(f.title)}${at ? ` at ${at}` : ""} (${ago(Date.parse(f.occurred_at), now)})`,
      page: "ops.board",
      action: "Review faults",
    });
  }
  // The Overview's Deployment "Needs you" lines: the rail's Install and Commission stages (omega/fleet siteStep).
  const waiting = us.filter((u) => u.installed && u.stage === "deploy").length;
  const darkUs = us.filter((u) => u.installed && u.stage === "commission");
  const dark = darkUs.length;
  const how = darkUs.every((u) => u.commissioned) ? "commissioned" : "commissioned or being commissioned";
  if (waiting || dark)
    out.push({
      id: "commission",
      text: waiting ? `${plural(waiting, "installed unit")} ${waiting === 1 ? "isn't" : "aren't"} commissioned yet` : `${plural(dark, "unit")} ${how} but not ${ONLINE_WORDS}`,
      detail: waiting && dark ? `${dark} more ${dark === 1 ? "is" : "are"} ${how} but not ${ONLINE_WORDS}` : undefined,
      page: COMMISSION_PAGE,
      action: waiting ? "Commission them" : "Open Commission",
    });
  const pending = s.connections.filter((c) => !c.cable_part_id && c.status !== "removed");
  if (pending.length) {
    const sitesWith = new Set(pending.map((c) => c.site_id)).size;
    out.push({
      id: "specs",
      text: `${pending.length.toLocaleString("en-US")}${s.connectionsTruncated ? "+" : ""} cable run${pending.length === 1 ? "" : "s"} waiting on electrical design for a cable spec`,
      detail: sitesWith > 1 ? `across ${sitesWith} sites` : undefined,
      page: "deploy.connections",
      action: "See the runs",
    });
  }
  return out.slice(0, 3);
}

// ---------- how much of it is simulated ----------

export interface SimShare {
  sim: number;
  total: number;
  /** The simulations, in words ("manufacturing line simulation", "QR rehearsal"). */
  sources: string[];
}

/** How many units come from simulation runs, and which. */
export function simShare(us: Unit[], s?: Pick<GlanceSnapshot, "faults" | "connections">): SimShare {
  const sources = new Set<string>();
  // A scenario the kit doesn't know yet ("wiring-bench/X04R1") still reads as words: "Wiring bench".
  const name = (scenario: string) => {
    const known = scenarioName(scenario).replace(/ · run .*$/, "");
    if (known !== scenario) return known;
    const words = scenario.split("/")[0].replace(/[-_]+/g, " ").trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
  for (const u of us) if (u.simulated) sources.add(u.scenario ? name(u.scenario) : "simulation runs");
  for (const x of [...(s?.faults ?? []), ...(s?.connections ?? [])]) if (x.scenario) sources.add(name(x.scenario));
  sources.delete("simulation runs");
  return { sim: us.filter((u) => u.simulated).length, total: us.length, sources: [...sources].filter(Boolean).sort() };
}

/** The Simulated-data banner's sentence, or null when nothing shown is simulated. */
export function simLine(s: Pick<GlanceSnapshot, "faults" | "connections">, us: Unit[]): string | null {
  const share = simShare(us, s);
  const simOther = [...s.faults, ...s.connections].some((x) => x.scenario || isSimulated(x));
  if (!share.sim && !simOther) return null;
  const from = share.sources.length ? ` (${joinAnd(share.sources.slice(0, 4))}${share.sources.length > 4 ? " and others" : ""})` : "";
  if (!share.total) return `The faults and cable runs here come from simulation runs${from}.`;
  if (share.sim === share.total) return `All ${plural(share.total, "unit")} come from simulation runs${from}.`;
  const real = share.total - share.sim;
  return `${share.sim.toLocaleString("en-US")} of ${plural(share.total, "unit")} come from simulation runs${from}; ${real.toLocaleString("en-US")} ${real === 1 ? "is" : "are"} real.`;
}

// ---------- site live (the strip under the rail) ----------

/** Units linked (EMS link, active) to site EMSs no controller here answers for, with the EMS in words. */
export function unreachableLinks(links: RawEmsLink[], reachable: string[], sites: readonly Site[] = []): { site: string; name: string; units: number }[] {
  const by = new Map<string, number>();
  for (const l of links) if (l.active && l.ems_site_id && !reachable.includes(l.ems_site_id)) by.set(l.ems_site_id, (by.get(l.ems_site_id) ?? 0) + 1);
  return [...by].map(([site, units]) => ({ site, name: emsSiteName(site, sites), units })).sort((a, b) => b.units - a.units);
}

/** "site-exodyne-wiring · 12 of 12 units online · 296 kW · battery 100 % on average" */
export function siteLiveLine(s: { site: string; units: number; online: number; kw: number; avgSoc: number | null }): string {
  const parts = [`${s.online} of ${plural(s.units, "unit")} online`, `${s.kw.toLocaleString("en-US", { maximumFractionDigits: s.kw < 10 ? 1 : 0 })} kW`];
  if (s.avgSoc !== null) parts.push(`battery ${Math.round(s.avgSoc)} % on average`);
  return parts.join(" · ");
}
