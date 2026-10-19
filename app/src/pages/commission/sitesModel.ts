// Sites counts units, not provisioning rows: a unit is its newest current provisioning, and the
// earlier attempts (retired re-plans from soak runs) sit behind "Show past attempts". "Online" is
// the fleet's own fact about the unit (omega/fleet), counted once at the site it is installed at,
// so a site here and the Deployment overview's row for it say the same numbers.

import { onlineAt, siteStep, type SiteStep, type SiteUnits, type UnitFacts } from "../../omega/fleet";
import { explainCode } from "../../ui/human";
import type { ProvisioningRow, Site } from "./contract";
import { isSimUnit, unitName } from "./words";

/**
 * Where a unit stands, one bucket each (the filter chips partition the units). From the fleet first
 * (omega/fleet, the Overview's facts), then the unit's newest provisioning:
 *   online   the site EMS reads it now                      (fleet: online)
 *   waiting  commissioned or enrolled, not online yet       (fleet: isNotOnlineYet, or provisioning enrolled)
 *   todo     installed here, no commissioning done yet      (fleet: isToCommission)
 *   failed   its last scan here failed
 *   planned  planned for this site with a QR label, not installed yet (commissioning installs it)
 *   past     only retired attempts
 */
export type Bucket = "todo" | "planned" | "failed" | "waiting" | "online" | "past";

export interface UnitRow {
  key: string;
  /** The unit's current provisioning (the newest one that isn't retired; else its newest). */
  current: ProvisioningRow;
  /** Earlier attempts, newest first. */
  past: ProvisioningRow[];
  bucket: Bucket;
  online: boolean;
  sim: boolean;
}

