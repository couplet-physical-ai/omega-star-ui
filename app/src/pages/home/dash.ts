// The space dashboard's numbers, built from the Omegastar mirror (pure, so it is tested alone and
// runs in a few ms on 100k rows). SpaceDashboard.tsx draws it; every figure carries where it opens.
// Words are people's words (ui/human): tiles say what they count ("Builds in progress"), rows lead
// with what a thing is ("PCU power-stage kit for P3 #0094") with its code in a chip, and every
// count of units comes from ./fleet.ts, the same definition At a glance uses.

import type {
  Commissioning, EmsLink, Fault, FaultSeverity, InstalledAsset, Lot, Machine, Ncr, Part, Site, StockLevel, WorkOrder,
} from "../../omega/data/types";
import type { PageRef } from "../../omega/types";
import { isHiddenKind } from "../../omega/platform";
import { explainCode, humanTitle, isSimulated, scenarioOf, statusWord } from "../../ui/human";
import { fleetCounts, fleetFacts, healthySites, isActiveFault, isSeriousFault, ONLINE_WORDS, unitsBySite, type FleetCounts, type FleetRows, type SiteUnits } from "../../omega/fleet";
import { boardLabel, boardSpace, chipCode, distinctTitles, siteName, withoutSimTail } from "./words";

export { healthySites };
export { activityRows, foldedText, lookups, type ActivityRow, type AuditEvent, type Lookups } from "./activity";

export type DashKind = "procurement" | "manufacturing" | "deployment" | "operations" | "rnd" | "sims" | "generic";
export type Tone = "ok" | "warn" | "bad" | "";
export type Target = PageRef;

export interface Trend {
  /** Counts per day, oldest first; the last is today. */
  days: number[];
  /** What a bar counts, for the text summary ("completed"). */
  what: string;
}
export interface Tile {
  id: string;
  label: string;
  /** null: nothing to count here (drawn as "—", never a bold 0 that reads like an outage). */
  value: number | null;
  /** Qualifies this tile's own number, in a few words. */
  sub: string;
  tone: Tone;
  trend: Trend | null;
  to: Target | null;
  /** A section on the same page to scroll to instead of a page to open. */
  anchor?: string;
  /** What the number means, on hover. */
  hint?: string;
}
export interface Bar {
  key: string;
  label: string;
  value: number;
  tone: Tone;
  to: Target;
}
export interface Breakdown {
  title: string;
  bars: Bar[];
  /** Closed states, said once in words instead of a bar that dwarfs the rest ("591 used in builds so far"). */
  note: string | null;
}
/** A row's badge: a kit Status pill (entity + value) or plain words with a tone. */
export interface Badge {
  label: string;
  tone: Tone;
  /** Why the badge says what it says, on hover. */
  hint?: string;
  entity?: string;
  value?: string;
  field?: string;
}
export interface ListRow {
  id: string;
  title: string;
  /** The record's code, shown in a Code chip beside the title. */
  code: string | null;
  sim: boolean;
  scenario: string | null;
  meta: string;
  badge: Badge | null;
  to: Target;
  /** The code naming the row's unit (a lot or work-order code), to tell same-number units apart; not shown. */
  unitCode?: string | null;
}
export interface DashList {
  title: string;
  empty: string;
  rows: ListRow[];
  /** Rows beyond those shown. */
  more: number;
  to: Target;
}
/** How much of what the dashboard counts comes from simulations. */
export interface SimShare {
  sim: number;
  total: number;
  /** What is counted, plural ("units", "lots"). */
  noun: string;
  /** Said instead of the count when the space's own things are real but its data isn't (Simulations). */
  note?: string;
}
export interface Dash {
  kind: DashKind;
  tiles: Tile[];
  /** What needs someone, first; empty → the calm line. */
  needs: ListRow[];
  needsMore: number;
  needsTo: Target;
  /** Said when nothing needs anyone. */
  calm: string;
  /** The space's own work. */
  list: DashList | null;
  breakdown: Breakdown | null;
  sim: SimShare | null;
}

/** The mirrored tables a dashboard reads. */
export interface Tables {
  work_orders: readonly WorkOrder[];
  ncrs: readonly Ncr[];
  lots: readonly Lot[];
  stock_levels: readonly StockLevel[];
  parts: readonly Part[];
  sites: readonly Site[];
  commissionings: readonly Commissioning[];
  faults: readonly Fault[];
  installed_assets: readonly InstalledAsset[];
  ems_links?: readonly EmsLink[];
  machines?: readonly Machine[];
}

