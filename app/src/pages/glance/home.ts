// Home (exodyne.glance): the P3 life as a strip, a stage's units grouped by their lifetime, what needs
// someone (grouped, worst first, each owned by a space), four numbers and where the data comes from.
// Pure: GlancePage.tsx draws these; glance.test.ts runs them over fakes. Units come from ./data (REST);
// work orders, quality reports and lots from the mirror.

import type { Lot, Ncr, WorkOrder } from "../../omega/data/types";
import { fleetCounts, isActiveFault, isSeriousFault } from "../../omega/fleet";
import { isHiddenKind } from "../../omega/platform";
import type { PageRef } from "../../omega/types";
import { duration, humanTitle, scenarioName } from "../../ui/human";
import type { Stage as StripStage, Tone } from "../../ui/flow";
import { siteName, unitName, withoutSimTail } from "../home/words";
import { ago, STAGES, stageCounts, type FeedStats, type GlanceSnapshot, type GlanceUnits, type RawFault, type Stage, type Unit } from "./data";

const DAY = 86_400_000;

// ---------- the mirror rows Home reads ----------

export type WoRow = Pick<WorkOrder, "id" | "wo_number" | "serial_id" | "status" | "started_at" | "completed_at" | "updated_at">;
export type NcrRow = Pick<Ncr, "id" | "ncr_number" | "title" | "serial_id" | "site_id" | "severity" | "status">;
export type LotRow = Pick<Lot, "id" | "lot_code" | "part_id" | "status" | "received_at"> & { updated_at?: string };

export interface HomeMirror {
  /** The mirror has arrived: without it, its numbers are "—", not 0. */
  loaded: boolean;
  workOrders: readonly WoRow[];
  ncrs: readonly NcrRow[];
  lots: readonly LotRow[];
  partName?(partId: string): string;
}

export const NO_MIRROR: HomeMirror = { loaded: false, workOrders: [], ncrs: [], lots: [] };

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/** A build that started over two days ago and hasn't moved since (the Manufacturing dashboard's rule). */
export const STALLED_MS = 2 * DAY;
export const isStalled = (w: WoRow, now: number) => w.status === "in_progress" && now - ms(w.started_at) > STALLED_MS && now - ms(w.updated_at) > STALLED_MS;

const isOpenNcr = (n: NcrRow) => n.status !== "closed";
const isSeriousNcr = (n: NcrRow) => n.severity === "major" || n.severity === "critical";

/** Units whose newest commissioning failed in the last 30 days. */
export function failedUnits(s: Pick<GlanceUnits, "commissionings">, us: readonly Unit[], now: number, days = 30): Unit[] {
  const newest = new Map<string, GlanceUnits["commissionings"][number]>();
  for (const c of s.commissionings) {
    const b = newest.get(c.serial_id);
    if (!b || c.id > b.id) newest.set(c.serial_id, c);
  }
  return us.filter((u) => {
    const c = newest.get(u.id);
    const at = ms(c?.completed_at ?? c?.updated_at);
    return c?.status === "failed" && (!Number.isFinite(at) || now - at <= days * DAY);
  });
}

// ---------- everything Home counts, once ----------

/** Marked installed with no install record: a data check ("no install"). */
export const noInstall = (u: Pick<Unit, "unplaced" | "status">) => u.unplaced && u.status !== "in_deployment";
/** Being installed (in_deployment) with no install record yet: the normal start of Install, not a problem. */
export const installing = (u: Pick<Unit, "unplaced" | "status">) => u.unplaced && u.status === "in_deployment";

/** "P3 #0001"; the run ("P3 #0001 · Middle East") only where another unit in `us` has that number too. */
export function namesIn(us: readonly Pick<Unit, "id" | "serial" | "name">[]): Map<string, string> {
  const short = (u: Pick<Unit, "serial" | "name">) => unitName(u.serial) || u.name;
  const seen = new Map<string, number>();
  for (const u of us) seen.set(short(u), (seen.get(short(u)) ?? 0) + 1);
  return new Map(us.map((u) => [u.id, (seen.get(short(u)) ?? 0) > 1 ? u.name : short(u)]));
}