/** Newest first: created (UUIDv7 ids sort by time), then updated. */
const newer = (a: ProvisioningRow, b: ProvisioningRow) =>
  (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || b.id.localeCompare(a.id) || (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");

/**
 * `step`: the fleet's step for the unit at the row's site (omega/fleet siteStep; null when it isn't
 * installed there; undefined when the page doesn't know the fleet, as in older callers and tests).
 */
export function bucketOf(row: ProvisioningRow, online: boolean, step?: SiteStep | null): Bucket {
  if (online) return "online";
  if (step === "commission" || row.status === "enrolled") return "waiting";
  if (row.status === "failed") return "failed";
  if (row.status === "retired") return "past";
  if (step === "install") return "todo";
  return step === undefined ? "todo" : "planned";
}

/**
 * One row per unit. `isOnline(row)` is the fleet's word for the row's unit at the row's site
 * (omega/fleet onlineAt); `stepOf(row)` its step there (siteStep). Both are asked once per unit.
 */
export function unitsOf(rows: readonly ProvisioningRow[], isOnline: (row: ProvisioningRow) => boolean, stepOf?: (row: ProvisioningRow) => SiteStep | null): UnitRow[] {
  const groups = new Map<string, ProvisioningRow[]>();
  for (const r of rows) {
    const key = r.serialId ?? (r.serial && r.serial !== "—" ? `serial:${r.serial}` : `row:${r.id}`);
    const g = groups.get(key);
    if (g) g.push(r);
    else groups.set(key, [r]);
  }
  const out: UnitRow[] = [];
  for (const [key, g] of groups) {
    g.sort(newer);
    const current = g.find((r) => r.status !== "retired") ?? g[0];
    const past = g.filter((r) => r !== current);
    const online = isOnline(current);
    out.push({ key, current, past, bucket: bucketOf(current, online, stepOf ? stepOf(current) : undefined), online, sim: isSimUnit(current.serial, current.scenario) });
  }
  return out;
}

export interface UnitCounts {
  /** Units with a current provisioning (past-only units aren't counted). */
  all: number;
  todo: number;
  planned: number;
  failed: number;
  waiting: number;
  online: number;
  /** Earlier attempts, plus units whose only provisionings are past ones. */
  past: number;
  sim: number;
}

export function countUnits(units: readonly UnitRow[]): UnitCounts {
  const c: UnitCounts = { all: 0, todo: 0, planned: 0, failed: 0, waiting: 0, online: 0, past: 0, sim: 0 };
  for (const u of units) {
    c.past += u.past.length;
    if (u.bucket === "past") {
      c.past += 1;
      continue;
    }
    c.all += 1;
    c[u.bucket] += 1;
    if (u.sim) c.sim += 1;
  }
  return c;
}

export type Filter = "todo" | "planned" | "failed" | "waiting" | "online" | "all";
export const FILTERS: Filter[] = ["todo", "planned", "failed", "waiting", "online", "all"];

/** The filter in the tab params, older links included ("operating", "planned", …); else where the work is. */
export function filterParam(v: string | undefined, counts: UnitCounts): Filter {
  const legacy: Record<string, Filter> = { operating: "online", scanned: "planned", enrolled: "all", retired: "all" };
  const f = (FILTERS as string[]).includes(v ?? "") ? (v as Filter) : v ? legacy[v] : undefined;
  return f ?? (counts.todo + counts.failed > 0 ? "todo" : counts.planned > 0 ? "planned" : "all");
}

/** The chip a unit is under (a failed try sits under To commission too). */
export function filterOf(u: UnitRow): Filter {
  return u.bucket === "failed" || u.bucket === "todo" ? "todo" : u.bucket === "past" ? "all" : u.bucket;
}

/**
 * The filter to show for a link that names a unit (`opened`: a provisioning id, or the unit's serial id). A link with no status
 * opens the chip that holds the unit, so a shared or hand-written link never hides the unit it names
 * (R3 P1-11). `moved` says the page picked it rather than the link.
 */
export function filterFor(v: string | undefined, counts: UnitCounts, units: readonly UnitRow[], opened: string): { filter: Filter; moved: boolean; unit: UnitRow | null } {
  const filter = filterParam(v, counts);
  // A provisioning id (what the page writes), else a serial id (what a person or an agent may hand-write).
  const unit = opened
    ? (units.find((u) => u.current.id === opened || u.past.some((r) => r.id === opened)) ?? units.find((u) => u.bucket !== "past" && u.current.serialId === opened) ?? null)
    : null;
  if (!unit || v || matches(unit, filter)) return { filter, moved: false, unit };
  return { filter: filterOf(unit), moved: true, unit };
}

export function matches(u: UnitRow, f: Filter): boolean {
  if (u.bucket === "past") return false;
  if (f === "all") return true;
  if (f === "todo") return u.bucket === "todo" || u.bucket === "failed";
  return u.bucket === f;
}

export interface SiteSummary {
  /** Installed here plus planned here (not installed yet). */
  units: number;
  /** Installed here now (omega/fleet), the Overview's count for this site. */
  installed: number;
  /** Online now (omega/fleet). */
  online: number;
  /** Installed, no commissioning done yet (omega/fleet isToCommission). */
  todo: number;
  /** Commissioned or enrolled, not online yet (omega/fleet isNotOnlineYet). */
  waiting: number;
  /** Planned here with a QR label, not installed yet. */
  planned: number;
  /** Last scan failed (not installed yet). */
  failed: number;
  sim: boolean;
  /** Installed here with no commissioning scan (so no row in the list), and how many of those are online. */
  unscanned: number;
  unscannedOnline: number;
}

/**
 * Per site, in the fleet's terms (omega/fleet unitsBySite: installed, online, to commission, not online
 * yet, the Overview's numbers) plus the units only planned here, which the fleet doesn't count yet.
 * Without `installed` (older callers, tests) the rows say it alone.
 */
export function siteSummaries(
  rows: readonly ProvisioningRow[],
  isOnline: (row: ProvisioningRow) => boolean,
  installed?: ReadonlyMap<string, SiteUnits>,
  stepOf?: (row: ProvisioningRow) => SiteStep | null,
): Map<string, SiteSummary> {
  const bySite = new Map<string, ProvisioningRow[]>();
  for (const r of rows) {
    if (!r.siteId) continue;
    const l = bySite.get(r.siteId);
    if (l) l.push(r);
    else bySite.set(r.siteId, [r]);
  }
  const out = new Map<string, SiteSummary>();
  for (const site of new Set([...bySite.keys(), ...(installed?.keys() ?? [])])) {
    const units = unitsOf(bySite.get(site) ?? [], isOnline, stepOf);
    const c = countUnits(units);
    const fleet = installed?.get(site);
    const extra = unscannedAt(units, fleet);
    const extraOnline = extra.filter((f) => f.online).length;
    if (installed) {
      const inst = fleet?.installed ?? 0;
      // A failed try on a unit that isn't installed yet is still only planned here.
      const failed = units.filter((u) => u.bucket === "failed" && !fleet?.units.some((f) => f.serialId === u.current.serialId)).length;
      const sim = c.all > 0 && c.sim === c.all;
      out.set(site, { units: inst + c.planned + failed, installed: inst, online: fleet?.online ?? 0, todo: fleet?.toCommission ?? 0, waiting: fleet?.notOnlineYet ?? 0, planned: c.planned, failed, sim, unscanned: extra.length, unscannedOnline: extraOnline });
    } else {
      out.set(site, { units: c.all, installed: c.all - c.planned, online: c.online, todo: c.todo, waiting: c.waiting, planned: c.planned, failed: c.failed, sim: c.all > 0 && c.sim === c.all, unscanned: 0, unscannedOnline: 0 });
    }
  }
  return out;
}

/** The site's installed units with no current row in Sites' list (never scanned there, or only retired scans). */
export function unscannedAt(units: readonly UnitRow[], installed: SiteUnits | undefined) {
  const listed = new Set(units.filter((u) => u.bucket !== "past").map((u) => u.current.serialId));
  return (installed?.units ?? []).filter((f) => !listed.has(f.serialId));
}

/** Installed units the fleet knows here that were never scanned here, named by their serial when known. */
export function unscannedRows(facts: readonly UnitFacts[], serialNos: ReadonlyMap<string, string>) {
  return facts
    .map((f) => {
      const serialNo = serialNos.get(f.serialId) ?? null;
      const step = siteStep(f);
      const bucket: Bucket = step === "online" ? "online" : step === "commission" ? "waiting" : "todo";
      return { f, serialNo, name: serialNo ? unitName(serialNo) : "P3 unit", bucket, sim: !!serialNo && isSimUnit(serialNo) };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/**
 * "12 installed · 11 online now · 1 not online yet", "1 installed · 1 online now · 5 planned, not installed
 * yet" ("No units yet"): the Overview's words for installed units, then what is only planned here.
 */
export function summaryLine(s: SiteSummary | undefined): string {
  if (!s || !s.units) return "No units yet";
  const parts: string[] = [];
  if (s.installed) {
    parts.push(`${s.installed} installed`);
    if (s.online) parts.push(`${s.online} online now`);
    if (s.waiting) parts.push(`${s.waiting} not online yet`);
    if (s.todo) parts.push(`${s.todo} to commission`);
    if (s.planned) parts.push(`${s.planned} more planned`);
  } else if (s.planned) parts.push(`${s.planned} planned, none installed yet`);
  if (s.failed) parts.push(`${s.failed} failed`);
  return parts.join(" · ") || "No units yet";
}

/**
 * What Sites asks the fleet (omega/fleet) about a provisioning row's unit: online at the row's site, and
 * its step there (null when it isn't installed at that site). One place, so the page and the agreement
 * test ask the same way.
 */
export function askFleet(bySerial: ReadonlyMap<string, UnitFacts>) {
  return {
    isOnline: (r: ProvisioningRow) => !!r.serialId && onlineAt(bySerial.get(r.serialId), r.siteId),
    stepOf: (r: ProvisioningRow): SiteStep | null => {
      const f = r.serialId ? bySerial.get(r.serialId) : undefined;
      return f && f.installed && f.siteId === r.siteId ? siteStep(f) : null;
    },
  };
}

/** The site to show first: the one with the most units to commission, else the first with units, else the first. */
export function defaultSite(sites: readonly Site[], sums: Map<string, SiteSummary>): Site | null {
  if (!sites.length) return null;
  const work = (id: string) => {
    const x = sums.get(id);
    return x ? x.todo + x.planned + x.failed : 0;
  };
  const todo = [...sites].sort((a, b) => work(b.id) - work(a.id))[0];
  if (work(todo.id) > 0) return todo;
  return sites.find((s) => (sums.get(s.id)?.units ?? 0) > 0) ?? sites[0];
}

/** A site is simulated when its code or name says so, or every unit there is. */
export function isSimSite(site: Site, sum?: SiteSummary): boolean {
  return /\((?:sim|simulated)\b/i.test(site.name) || !!explainCode(site.code)?.isSim || !!sum?.sim;
}

// ---------- the page's process: each site's build-out ----------

/** A site's life, in order (the record's `status`), with the strip's 1-2 word labels. */
export const SITE_STAGES = [
  { key: "planned", label: "Planned", hint: "On the plan; nothing installed yet." },
  { key: "constructing", label: "Building", hint: "Units installed; none commissioned yet." },
  { key: "commissioning", label: "Commissioning", hint: "Units commissioned or under way; none online yet." },
  { key: "operating", label: "Operating", hint: "At least one unit is online." },
] as const;
export type SiteStage = (typeof SITE_STAGES)[number]["key"];
const STAGE_KEYS: readonly string[] = SITE_STAGES.map((s) => s.key);

/**
 * Where a site is in its build-out: its record's status, or further along when its units say so
 * (installed → Building, commissioned → Commissioning, online → Operating). Same rule as the
 * Deployment dashboard. Statuses off the ladder (decommissioned) stay as they are.
 */
export function siteStageOf(status: string, u: { installed: number; online: number; notOnlineYet: number } | undefined): string {
  const r = STAGE_KEYS.indexOf(status);
  if (r < 0) return status;
  const fromUnits = !u?.installed ? 0 : u.online ? 3 : u.notOnlineYet ? 2 : 1;
  return STAGE_KEYS[Math.max(r, fromUnits)];
}

/** The record says less than its units: "Still marked Planned". */
export const lagging = (status: string, stage: string) => STAGE_KEYS.includes(status) && stage !== status;

/** `stage=` from the Deployment dashboard names a unit stage: the unit filter it means. */
const UNIT_STAGE: Record<string, Filter> = { deploy: "todo", commission: "waiting", operate: "online" };

/**
 * The page's selection from its params: a site stage (strip) and a unit filter. `status` wins for units;
 * a unit-stage `stage` (deploy | commission | operate) filters units, not sites. Default: every unit.
 */
export function selectionOf(params: { stage?: string; status?: string }, counts: UnitCounts): { siteStage: SiteStage | null; filter: Filter } {
  const stage = params.stage ?? "";
  const siteStage = (STAGE_KEYS.includes(stage) ? stage : null) as SiteStage | null;
  if (params.status) return { siteStage, filter: filterParam(params.status, counts) };
  return { siteStage, filter: UNIT_STAGE[stage] ?? "all" };
}

/** A site header's status mix: the worst first (the kit shows ≤ 3). */
export function siteMix(s: SiteSummary | undefined): { label: string; count: number; tone: "bad" | "warn" | "info" | "good" | "neutral" }[] {
  if (!s) return [];
  return [
    { label: "failed", count: s.failed, tone: "bad" },
    { label: "to commission", count: s.todo, tone: "warn" },
    { label: "not online yet", count: s.waiting, tone: "info" },
    { label: "online", count: s.online, tone: "good" },
    { label: "planned", count: s.planned, tone: "neutral" },
  ];
}