/** What a dashboard reads besides the mirror. */
export interface Extra {
  /** Serial ids the server marks operating (GET /serials?status=operating): they count as online. */
  operating?: ReadonlySet<string>;
  /** Changes written by simulations in the last hour (null while counting). */
  simChanges?: number | null;
  /** The space whose machines a Simulations dashboard counts. */
  spaceId?: string;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
const LIST_MAX = 6;
const NEEDS_MAX = 5;
const TREND_DAYS = 14;

// ---------- which dashboard ----------

const BY_ID: Record<string, DashKind> = {
  procurement: "procurement", manufacturing: "manufacturing", deployment: "deployment", operations: "operations", rnd: "rnd", dodo: "sims",
};
const BY_NAME: [RegExp, DashKind][] = [
  [/procure|purchas|supply|receiv|inventor|stock/i, "procurement"],
  [/manufact|build|production|factory|assembly/i, "manufacturing"],
  [/deploy|commission|install|construct/i, "deployment"],
  [/operat|o&m|maint|fleet|service/i, "operations"],
  [/simulat|robot/i, "sims"],
  [/\br&d\b|research/i, "rnd"],
];

/** The space's dashboard, by its id, else by words in its name, else the generic one. */
export function dashKind(space: { id: string; name: string }): DashKind {
  return BY_ID[space.id] ?? BY_NAME.find(([re]) => re.test(space.name))?.[1] ?? "generic";
}

// ---------- small helpers ----------

export const entity = (type: string, id: string): Target => ({ kind: "os.entity", params: { type, id } });
const page = (kind: string, params?: Record<string, string>): Target => (params ? { kind, params } : { kind });
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** The deployment pages: Sites on the desktop, the timeline where Sites isn't offered (the web build). */
const sitesPage = () => page(isHiddenKind("deploy.sites") ? "deploy.timeline" : "deploy.sites");

/** Counts per local day for the last `days` days (today last); null when none fall inside. */
export function daily(times: Iterable<string | null | undefined>, now: number, days = TREND_DAYS): number[] | null {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const start = today.getTime() - (days - 1) * DAY;
  const out = new Array<number>(days).fill(0);
  let any = false;
  for (const iso of times) {
    const t = ms(iso);
    if (!(t >= start && t <= now + DAY)) continue;
    const i = Math.min(days - 1, Math.floor((t - start) / DAY));
    out[i]++;
    any = true;
  }
  return any ? out : null;
}

const trend = (times: Iterable<string | null | undefined>, now: number, what: string): Trend | null => {
  const days = daily(times, now);
  return days ? { days, what } : null;
};

/** The sparkline's bars: older days recede, an empty day is a 1px tick, today is marked. */
export function sparkBars(days: number[], w: number, h: number, gap: number) {
  const n = days.length;
  const bw = (w - gap * (n - 1)) / n;
  const max = Math.max(1, ...days);
  return days.map((v, i) => {
    const bh = v ? Math.max(2, (v / max) * (h - 2)) : 1;
    return { v, x: i * (bw + gap), y: h - bh, w: bw, h: bh, cls: i === n - 1 ? "today" : v ? "day" : "zero" };
  });
}

/** The words a sparkline stands for (its accessible name). */
export function trendSummary(t: Trend): string {
  const n = t.days.length;
  const total = t.days.reduce((a, b) => a + b, 0);
  return `${total} ${t.what} in the last ${n} days, ${t.days[n - 1]} today`;
}

/** "just now", "5 min ago", "3 h ago", "2 d ago", or a date past a month. */
export function ago(iso: string | null | undefined, now: number): string {
  const t = ms(iso);
  if (Number.isNaN(t)) return "";
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`;
  if (m < 30 * 24 * 60) return `${Math.round(m / 1440)} d ago`;
  return new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });
}

const within = (iso: string | null | undefined, now: number, days: number) => now - ms(iso) <= days * DAY;
const countBy = <T>(rows: readonly T[], key: (r: T) => string) => {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
  return m;
};
const lookup = <T extends { id: string }>(rows: readonly T[]) => new Map(rows.map((r) => [r.id, r]));

// ---------- simulated or real ----------

/** isSimulated is a few regexes per row: remembered per row object, so 20k rows cost it once. */
const SIM = new WeakMap<object, boolean>();
export function isSim(row: object): boolean {
  let v = SIM.get(row);
  if (v === undefined) SIM.set(row, (v = isSimulated(row)));
  return v;
}

/** Sites made up by a simulation. */
const simSiteIds = (sites: readonly Site[]) => new Set(sites.filter(isSim).map((s) => s.id));

/** Only what is real: rows a simulation made (or that sit at a simulated site) are left out. */
export function realOnly(t: Tables): Tables {
  const simSites = simSiteIds(t.sites);
  const atRealSite = (siteId: string | null | undefined) => !siteId || !simSites.has(siteId);
  const parts = t.parts.filter((p) => !isSim(p));
  const partIds = new Set(parts.map((p) => p.id));
  return {
    ...t,
    sites: t.sites.filter((s) => !simSites.has(s.id)),
    parts,
    stock_levels: t.stock_levels.filter((l) => partIds.has(l.part_id)),
    lots: t.lots.filter((l) => !isSim(l) && partIds.has(l.part_id)),
    work_orders: t.work_orders.filter((w) => !isSim(w)),
    ncrs: t.ncrs.filter((n) => !isSim(n) && atRealSite(n.site_id)),
    faults: t.faults.filter((f) => !isSim(f) && atRealSite(f.site_id)),
    commissionings: t.commissionings.filter((c) => atRealSite(c.site_id)),
    installed_assets: t.installed_assets.filter((a) => atRealSite(a.site_id)),
  };
}

const share = <T extends object>(rows: readonly T[], noun: string, sim: (r: T) => boolean = isSim): SimShare | null =>
  rows.length ? { sim: rows.filter(sim).length, total: rows.length, noun } : null;

/** "94 of 112 units come from simulation runs; 18 are real." / "All 112 units come from simulation runs." */
export function simSentence(s: SimShare): string {
  if (s.note) return s.note;
  const real = s.total - s.sim;
  if (s.sim === s.total) return `All ${plural(s.total, s.noun.replace(/s$/, ""), s.noun)} here come from simulation runs.`;
  return `${s.sim.toLocaleString("en-US")} of ${plural(s.total, s.noun.replace(/s$/, ""), s.noun)} come from simulation runs; ${real.toLocaleString("en-US")} ${real === 1 ? "is" : "are"} real.`;
}

// ---------- the open sets ----------

const isWip = (w: WorkOrder) => w.status === "open" || w.status === "in_progress";
const isOpenNcr = (n: Ncr) => n.status !== "closed";
const SEVERITY_ORDER: FaultSeverity[] = ["critical", "major", "minor", "info"];
const sevRank = (s: string) => {
  const i = SEVERITY_ORDER.indexOf(s as FaultSeverity);
  return i < 0 ? SEVERITY_ORDER.length : i;
};
/** A build that started over two days ago and hasn't moved since. */
const STALLED_MS = 2 * DAY;
const isStalled = (w: WorkOrder, now: number) => w.status === "in_progress" && now - ms(w.started_at) > STALLED_MS && now - ms(w.updated_at) > STALLED_MS;

/** Only the first few of a long list are ever drawn: rows past this are counted, not built. */
const ROWS_BUILT = LIST_MAX + NEEDS_MAX;
const first = <T>(rows: readonly T[]) => rows.slice(0, ROWS_BUILT);

function list(title: string, empty: string, rows: ListRow[], to: Target, total = rows.length): DashList {
  const shown = distinctTitles(rows.slice(0, LIST_MAX), (r) => r.unitCode);
  return { title, empty, rows: shown, more: Math.max(0, total - shown.length), to };
}

function tile(id: string, label: string, value: number | null, sub: string, to: Target | null, extra: Partial<Tile> = {}): Tile {
  return { id, label, value, sub, to, tone: "", trend: null, ...extra };
}

/** The dashboard with what needs someone first; the main list leaves out what is already there. */
function dash(kind: DashKind, d: Omit<Dash, "kind" | "needs" | "needsMore" | "calm"> & { needs: ListRow[]; needsTotal?: number; calm?: string }): Dash {
  const { needsTotal = d.needs.length, ...rest } = d;
  const needs = distinctTitles(d.needs.slice(0, NEEDS_MAX), (r) => r.unitCode);
  const needIds = new Set(needs.map((r) => r.id));
  let main = d.list;
  if (main && needIds.size) {
    const rows = main.rows.filter((r) => !needIds.has(r.id));
    main = { ...main, rows, more: main.more };
    if (!rows.length && !main.more) main = null;
  }
  return {
    ...rest,
    kind,
    list: main,
    needs,
    needsMore: Math.max(0, needsTotal - needs.length),
    calm: d.calm ?? "Nothing needs anyone right now.",
  };
}

// ---------- rows ----------

const sevBadge = (entityType: string, severity: string): Badge => {
  const w = statusWord(entityType, severity, "severity");
  return { label: w.label, tone: toneOf(w.tone), entity: entityType, value: severity, field: "severity" };
};
const statusBadge = (entityType: string, status: string): Badge => {
  const w = statusWord(entityType, status);
  return { label: w.label, tone: toneOf(w.tone), entity: entityType, value: status };
};
/** A typed row as the kit's loose record. */
const row = (r: object) => r as unknown as Record<string, unknown>;
const toneOf = (t: string): Tone => (t === "ok" || t === "warn" || t === "bad" ? t : "");

const ncrRow = (n: Ncr, sites: Map<string, Site>, now: number): ListRow => ({
  id: n.id,
  title: withoutSimTail(n.title) || n.ncr_number,
  code: n.ncr_number,
  sim: isSim(n),
  scenario: scenarioOf(n),
  meta: [n.site_id && siteName(sites.get(n.site_id)), statusWord("ncr", n.status).label, `opened ${ago(n.created_at, now)}`].filter(Boolean).join(" · "),
  badge: sevBadge("ncr", n.severity),
  to: entity("ncr", n.id),
});

const woRow = (w: WorkOrder, now: number, stalled = false): ListRow => {
  const run = explainCode(w.wo_number)?.run;
  // A build that went quiet says when it last moved, so "in progress" isn't read as "moving now" (R1 #9).
  const quiet = !stalled && w.status === "in_progress" && now - ms(w.updated_at) > HOUR ? `, last change ${ago(w.updated_at, now)}` : "";
  const when = w.status === "in_progress" ? `started ${ago(w.started_at, now)}${stalled ? ", no progress for 2 days" : quiet}` : "not started yet";
  return {
    id: w.id,
    title: humanTitle("work_order", row(w)) || w.wo_number,
    code: w.wo_number,
    unitCode: w.wo_number,
    sim: isSim(w),
    scenario: scenarioOf(w),
    meta: [when, run && `run ${run}`].filter(Boolean).join(" · "),
    badge: stalled ? { label: "Stalled", tone: "warn" } : statusBadge("work_order", w.status),
    to: entity("work_order", w.id),
  };
};

const faultRow = (f: Fault, sites: Map<string, Site>, simSites: Set<string>, now: number): ListRow => ({
  id: f.id,
  title: withoutSimTail(f.title) || f.code || "Fault",
  code: f.code,
  sim: isSim(f) || (!!f.site_id && simSites.has(f.site_id)),
  scenario: scenarioOf(f),
  meta: [f.site_id && siteName(sites.get(f.site_id)), `reported ${ago(f.occurred_at, now)}`, f.status === "open" ? "not acknowledged" : statusWord("fault", f.status).label.toLowerCase()]
    .filter(Boolean)
    .join(" · "),
  badge: sevBadge("fault", f.severity),
  to: entity("fault", f.id),
});

/** "simulated inbound truck" → "inbound truck": the Sim chip says simulated once. */
const plainSupplier = (s: string | null) => (s ?? "").replace(/^simulated\s+/i, "").trim();

const lotRow = (l: Lot, parts: Map<string, Part>, now: number): ListRow => {
  const qty = Number(l.qty_received) || 0;
  const what = l.status === "expected" ? "expected" : l.received_at ? `${qty.toLocaleString("en-US")} received ${ago(l.received_at, now)}` : `${qty.toLocaleString("en-US")} received`;
  const supplier = plainSupplier(l.supplier);
  return {
    id: l.id,
    title: humanTitle("lot", row(l), { partName: parts.get(l.part_id)?.name }) || l.lot_code,
    code: chipCode(l.lot_code),
    unitCode: l.lot_code,
    sim: isSim(l),
    scenario: scenarioOf(l),
    meta: [what, supplier && `from ${supplier}`, l.netsuite_po_ref].filter(Boolean).join(" · "),
    badge: statusBadge("lot", l.status),
    to: entity("lot", l.id),
  };
};

/** A "Needs you" line that stands for many records ("5 units installed, not commissioned yet"); the card already says it needs you. */
const summaryRow = (id: string, title: string, meta: string, to: Target): ListRow => ({
  id, title, code: null, sim: false, scenario: null, meta, badge: null, to,
});

// ---------- stock ----------

export interface LowStock {
  part: Part;
  onHand: number;
  reorderAt: number;
}

const reorderPoint = (p: Part): number | null => {
  const v = Number(p.attrs?.reorder_point);
  return p.attrs?.reorder_point != null && Number.isFinite(v) ? v : null;
};

/** Parts with a reorder point whose on-hand (all locations) is at or under it, tightest first. */
export function lowStock(parts: readonly Part[], levels: readonly StockLevel[]): LowStock[] {
  const onHand = new Map<string, number>();
  for (const l of levels) onHand.set(l.part_id, (onHand.get(l.part_id) ?? 0) + Number(l.qty || 0));
  const out: LowStock[] = [];
  for (const part of parts) {
    const reorderAt = reorderPoint(part);
    const have = onHand.get(part.id) ?? 0;
    if (reorderAt !== null && have <= reorderAt) out.push({ part, onHand: have, reorderAt });
  }
  return out.sort((a, b) => a.onHand - a.reorderAt - (b.onHand - b.reorderAt));
}

const lowRow = (s: LowStock): ListRow => ({
  id: s.part.id,
  title: s.part.name || s.part.part_number,
  code: s.part.part_number,
  sim: isSim(s.part),
  scenario: scenarioOf(s.part),
  meta: `${s.onHand.toLocaleString("en-US")} on hand · reorder at ${s.reorderAt.toLocaleString("en-US")}`,
  badge: { label: s.onHand <= 0 ? "Out of stock" : "Running low", tone: s.onHand <= 0 ? "bad" : "warn" },
  to: entity("part", s.part.id),
});

// ---------- breakdowns ----------

function statusBars<T extends { status: string }>(entityType: string, title: string, rows: readonly T[], open: string[], to: Target): Breakdown | null {
  const shown = rows.filter((r) => open.includes(r.status));
  if (!shown.length) return null;
  const by = countBy(shown, (r) => r.status);
  const bars = open.map((k) => {
    const w = statusWord(entityType, k);
    return { key: k, label: w.label, value: by.get(k) ?? 0, tone: toneOf(w.tone), to };
  });
  return { title, bars, note: null };
}

/** "591 used in builds and 2 scrapped so far": closed states as words, not bars. */
function closedNote<T extends { status: string }>(entityType: string, rows: readonly T[], closed: string[]): string | null {
  const by = countBy(rows.filter((r) => closed.includes(r.status)), (r) => r.status);
  const parts = closed.filter((k) => by.get(k)).map((k) => `${by.get(k)!.toLocaleString("en-US")} ${statusWord(entityType, k).label.toLowerCase()}`);
  return parts.length ? `So far: ${parts.join(", ")}.` : null;
}

// ---------- the dashboards ----------

function manufacturing(t: Tables, now: number): Dash {
  const wip = t.work_orders.filter(isWip);
  const started = wip.filter((w) => w.status === "in_progress").length;
  const ncrs = t.ncrs.filter(isOpenNcr);
  const serious = ncrs.filter((n) => n.severity === "critical" || n.severity === "major").length;
  const done = t.work_orders.filter((w) => w.status === "complete" && within(w.completed_at, now, 7));
  const held = t.lots.filter((l) => l.status === "quarantined");
  const sites = lookup(t.sites);
  const parts = lookup(t.parts);
  const stalled = wip.filter((w) => isStalled(w, now));
  const needs = [
    ...first([...ncrs].sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || ms(b.created_at) - ms(a.created_at))).map((n) => ncrRow(n, sites, now)),
    ...first(held).map((l) => lotRow(l, parts, now)),
    ...first(stalled).map((w) => woRow(w, now, true)),
  ];
  const building = [...wip].sort((a, b) => (a.status === b.status ? ms(b.started_at ?? b.created_at) - ms(a.started_at ?? a.created_at) : a.status === "in_progress" ? -1 : 1));
  return dash("manufacturing", {
    tiles: [
      // In progress means started, as the Manufacturing sheet counts it; open builds not started yet are the sub-line (R1 #9, R5 F38).
      tile("wip", "Builds in progress", started, wip.length - started ? `+${wip.length - started} waiting to start` : started ? "all started" : "none right now", page("mfg.sheet")),
      tile("built", "Units built", done.length, "last 7 days", page("mfg.sheet"), { trend: trend(t.work_orders.map((w) => w.completed_at), now, "builds finished") }),
      tile("ncrs", "Quality issues open", ncrs.length, ncrs.length ? (serious ? `${serious} serious` : "none serious") : "none", page("ops.board"), {
        tone: serious ? "bad" : ncrs.length ? "warn" : "",
        hint: "Open NCRs: parts or builds that didn't meet spec and wait for a decision.",
      }),
      tile("held", "Lots on hold", held.length, held.length ? "held from the line" : "none on hold", page("procurement.inbound"), { tone: held.length ? "warn" : "" }),
    ],
    needs,
    needsTotal: ncrs.length + held.length + stalled.length,
    needsTo: page("ops.board"),
    list: list(`Open builds (${wip.length})`, "No open builds.", first(building).map((w) => woRow(w, now)), page("mfg.sheet"), wip.length),
    breakdown: (() => {
      const b = statusBars("work_order", "Open work orders", t.work_orders, ["open", "in_progress"], page("mfg.sheet"));
      return b && { ...b, note: closedNote("work_order", t.work_orders, ["complete", "cancelled"]) };
    })(),
    sim: share(t.work_orders, "work orders"),
  });
}

function procurement(t: Tables, now: number): Dash {
  const by = countBy(t.lots, (l) => l.status);
  const parts = lookup(t.parts);
  const low = lowStock(t.parts, t.stock_levels);
  const out = low.filter((s) => s.onHand <= 0).length;
  const held = t.lots.filter((l) => l.status === "quarantined");
  const inbound = t.lots
    .filter((l) => l.status === "received" || l.status === "expected")
    .sort((a, b) => (a.status === b.status ? ms(b.updated_at) - ms(a.updated_at) : a.status === "received" ? -1 : 1));
  const open = ["expected", "received", "quarantined", "released"];
  const bars = statusBars("lot", "Open lots", t.lots, open, page("procurement.inbound"));
  return dash("procurement", {
    tiles: [
      tile("expected", "On the way", by.get("expected") ?? 0, by.get("expected") ? "lots expected" : "nothing expected", page("procurement.inbound")),
      tile("received", "Waiting for release", by.get("received") ?? 0, "received, not yet checked", page("procurement.inbound"), {
        trend: trend(t.lots.map((l) => l.received_at), now, "lots received"),
      }),
      tile("quarantined", "On hold", held.length, held.length ? "lots held" : "none on hold", page("procurement.inbound"), { tone: held.length ? "warn" : "" }),
      tile("low", "Running low", low.length, low.length ? (out ? `${out} out of stock` : "at or below reorder") : "nothing below reorder", page("inventory.sheet"), {
        tone: out ? "bad" : low.length ? "warn" : "",
      }),
    ],
    needs: [...first(low).map(lowRow), ...first(held).map((l) => lotRow(l, parts, now))],
    needsTotal: low.length + held.length,
    needsTo: page("inventory.sheet"),
    list: list(`Inbound (${inbound.length})`, "Nothing inbound.", first(inbound).map((l) => lotRow(l, parts, now)), page("procurement.inbound"), inbound.length),
    breakdown: bars && { ...bars, note: closedNote("lot", t.lots, ["consumed", "scrapped"]) },
    sim: share(t.lots, "lots"),
  });
}

const fleetRows = (t: Tables): FleetRows => ({ installs: t.installed_assets, commissionings: t.commissionings, emsLinks: t.ems_links ?? [] });
const onlineHint = `Online: installed, commissioned, its EMS-ONLINE check passed and linked to the site EMS (${ONLINE_WORDS}).`;
// Where the online units are, in the Sites page's terms; a site's own "operating" status is a
// separate field people set, shown on its row, never in place of the unit count.
const onlineSub = (fc: FleetCounts) => (fc.online ? `at ${plural(fc.onlineSites, "site")}` : "none yet");

const SITE_STAGES = ["planned", "constructing", "commissioning", "operating"];

/**
 * A site's stage as its units show it, never behind its record: a unit online makes it operating,
 * units commissioned or being commissioned make it commissioning, units installed make it under
 * construction. People set the record; when it lags, the Overview says so instead of trusting it.
 */
export function siteStage(status: string, u: Pick<SiteUnits, "installed" | "online" | "notOnlineYet"> | undefined): string {
  const r = SITE_STAGES.indexOf(status);
  if (r < 0) return status;
  const fromUnits = !u?.installed ? 0 : u.online ? 3 : u.notOnlineYet ? 2 : 1;
  return SITE_STAGES[Math.max(r, fromUnits)];
}

/** The record's own pill, or "Still marked Planned" (warn) when its units are further along. */
function siteBadge(status: string, u: SiteUnits | undefined): Badge {
  const stage = siteStage(status, u);
  if (stage === status) return statusBadge("site", status);
  return { label: `Still marked ${statusWord("site", status).label}`, tone: "warn", hint: `Its units say ${statusWord("site", stage).label.toLowerCase()}${u?.online ? ` (${u.online} online)` : ""}; update the site's stage.` };
}

/** Sites per stage, from their units (siteStage), so "Operating" agrees with the units online. */
function siteStageBars(sites: readonly Site[], bySite: Map<string, SiteUnits>, to: Target): Breakdown | null {
  const live = sites.filter((s) => s.status !== "decommissioned");
  if (!live.length) return null;
  const stages = live.map((s) => siteStage(s.status, bySite.get(s.id)));
  const by = countBy(stages, (x) => x);
  const bars = SITE_STAGES.map((k) => {
    const w = statusWord("site", k);
    return { key: k, label: w.label, value: by.get(k) ?? 0, tone: toneOf(w.tone), to };
  });
  const lag = live.filter((s, i) => stages[i] !== s.status).length;
  const closed = closedNote("site", sites, ["decommissioned"]);
  const note = [lag ? `From each site's units: ${plural(lag, "site is", "sites are")} further along than ${lag === 1 ? "its record says" : "their records say"}.` : "", closed ?? ""].filter(Boolean).join(" ");
  return { title: "Sites by stage", bars, note: note || null };
}

function deployment(t: Tables, now: number, x: Extra): Dash {
  const sites = lookup(t.sites);
  const simSites = simSiteIds(t.sites);
  const fc = fleetCounts(fleetRows(t), now, { operating: x.operating });
  const facts = fleetFacts(fleetRows(t), x.operating);
  const bySite = unitsBySite(facts);
  const failed = t.commissionings.filter((c) => c.status === "failed" && within(c.completed_at ?? c.updated_at, now, 30));
  const glance = (stage: string) => page("exodyne.glance", { stage });
  const needs: ListRow[] = [
    ...failed.map((c) => ({
      id: c.id, title: `Commissioning failed at ${siteName(sites.get(c.site_id)) || "a site"}`, code: null, sim: simSites.has(c.site_id), scenario: null,
      meta: `failed ${ago(c.completed_at ?? c.updated_at, now)}`, badge: statusBadge("commissioning", c.status), to: entity("commissioning", c.id),
    })),
    ...(fc.toCommission ? [summaryRow("not-commissioned", `${plural(fc.toCommission, "unit")} installed, not commissioned yet`, "Start their commissioning checklist", glance("deploy"))] : []),
    ...(fc.notOnlineYet
      ? [
          summaryRow(
            "not-online",
            fc.notOnline === fc.notOnlineYet ? `${plural(fc.notOnlineYet, "unit")} commissioned but not online in EMS yet` : `${plural(fc.notOnlineYet, "unit")} being commissioned or waiting on the site EMS`,
            "The site EMS doesn't read them yet",
            glance("commission"),
          ),
        ]
      : []),
  ];
  const siteRows: ListRow[] = t.sites
    .filter((s) => s.status !== "decommissioned")
    .sort((a, b) => (bySite.get(b.id)?.installed ?? 0) - (bySite.get(a.id)?.installed ?? 0) || siteName(a).localeCompare(siteName(b)))
    .map((s) => {
      const u = bySite.get(s.id);
      const meta = u ? [`${plural(u.installed, "unit")} installed`, `${u.online} online`, u.commissioning ? `${u.commissioning} being commissioned` : ""] : ["no units installed yet"];
      return { id: s.id, title: siteName(s), code: s.code, sim: simSites.has(s.id), scenario: scenarioOf(s), meta: meta.filter(Boolean).join(" · "), badge: siteBadge(s.status, u), to: entity("site", s.id) };
    });
  const bars = siteStageBars(t.sites, bySite, page("deploy.timeline"));
  return dash("deployment", {
    tiles: [
      tile("installed", "Units installed", fc.installed, fc.installed ? `at ${plural(fc.installedSites, "site")}` : "none yet", sitesPage()),
      tile("commissioning", "Being commissioned", fc.commissioning, fc.notCommissioned ? `${fc.notCommissioned} installed, not started` : "none waiting", page("deploy.timeline"), {
        tone: fc.notCommissioned ? "warn" : "",
      }),
      tile("commissioned", "Units commissioned", fc.commissioned, "last 30 days", page("deploy.timeline"), {
        trend: trend(t.commissionings.map((c) => (c.status === "complete" ? c.completed_at : null)), now, "checklist runs completed"),
        hint: `Distinct units whose commissioning completed in the last 30 days (${plural(fc.checklistRuns, "checklist run")}).`,
      }),
      tile("online", "Units online", fc.online, onlineSub(fc), glance("operate"), { hint: onlineHint }),
    ],
    needs,
    needsTo: glance("deploy"),
    list: list("Sites", "No sites yet.", siteRows, page("deploy.timeline")),
    breakdown: bars,
    sim: share(
      facts.filter((f) => f.installed),
      "installed units",
      (f) => !!f.siteId && simSites.has(f.siteId),
    ),
  });
}

function operations(t: Tables, now: number, x: Extra): Dash {
  const sites = lookup(t.sites);
  const simSites = simSiteIds(t.sites);
  const active = t.faults.filter(isActiveFault);
  const serious = active.filter(isSeriousFault);
  const h = healthySites(t.sites, t.faults);
  const fc = fleetCounts(fleetRows(t), now, { operating: x.operating });
  const siteNcrs = t.ncrs.filter((n) => isOpenNcr(n) && n.site_id);
  const sorted = [...active].sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || ms(b.occurred_at) - ms(a.occurred_at));
  const notAcked = active.filter((f) => f.status === "open").length;
  const sim = (f: Fault) => isSim(f) || (!!f.site_id && simSites.has(f.site_id));
  return dash("operations", {
    tiles: [
      tile("faults", "Open faults", active.length, active.length ? (notAcked ? `${notAcked} not acknowledged yet` : "all acknowledged") : "none", page("ops.board"), {
        trend: trend(t.faults.map((f) => f.occurred_at), now, "faults reported"),
        tone: notAcked ? "warn" : "",
      }),
      tile("serious", "Serious faults", serious.length, serious.length ? "major or critical" : "none", page("ops.board"), { tone: serious.length ? "bad" : "" }),
      tile("online", "Units online", fc.online, h.operating ? `${h.healthy} of ${plural(h.operating, "operating site")} healthy` : onlineSub(fc), page(isHiddenKind("emu.global") ? "deploy.timeline" : "emu.global"), {
        tone: h.operating && h.healthy < h.operating ? "warn" : "",
        hint: `${onlineHint} A healthy site is one marked operating with no open major or critical fault.`,
      }),
      tile("ncrs", "Quality issues at sites", siteNcrs.length, siteNcrs.length ? "open at a site" : "none open", page("ops.board")),
    ],
    needs: first(sorted.filter(isSeriousFault)).map((f) => faultRow(f, sites, simSites, now)),
    needsTotal: serious.length,
    needsTo: page("ops.board"),
    list: list(`Open faults (${active.length})`, "No open faults.", first(sorted).map((f) => faultRow(f, sites, simSites, now)), page("ops.board"), active.length),
    breakdown: active.length
      ? {
          title: "Open faults by severity",
          bars: SEVERITY_ORDER.map((s) => {
            const w = statusWord("fault", s, "severity");
            return { key: s, label: w.label, value: active.filter((f) => f.severity === s).length, tone: toneOf(w.tone), to: page("ops.board") };
          }),
          note: null,
        }
      : null,
    sim: share(active, "open faults", sim),
  });
}