export interface HomeFacts {
  units: Unit[];
  /** Units on a stage (returned / retired ones are off the strip). */
  tracked: number;
  failed: Unit[];
  stalled: WoRow[];
  /** Stalled builds' units, by unit id. */
  stuckUnits: Set<string>;
  seriousFaults: RawFault[];
  /** Open, nobody has acknowledged them, not serious. */
  newFaults: RawFault[];
  openNcrs: NcrRow[];
  heldLots: LotRow[];
  /** Cable runs with no cable part yet, per site id. */
  specRuns: Map<string, number>;
  /** Every unit counted is simulated (the header's Sim badge); some are → rows carry the flask. */
  allSim: boolean;
  someSim: boolean;
}

export function homeFacts(snap: Partial<Pick<GlanceSnapshot, "faults" | "connections">> & GlanceUnits, us: Unit[], m: HomeMirror, now: number): HomeFacts {
  const faults = (snap.faults ?? []).filter(isActiveFault).sort((a, b) => ms(b.occurred_at) - ms(a.occurred_at));
  const stalled = m.workOrders.filter((w) => isStalled(w, now));
  const ids = new Set(us.map((u) => u.id));
  const specRuns = new Map<string, number>();
  for (const c of snap.connections ?? []) if (!c.cable_part_id && c.status !== "removed") specRuns.set(c.site_id, (specRuns.get(c.site_id) ?? 0) + 1);
  const sim = us.filter((u) => u.simulated).length;
  return {
    units: us,
    tracked: us.filter((u) => u.stage).length,
    failed: failedUnits(snap, us, now),
    stalled,
    stuckUnits: new Set(stalled.map((w) => w.serial_id).filter((x): x is string => !!x && ids.has(x))),
    seriousFaults: faults.filter(isSeriousFault),
    newFaults: faults.filter((f) => f.status === "open" && !isSeriousFault(f)),
    openNcrs: m.ncrs.filter(isOpenNcr).sort((a, b) => Number(isSeriousNcr(b)) - Number(isSeriousNcr(a))),
    heldLots: m.lots.filter((l) => l.status === "quarantined"),
    specRuns,
    allSim: us.length > 0 && sim === us.length,
    someSim: sim > 0 && sim < us.length,
  };
}

// ---------- the strip ----------

const STAGE_HINT: Record<Stage, string> = {
  procure: "Planned, parts on order",
  build: "Being built or tested",
  ship: "On the road to site",
  deploy: "Installed, not commissioned yet",
  commission: "Commissioned or under way, not online yet",
  operate: "Online in a site EMS",
};

/** The P3 life with counts and ≤1 attention badge per stage (DESIGN §4 Home). Null facts → "—" counts. */
export function homeStrip(f: HomeFacts | null): StripStage[] {
  const c = f ? stageCounts(f.units) : null;
  const att: Partial<Record<Stage, { n: number; label: string; tone: Tone }>> = f
    ? {
        build: { n: f.stuckUnits.size, label: "stuck", tone: "warn" },
        deploy: { n: f.units.filter(noInstall).length, label: "no install", tone: "warn" },
        commission: { n: f.failed.length, label: "failed", tone: "bad" },
        operate: { n: f.seriousFaults.length, label: f.seriousFaults.length === 1 ? "fault" : "faults", tone: "bad" },
      }
    : {};
  return STAGES.map((s) => {
    const a = att[s.id];
    return { key: s.id, label: s.label, count: c ? c[s.id] : null, attention: a?.n || undefined, attentionLabel: a?.label, attentionTone: a?.tone, hint: STAGE_HINT[s.id] };
  });
}

/** `stage=<key>` from the tab; the old off-rail list (`unplaced`) now lives under Install. */
export function stageOf(param: string | null | undefined): Stage | null {
  if (param === "unplaced") return "deploy";
  return (STAGES.find((s) => s.id === param)?.id ?? null) as Stage | null;
}

/** Where a stage's units are shown in full, with its stage when the page knows it. Sites is desktop-only. */
export function stagePage(stage: Stage, hidden: (kind: string) => boolean = isHiddenKind): PageRef {
  if (stage === "procure") return { kind: "inventory.sheet" };
  if (stage === "build") return { kind: "mfg.sheet" };
  if (stage === "ship") return hidden("deploy.transit") ? { kind: "inventory.sheet" } : { kind: "deploy.transit", params: { stage: "in_transit" } };
  return hidden("deploy.sites") ? { kind: "deploy.timeline" } : { kind: "deploy.sites", params: { stage } };
}

// ---------- a stage's units, grouped by their lifetime ----------

export type BadgeSpec = { label: string; tone: Tone; tip?: string } | { entity: string; value: string; field?: string };

export interface UnitRowSpec {
  unit: Unit;
  /** Its name in its group: the run only beside a same-number unit. */
  title?: string;
  badge: BadgeSpec | null;
  /** "since Oct 16" (a failed commissioning: its site). */
  fact: string | null;
}

export interface UnitGroupSpec {
  key: string;
  label: string;
  rows: UnitRowSpec[];
  attention: boolean;
  mix: { label: string; count: number; tone: Tone }[];
  /** The rows' fact when they all share it ("since Oct 16"): said once, on the header. */
  fact?: string | null;
  /** The rows' badge when they all share it: said once, on the header. */
  badge?: BadgeSpec | null;
}

const sameBadge = (a: BadgeSpec | null, b: BadgeSpec | null) => JSON.stringify(a) === JSON.stringify(b);

/** Rows that all carry the same badge carry none; their group carries it once. */
export function foldBadge<R extends { badge: BadgeSpec | null }>(rows: R[]): { rows: R[]; badge: BadgeSpec | null } {
  const b = rows[0]?.badge ?? null;
  if (rows.length < 2 || !b || rows.some((r) => !sameBadge(r.badge, b))) return { rows, badge: null };
  return { rows: rows.map((r) => ({ ...r, badge: null })), badge: b };
}

/** Rows that all say the same fact say it once, on their group (the rows keep `alt` if they have one). */
export function foldFact<R extends { fact: string | null; alt?: string | null }>(rows: R[]): { rows: R[]; fact: string | null } {
  const f = rows[0]?.fact ?? null;
  if (rows.length < 2 || !f || rows.some((r) => r.fact !== f)) return { rows, fact: null };
  return { rows: rows.map((r) => ({ ...r, fact: r.alt ?? null })), fact: f };
}