/** Past this, a machine that stopped sending heartbeats is shown as not reporting. */
export const MACHINE_STALE_MS = 15 * 60_000;
/** Reporting now: a fresh heartbeat saying online or busy. */
export const machineOnline = (m: Pick<Machine, "status" | "last_heartbeat_at">, now: number) =>
  !!m.last_heartbeat_at && now - Date.parse(m.last_heartbeat_at) <= MACHINE_STALE_MS && (m.status === "online" || m.status === "busy");

function sims(t: Tables, now: number, x: Extra): Dash {
  const sites = lookup(t.sites);
  const simSites = simSiteIds(t.sites);
  const machines = (t.machines ?? []).filter((m) => m.space_id === (x.spaceId ?? "dodo"));
  const hosts = machines.filter((m) => m.kind === "sim_host");
  const robots = machines.filter((m) => m.kind === "robot");
  const up = (ms: readonly Machine[]) => ms.filter((m) => machineOnline(m, now)).length;
  const findings = t.faults.filter((f) => isActiveFault(f) && (isSim(f) || (!!f.site_id && simSites.has(f.site_id))));
  const broken = machines.filter((m) => m.status === "fault" && !!m.last_heartbeat_at && now - Date.parse(m.last_heartbeat_at) <= MACHINE_STALE_MS);
  const sorted = [...findings].sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || ms(b.occurred_at) - ms(a.occurred_at));
  return dash("sims", {
    tiles: [
      tile("hosts", "Sim computers online", up(hosts), hosts.length ? `of ${hosts.length}` : "none registered", null, { anchor: "machines" }),
      tile("robots", "Robots connected", up(robots), robots.length ? (up(robots) ? `of ${robots.length}` : `of ${robots.length} · none reporting yet`) : "none registered", null, {
        anchor: "machines",
      }),
      tile("changes", "Sim changes, last hour", x.simChanges ?? null, x.simChanges == null ? "counting…" : "written by simulations", page("changewatch")),
      tile("findings", "Open sim findings", findings.length, findings.length ? "from simulated sites" : "none", page("ops.board")),
    ],
    needs: broken.map((m) => ({
      id: m.id, title: `${m.name} reports a fault`, code: null, sim: false, scenario: null, meta: `last heartbeat ${ago(m.last_heartbeat_at, now)}`,
      badge: { label: "Fault", tone: "bad" as Tone }, to: page("space.home"),
    })),
    needsTo: page("ops.board"),
    calm: up(machines) ? "All machines that report are fine." : "Nothing needs anyone right now.",
    list: list(`Open sim findings (${findings.length})`, "No open findings from simulations.", first(sorted).map((f) => faultRow(f, sites, simSites, now)), page("ops.board"), findings.length),
    breakdown: null,
    sim: findings.length || x.simChanges
      ? { sim: findings.length, total: findings.length, noun: "findings", note: "Findings and changes on this page come from simulation runs. The robots and sim computers are real machines." }
      : null,
  });
}