const shortDay = (iso: string | null | undefined, now: number) => {
  const t = ms(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const opts: Intl.DateTimeFormatOptions = d.getFullYear() === new Date(now).getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" };
  return `since ${d.toLocaleDateString("en-US", opts)}`;
};

/** The run a unit came from, in words ("Manufacturing simulation"); real units say so. */
export function runOf(u: Pick<Unit, "simulated" | "scenario">): string {
  if (!u.simulated) return "Real units";
  return u.scenario ? scenarioName(u.scenario, { run: false }) || "Other simulations" : "Other simulations";
}

const BY_SITE = new Set<Stage>(["deploy", "commission", "operate"]);
const byNumber = (a: Unit, b: Unit) => a.serial.localeCompare(b.serial, undefined, { numeric: true });

/** One row's badge: what the strip doesn't already say (never the stage's own word). */
function unitBadge(u: Unit, stage: Stage, f: HomeFacts, failed: ReadonlySet<string>): BadgeSpec | null {
  if (f.stuckUnits.has(u.id)) return { label: "Stuck", tone: "warn", tip: "In build for over two days without moving" };
  // A failed commissioning puts the unit back to Install (omega/fleet): say why it's here.
  if (failed.has(u.id) && stage !== "commission") return { label: "Commissioning failed", tone: "bad" };
  if (stage === "procure" || stage === "build" || stage === "ship") return u.status && u.status !== "planned" && u.status !== "shipped" ? { entity: "serial", value: u.status } : null;
  if (stage === "commission") return u.commissioned ? { label: "Waiting on EMS", tone: "info", tip: "Commissioned; the site EMS doesn't read it yet" } : { label: "Under way", tone: "info", tip: "A commissioning is open" };
  return null;
}

/**
 * A stage's units: by site from Install on, else by the run that made them. Install adds the units marked
 * on site with no install record; Commission, the ones whose commissioning failed (both open themselves).
 */
export function stageGroups(stage: Stage, f: HomeFacts, now: number, sites: GlanceSnapshot["sites"] = []): UnitGroupSpec[] {
  const us = f.units.filter((u) => u.stage === stage).sort(byNumber);
  const failed = new Set(f.failed.map((u) => u.id));
  const serious = new Map<string, number>();
  for (const x of f.seriousFaults) if (x.site_id) serious.set(x.site_id, (serious.get(x.site_id) ?? 0) + 1);
  const known = new Map(sites.map((s) => [s.id, s]));
  const buckets = new Map<string, Unit[]>();
  for (const u of us) {
    const k = BY_SITE.has(stage) ? (u.site?.id ?? "") : runOf(u);
    buckets.set(k, [...(buckets.get(k) ?? []), u]);
  }
  const row = (u: Unit): UnitRowSpec => ({ unit: u, badge: unitBadge(u, stage, f, failed), fact: shortDay(u.since, now) });
  const groups: UnitGroupSpec[] = [...buckets.entries()]
    .sort(([ka, a], [kb, b]) => Number(!ka) - Number(!kb) || b.length - a.length)
    .map(([k, list]) => {
      const stuck = list.filter((u) => f.stuckUnits.has(u.id)).length;
      const bad = stage === "deploy" ? list.filter((u) => failed.has(u.id)).length : 0;
      const faults = stage === "operate" ? (serious.get(k) ?? 0) : 0;
      const label = BY_SITE.has(stage) ? (k ? siteName(known.get(k) ?? list[0].site) : "Site not recorded") : k;
      return {
        key: k || "none",
        label,
        rows: list.map(row),
        attention: stuck > 0 || faults > 0 || bad > 0,
        mix: [
          { label: "stuck", count: stuck, tone: "warn" as Tone },
          { label: "failed", count: bad, tone: "bad" as Tone },
          { label: faults === 1 ? "fault" : "faults", count: faults, tone: "bad" as Tone },
        ],
      };
    });
  if (stage === "deploy") {
    const off = f.units.filter(noInstall).sort(byNumber);
    if (off.length) groups.unshift({ key: "unplaced", label: "No install recorded", rows: off.map((u) => ({ unit: u, badge: { entity: "serial", value: u.status }, fact: shortDay(u.since, now) })), attention: true, mix: [] });
    // Being installed, no site recorded yet: listed (they are in Install) but not counted, and not a problem.
    const soon = f.units.filter(installing).sort(byNumber);
    if (soon.length) groups.push({ key: "installing", label: "Being installed, no site yet", rows: soon.map((u) => ({ unit: u, badge: null, fact: shortDay(u.since, now) })), attention: false, mix: [] });
  }
  if (stage === "commission" && failed.size) groups.unshift({ key: "failed", label: "Commissioning failed", rows: f.failed.map((u) => ({ unit: u, badge: null, fact: u.site ? siteName(u.site) : null })), attention: true, mix: [] });
  return groups.map((g) => {
    const a = foldFact(g.rows);
    const { rows, badge } = foldBadge(a.rows);
    // The group names the site or the run: a row says its run only beside a same-number unit.
    const names = namesIn(rows.map((r) => r.unit));
    return { ...g, rows: rows.map((r) => ({ ...r, title: names.get(r.unit.id) })), fact: a.fact, badge };
  });
}

// ---------- needs attention ----------

export type SpaceId = "procurement" | "manufacturing" | "deployment" | "operations";

export interface AttnRow {
  key: string;
  title: string;
  badge: BadgeSpec | null;
  fact: string | null;
  /** The fact to show instead when `fact` moved up to the group (every row had it). */
  alt?: string | null;
  hint?: string;
  sim?: boolean;
  to: PageRef;
  /** The unit it names, so a same-number unit in the same place gets its run (not shown). */
  unit?: Pick<Unit, "id" | "serial" | "name">;
}

export interface AttnGroup {
  key: string;
  label: string;
  /** 1-2 words for a count of it on the Spaces list ("3 stuck"). */
  short: string;
  /** What every row shares (one site, one state), said once on the header; else null. */
  fact: string | null;
  badge: BadgeSpec | null;
  /** The space whose work it is (the group's fact, and its count on the Spaces list). */
  space: SpaceId;
  tone: Tone;
  rows: AttnRow[];
  /** The page that works through all of them ("Open Commission"), when there is one. */
  page?: PageRef;
  /** Opens by default (only the first two non-empty groups: DESIGN §3a). */
  attention: boolean;
}

const unitTo = (u: Unit): PageRef => ({ kind: "deploy.unit", params: { serial: u.serial } });
const entityTo = (type: string, id: string): PageRef => ({ kind: "os.entity", params: { type, id } });

/** What needs someone, worst first, one group per kind of problem; rows are the things themselves. */
export function homeAttention(f: HomeFacts, m: HomeMirror, sites: GlanceSnapshot["sites"], now: number): AttnGroup[] {
  const known = new Map(sites.map((s) => [s.id, s]));
  const site = (id: string | null | undefined) => (id ? siteName(known.get(id)) || null : null);
  const byId = new Map(f.units.map((u) => [u.id, u]));
  const sim = (u: Unit | undefined) => (f.someSim ? !!u?.simulated : undefined);
  const failed = new Set(f.failed.map((u) => u.id));
  const unitRow = (u: Unit, badge: BadgeSpec | null = null): AttnRow => ({ key: u.id, title: u.name, badge, fact: u.site ? siteName(u.site) : null, hint: u.serial, sim: sim(u), to: unitTo(u), unit: u });
  const faultRow = (x: RawFault): AttnRow => ({
    key: x.id,
    title: withoutSimTail(x.title) || x.code || "Fault",
    badge: { entity: "fault", field: "severity", value: x.severity },
    fact: site(x.site_id) ?? ago(ms(x.occurred_at), now),
    alt: ago(ms(x.occurred_at), now),
    hint: x.code ?? undefined,
    to: entityTo("fault", x.id),
  });
  const seriousNcrs = f.openNcrs.filter(isSeriousNcr);
  const otherNcrs = f.openNcrs.filter((n) => !isSeriousNcr(n));
  const ncrRow = (n: NcrRow): AttnRow => {
    const u = n.serial_id ? byId.get(n.serial_id) : undefined;
    return { key: n.id, title: withoutSimTail(n.title) || n.ncr_number, badge: { entity: "ncr", field: "severity", value: n.severity }, fact: u?.name ?? site(n.site_id), hint: n.ncr_number, to: entityTo("ncr", n.id) };
  };
  const installed = f.units.filter((u) => u.installed && u.stage === "deploy" && !failed.has(u.id));
  const dark = f.units.filter((u) => u.installed && u.stage === "commission");
  const groups: Omit<AttnGroup, "attention" | "fact" | "badge">[] = [
    { key: "serious-faults", label: "Serious faults", short: "serious", space: "operations", tone: "bad", page: { kind: "ops.board" }, rows: f.seriousFaults.map(faultRow) },
    { key: "failed", label: "Commissioning failed", short: "failed", space: "deployment", tone: "bad", page: { kind: "deploy.commission" }, rows: f.failed.map((u) => unitRow(u)) },
    { key: "serious-ncrs", label: "Serious quality issues", short: "serious", space: "manufacturing", tone: "bad", rows: seriousNcrs.map(ncrRow) },
    { key: "new-faults", label: "New faults", short: "new faults", space: "operations", tone: "warn", page: { kind: "ops.board" }, rows: f.newFaults.map(faultRow) },
    { key: "to-commission", label: "Installed, not commissioned", short: "to commission", space: "deployment", tone: "warn", page: { kind: "deploy.commission" }, rows: installed.sort(byNumber).map((u) => unitRow(u)) },
    { key: "not-online", label: "Commissioned, not online", short: "not online", space: "deployment", tone: "warn", page: { kind: "deploy.commission" }, rows: dark.sort(byNumber).map((u) => unitRow(u)) },
    {
      key: "unplaced",
      label: "No install recorded",
      short: "no install",
      space: "deployment",
      tone: "warn",
      rows: f.units.filter(noInstall).sort(byNumber).map((u) => ({ ...unitRow(u, { entity: "serial", value: u.status }), fact: null })),
    },
    {
      key: "stuck",
      label: "Stuck builds",
      short: "stuck",
      space: "manufacturing",
      tone: "warn",
      page: { kind: "mfg.sheet", params: { stage: "in_progress" } },
      rows: f.stalled.map((w) => {
        const u = w.serial_id ? byId.get(w.serial_id) : undefined;
        return { key: w.id, title: u?.name ?? (unitName(w.wo_number) || w.wo_number), badge: null, fact: `quiet ${duration(now - ms(w.updated_at))}`, hint: w.wo_number, sim: sim(u), to: entityTo("work_order", w.id), unit: u };
      }),
    },
    {
      key: "held-lots",
      label: "Lots on hold",
      short: "on hold",
      space: "procurement",
      tone: "warn",
      page: { kind: "procurement.inbound", params: { stage: "received" } },
      rows: f.heldLots.map((l) => ({ key: l.id, title: humanTitle("lot", l, { partName: m.partName?.(l.part_id) }) || l.lot_code, badge: null, fact: m.partName?.(l.part_id) || null, hint: l.lot_code, to: entityTo("lot", l.id) })),
    },
    { key: "ncrs", label: "Quality issues", short: "quality", space: "manufacturing", tone: "warn", rows: otherNcrs.map(ncrRow) },
    {
      key: "specs",
      label: "Cable runs without a spec",
      short: "no spec",
      space: "deployment",
      tone: "neutral",
      page: { kind: "deploy.connections" },
      rows: [...f.specRuns].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ key: id, title: site(id) ?? "Site not recorded", badge: null, fact: `${n.toLocaleString("en-US")} ${n === 1 ? "run" : "runs"}`, to: { kind: "deploy.connections" } })),
    },
  ];
  let open = 0;
  return groups
    .filter((g) => g.rows.length)
    .map((g) => {
      const a = foldFact(g.rows);
      const { rows, badge } = foldBadge(a.rows);
      return { ...g, rows: unitTitles(rows), fact: a.fact, badge, attention: open++ < 2 };
    });
}

/** Unit rows by their place (the fact left on each row): plain names, the run only beside a same-number unit. */
function unitTitles(rows: AttnRow[]): AttnRow[] {
  const by = new Map<string, AttnRow[]>();
  for (const r of rows) if (r.unit) by.set(r.fact ?? "", [...(by.get(r.fact ?? "") ?? []), r]);
  const names = new Map<string, string>();
  for (const list of by.values()) for (const [id, n] of namesIn(list.map((r) => r.unit!))) names.set(id, n);
  return rows.map((r) => (r.unit && names.has(r.unit.id) ? { ...r, title: names.get(r.unit.id)! } : r));
}

// ---------- the numbers ----------

export interface HomeKpi {
  key: string;
  label: string;
  value: number | null;
  tone: Tone;
  hint: string;
  to?: PageRef;
}

/**
 * Four numbers the strip doesn't say: builds finished this week, sites running, open faults and open
 * quality reports. (DESIGN's "Units online" is the Operate count, so Home shows the sites they're at.)
 */
export function homeKpis(f: HomeFacts | null, snap: Pick<GlanceSnapshot, "faults" | "installs" | "commissionings" | "emsLinks"> | null, m: HomeMirror, now: number): HomeKpi[] {
  const built = m.loaded ? m.workOrders.filter((w) => w.status === "complete" && now - ms(w.completed_at) <= 7 * DAY).length : null;
  // The sites the Operate units are at (serials marked operating count, as on the Dashboards).
  const sitesOnline = f ? new Set(f.units.filter((u) => u.stage === "operate" && u.site).map((u) => u.site!.id)).size : snap ? fleetCounts({ installs: snap.installs, commissionings: snap.commissionings, emsLinks: snap.emsLinks }, now).onlineSites : null;
  const faults = snap ? snap.faults.filter(isActiveFault) : null;
  const unacked = faults?.some((x) => x.status === "open") ?? false;
  const ncrs = m.loaded && f ? f.openNcrs : null;
  return [
    { key: "built", label: "Built this week", value: built, tone: "neutral", hint: "Builds completed in the last 7 days", to: { kind: "mfg.sheet", params: { stage: "complete" } } },
    { key: "sites", label: "Sites online", value: sitesOnline, tone: "neutral", hint: "Sites with at least one unit online in their EMS", to: isHiddenKind("deploy.sites") ? undefined : { kind: "deploy.sites", params: { stage: "operate" } } },
    { key: "faults", label: "Open faults", value: faults?.length ?? null, tone: faults?.length && unacked ? "warn" : "neutral", hint: "Faults nobody has closed; amber when some aren't acknowledged yet", to: { kind: "ops.board", params: { stage: "open" } } },
    { key: "ncrs", label: "Quality issues", value: ncrs?.length ?? null, tone: ncrs?.some(isSeriousNcr) ? "bad" : ncrs?.length ? "warn" : "neutral", hint: "Open quality reports (NCRs); red when any is major or critical" },
  ];
}