function rnd(): Dash {
  // R&D has no Omegastar data of its own yet: its Overview leads with goals, where it stands, links and pages.
  return dash("rnd", { tiles: [], needs: [], needsTo: page("changewatch"), calm: "", list: null, breakdown: null, sim: null });
}

function generic(t: Tables, now: number, x: Extra): Dash {
  const sites = lookup(t.sites);
  const simSites = simSiteIds(t.sites);
  const active = t.faults.filter(isActiveFault);
  const ncrs = t.ncrs.filter(isOpenNcr);
  const fc = fleetCounts(fleetRows(t), now, { operating: x.operating });
  const wip = t.work_orders.filter(isWip);
  const rows = [
    ...first([...active].sort((a, b) => sevRank(a.severity) - sevRank(b.severity))).map((f) => faultRow(f, sites, simSites, now)),
    ...first([...ncrs].sort((a, b) => sevRank(a.severity) - sevRank(b.severity))).map((n) => ncrRow(n, sites, now)),
  ];
  return dash("generic", {
    tiles: [
      tile("faults", "Open faults", active.length, active.length ? `${active.filter(isSeriousFault).length} serious` : "none", page("ops.board"), { tone: active.length ? "warn" : "" }),
      tile("ncrs", "Quality issues open", ncrs.length, ncrs.length ? "waiting for a decision" : "none", page("ops.board")),
      tile("wip", "Builds in progress", wip.length, wip.length ? `${wip.filter((w) => w.status === "in_progress").length} started` : "none right now", page("mfg.sheet")),
      tile("online", "Units online", fc.online, fc.installed ? `of ${fc.installed} installed` : "none installed yet", page("exodyne.glance", { stage: "operate" }), { hint: onlineHint }),
    ],
    needs: rows.filter((r) => r.badge?.value === "critical" || r.badge?.value === "major"),
    needsTotal: active.filter(isSeriousFault).length + ncrs.filter(isSeriousFault).length,
    needsTo: page("ops.board"),
    list: list("Open faults & quality issues", "No open faults or quality issues.", rows, page("ops.board"), active.length + ncrs.length),
    breakdown: null,
    sim: share([...active, ...wip], "open faults and builds", (r) => isSim(r) || (!!(r as Fault).site_id && simSites.has((r as Fault).site_id!))),
  });
}