// ---------- the spaces ----------

export interface SpaceBadge {
  count: number;
  label: string;
  tone: Tone;
}

const TONE_RANK: Record<Tone, number> = { bad: 0, warn: 1, info: 2, sim: 3, good: 4, neutral: 5 };

/** One badge per lifecycle space: what needs someone there (worst tone), else its main count. */
export function spaceBadges(groups: readonly AttnGroup[], f: HomeFacts | null, m: HomeMirror): Partial<Record<SpaceId, SpaceBadge>> {
  const out: Partial<Record<SpaceId, SpaceBadge>> = {};
  for (const g of groups) {
    if (g.tone === "neutral") continue;
    const b = out[g.space];
    const tone = b && TONE_RANK[b.tone] <= TONE_RANK[g.tone] ? b.tone : g.tone;
    // One kind of problem names itself ("3 stuck"); several add up to "to check".
    out[g.space] = { count: (b?.count ?? 0) + g.rows.length, label: b ? "to check" : g.short, tone };
  }
  if (f) {
    const online = f.units.filter((u) => u.stage === "operate").length;
    const installed = f.units.filter((u) => u.installed).length;
    if (!out.operations && online) out.operations = { count: online, label: "online", tone: "neutral" };
    if (!out.deployment && installed) out.deployment = { count: installed, label: "installed", tone: "neutral" };
  }
  if (m.loaded) {
    const building = m.workOrders.filter((w) => w.status === "in_progress").length;
    const received = m.lots.filter((l) => l.status === "received").length;
    if (!out.manufacturing && building) out.manufacturing = { count: building, label: "in build", tone: "neutral" };
    if (!out.procurement && received) out.procurement = { count: received, label: "received", tone: "neutral" };
  }
  return out;
}

/**
 * ≤ 4 words per space for the Spaces list (the kit's DeeperLink blurb rule). DESIGN says spaces.json
 * `purpose`, but those are sentences that ellipsize in the side column; they stay on the space's Dashboard.
 */
export const SPACE_BLURB: Record<string, string> = {
  procurement: "Parts coming in",
  manufacturing: "Building P3 units",
  deployment: "Getting units on site",
  operations: "Keeping sites running",
  rnd: "Design and prototypes",
  dodo: "Robots and simulations",
};

// ---------- data sources ----------

export type Freshness = "live" | "idle" | "quiet";

export interface SourceRow {
  key: string;
  name: string;
  writes: string;
  page: string;
  fresh: Freshness;
  /** "28 changes" in the last hour, "22 h ago" when quiet, null when it never wrote in the window. */
  fact: string | null;
}

const FRESH_RANK: Record<Freshness, number> = { live: 0, idle: 1, quiet: 2 };

/** One row per workstream, freshest first; the mix for the section header. */
export function sourceRows(feeds: FeedStats, now: number): { rows: SourceRow[]; mix: Record<Freshness, number> } {
  const plus = feeds.truncated ? "+" : "";
  const rows = feeds.rows
    .map((r) => ({
      key: r.id,
      name: r.name,
      writes: r.writes,
      page: r.page,
      fresh: (r.health === "active" ? "live" : r.health) as Freshness,
      fact: r.health === "quiet" ? (r.lastAt === null ? null : ago(r.lastAt, now)) : `${r.lastHour.toLocaleString("en-US")}${r.lastHour ? plus : ""} ${r.lastHour === 1 ? "change" : "changes"}`,
    }))
    .sort((a, b) => FRESH_RANK[a.fresh] - FRESH_RANK[b.fresh]);
  const mix = { live: 0, idle: 0, quiet: 0 };
  for (const r of rows) mix[r.fresh] += 1;
  return { rows, mix };
}