const BUILDERS: Record<DashKind, (t: Tables, now: number, x: Extra) => Dash> = { manufacturing, procurement, deployment, operations, sims, rnd, generic };

export const buildDash = (kind: DashKind, t: Tables, now: number, x: Extra = {}): Dash => BUILDERS[kind](t, now, x);

// ---------- recent activity (GET /audit) ----------

/** Audit entity types each dashboard shows (noise like keys and sign-ins never shows). Simulations shows whatever the sims wrote. */
export const ACTIVITY_TYPES: Record<DashKind, string[]> = {
  procurement: ["lot", "stock_move", "part", "purchase_order"],
  manufacturing: ["work_order", "serial", "ncr", "part_revision", "step_execution"],
  deployment: ["site", "commissioning", "installed_asset", "ems_link"],
  operations: ["fault", "ncr", "site", "installed_asset"],
  sims: ["fault", "machine", "scan", "measurement", "stock_move", "serial", "lot", "work_order", "commissioning", "installed_asset", "site", "document"],
  rnd: ["part", "part_revision"],
  generic: ["lot", "work_order", "serial", "ncr", "fault", "site", "commissioning", "installed_asset", "part"],
};

/** When the recent window has none of a dashboard's types, the newest of its main type fills in. */
export const ACTIVITY_MAIN: Record<DashKind, string> = {
  procurement: "lot", manufacturing: "work_order", deployment: "commissioning", operations: "fault", sims: "fault", rnd: "part_revision", generic: "work_order",
};

/** Mirror types whose deltas mean new activity worth re-reading. */
export const ACTIVITY_DEPS = ["lots", "work_orders", "ncrs", "faults", "sites", "commissionings", "installed_assets", "parts", "part_revisions", "stock_levels", "machines"];

/** `after_seq` for the activity query: moves in steps of 50 so the cache key changes rarely. */
export const activityFrom = (seq: number) => Math.max(0, Math.ceil(seq / 50) * 50 - 150);

// ---------- Tuesday: what's due in this space's boards (GET /tuesday/my-items) ----------

export interface TuesdayLinkBrief {
  entity_type: string;
  entity_id: string;
}
export interface TuesdayItem {
  kind: string;
  id: number;
  title: string;
  status: string | null;
  end_date: string | null;
  board: string | null;
  url: string | null;
  links?: TuesdayLinkBrief[];
}
export interface DueRow {
  key: string;
  title: string;
  due: string;
  tone: Tone;
  overdue: boolean;
  board: string;
  status: string;
  to: Target | null;
  url: string | null;
}

/** "2 days overdue" / "Due today" / "Due tomorrow" / "Due in 5 days", by calendar day. */
export function dueLabel(date: string, now: number): { text: string; tone: Tone; days: number } {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const today = new Date(now);
  const days = Math.round((new Date(y, m - 1, d).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / DAY);
  if (days < 0) return { text: `${plural(-days, "day")} overdue`, tone: "bad", days };
  if (days === 0) return { text: "Due today", tone: "warn", days };
  if (days === 1) return { text: "Due tomorrow", tone: "warn", days };
  return { text: `Due in ${days} days`, tone: "", days };
}

/** Linked record types that put a Tuesday item in a space even when its board doesn't. */
const LINK_SPACE: Record<string, string> = {
  lot: "procurement", purchase_order: "procurement", part: "procurement",
  work_order: "manufacturing", serial: "manufacturing", ncr: "manufacturing",
  site: "deployment", commissioning: "deployment", installed_asset: "deployment",
  fault: "operations",
};

/** Whether a Tuesday item belongs to this space: its board says so (words.ts boardSpace), or a record it tracks does. */
export function inSpace(i: TuesdayItem, spaceId: string): boolean {
  if (boardSpace(i.board) === spaceId) return true;
  return (i.links ?? []).some((l) => LINK_SPACE[l.entity_type] === spaceId);
}

/** This space's open items with a due date, soonest (most overdue) first. A row opens its linked record when it has one. */
export function dueRows(items: readonly TuesdayItem[], now: number, spaceId: string, linkable: ReadonlySet<string>): DueRow[] {
  return items
    .filter((i) => i.end_date && i.status !== "done" && inSpace(i, spaceId))
    .sort((a, b) => a.end_date!.localeCompare(b.end_date!))
    .map((i) => {
      const link = i.links?.find((l) => linkable.has(l.entity_type));
      const due = dueLabel(i.end_date!, now);
      return {
        key: `${i.kind}-${i.id}`, title: i.title, due: due.text, tone: due.tone, overdue: due.days < 0, board: boardLabel(i.board),
        status: i.status ? statusWord("tuesday", i.status).label : "", to: link ? entity(link.entity_type, link.entity_id) : null, url: i.url,
      };
    });
}

/** Whether any board maps to this space, so a space with none doesn't ask Tuesday at all. */
export const spaceHasBoards = (spaceId: string) => ["procurement", "manufacturing", "deployment", "operations", "rnd", "dodo"].includes(spaceId);

/** YYYY-MM-DD `days` from now (local), for `due_before`. */
export function isoDay(now: number, days: number): string {
  const d = new Date(now + days * DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
