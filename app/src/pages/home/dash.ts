// A space Dashboard's numbers (DESIGN.md §4), built from the Omegastar mirror. Pure, so it is tested
// alone and runs in a few ms on 100k rows. Each dashboard is the space's process as a stage strip, at
// most four KPIs, what needs attention (grouped, worst first) and the counts its Go-deeper links carry.
// SpaceHome.tsx draws it with ui/flow; every figure carries the page it opens. Unit counts come from
// omega/fleet, the same definition Home uses.

import type {
  Commissioning, EmsLink, Fault, InstalledAsset, Lot, Machine, Ncr, Part, PurchaseOrder, Site, StockLevel, WorkOrder,
} from "../../omega/data/types";
import type { PageRef } from "../../omega/types";
import { isHiddenKind } from "../../omega/platform";
import { duration, humanTitle, isSimulated, statusWord } from "../../ui/human";
import {
  fleetCounts, fleetFacts, healthySites, isActiveFault, isNotOnlineYet, isSeriousFault, isToCommission, ONLINE_WORDS, unitsBySite, type FleetRows, type SiteUnits, type UnitFacts,
} from "../../omega/fleet";
import { activityParams } from "../changewatch/area";
import { distinctTitles, serialOfWo, siteName, unitName, withoutSimTail } from "./words";

export { healthySites };

export type DashKind = "procurement" | "manufacturing" | "deployment" | "operations" | "rnd" | "sims" | "generic";
/** The flow kit's tones (ui/flow Badge). */
export type Tone = "neutral" | "good" | "warn" | "bad" | "info";
export type Target = PageRef;

/** A badge: plain words with a tone, or a kit status pill (entity + value). */
export interface DashBadge {
  label: string;
  tone: Tone;
  /** Shown first and bold: "2 late". */
  count?: number;
  /** What it means, on hover. */
  hint?: string;
  entity?: string;
  value?: string;
  field?: string;
}
/** One process stage (ui/flow Stage) and the page it opens, filtered. */
export interface DashStage {
  key: string;
  label: string;
  count: number | null;
  attention?: number;
  attentionLabel?: string;
  attentionTone?: Tone;
  hint?: string;
  /** null: the stage has no page of its own (it scrolls to a block on the Dashboard). */
  to: Target | null;
}
export interface DashKpi {
  key: string;
  /** ≤ 3 words. */
  label: string;
  value: number | string | null;
  tone?: Tone;
  hint?: string;
  to?: Target;
}
/** One line: name · ≤1 badge · ≤1 fact. Codes go in `hint`. */
export interface DashRow {
  key: string;
  title: string;
  badge?: DashBadge | null;
  fact?: string;
  /** Where it is (a site, a supplier): said once on its group when every row shares it, else before `fact`. */
  place?: string;
  /** Marks a simulated row (only when the dashboard mixes real and simulated records). */
  sim?: boolean;
  hint?: string;
  /** What the row opens; none for a row that is only a fact (a machine). */
  to?: Target;
  /** The code naming the row's unit, to tell same-number units apart (not shown). */
  unitCode?: string | null;
}
export interface DashGroup {
  key: string;
  label: string;
  rows: DashRow[];
  /** Every record in the group (rows past ROWS are counted, and one last row opens the page). */
  count: number;
  /** Open, in the attention tone. At most two groups keep it (DESIGN §3a). */
  attention?: boolean;
  /** Open by default without the attention tone (the Machines panel). */
  open?: boolean;
  tone?: Tone;
  /** The place every row shares ("Middle East deployment site"), said once on the header. */
  fact?: string;
}
/** What a Go-deeper link says: one count, or one badge. */
export interface DeeperCount {
  count?: number | null;
  badge?: DashBadge | null;
}
export interface Dash {
  kind: DashKind;
  /** The space's process; empty when it has none (R&D, user-made spaces). */
  strip: DashStage[];
  /** What a stage counts, for screen readers ("lot"). */
  noun: string;
  kpis: DashKpi[];
  /** Groups with something in them, worst first. */
  attention: DashGroup[];
  attentionTotal: number;
  /** By Go-deeper link key (a page kind, or "build-check"). */
  deeper: Record<string, DeeperCount>;
  /** Every counted record is simulated: the header says Sim once and rows don't. */
  sim: boolean;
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
  purchase_orders?: readonly PurchaseOrder[];
}

/** A shipment on the Transit board, in the few fields a dashboard needs. */
export interface ShipmentBrief {
  id: string;
  title: string;
  status: string;
  /** eta − planned arrival, seconds; positive is late. */
  lateBy: number | null;
  eta: string | null;
  destination: string | null;
  sim: boolean;
}

/** What a dashboard reads besides the mirror. */
export interface Extra {
  /** Serial ids the server marks operating (GET /serials?status=operating): they count as online. */
  operating?: ReadonlySet<string>;
  /** Changes written by simulations in the last hour (null while counting). */
  simChanges?: number | null;
  /** The space whose machines a Simulations dashboard counts. */
  spaceId?: string;
  /** Live shipments (in transit + planned) from the Transit board; null / absent: no "On the way" stage. */
  shipments?: readonly ShipmentBrief[] | null;
  /** Serial id → serial number, to name units. */
  serialNos?: ReadonlyMap<string, string>;
  /** Serials whose own status says installed: with no install record, the record is missing. */
  onSite?: readonly { id: string; serial_no?: string; status: string }[];
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Rows built per group: the count says the rest and a last row opens the page. */
export const ROWS = 20;
/** At most this many attention groups open (DESIGN §3a). */
const OPEN_GROUPS = 2;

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
/** Sites on the desktop; the timeline where Sites isn't offered (the web build). */
const sitesPage = (stage?: string) => (isHiddenKind("deploy.sites") ? page("deploy.timeline", stage ? { stage } : undefined) : page("deploy.sites", stage ? { stage } : undefined));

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
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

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

// ---------- the open sets ----------

const isOpenNcr = (n: Ncr) => n.status !== "closed";
const SEVERITY_ORDER = ["critical", "major", "minor", "info"];
const sevRank = (s: string) => {
  const i = SEVERITY_ORDER.indexOf(s);
  return i < 0 ? SEVERITY_ORDER.length : i;
};
const bySeverity = <T extends { severity: string }>(at: (r: T) => string | null | undefined) => (a: T, b: T) => sevRank(a.severity) - sevRank(b.severity) || ms(at(b)) - ms(at(a));
/** A build that started over two days ago and hasn't moved since. */
const STALLED_MS = 2 * DAY;
export const isStalled = (w: WorkOrder, now: number) => w.status === "in_progress" && now - ms(w.started_at) > STALLED_MS && now - ms(w.updated_at) > STALLED_MS;

// ---------- badges and groups ----------

/** ui/human's tones (ok / info / warn / bad) as the kit's. */
const toneOf = (t: string): Tone => (t === "ok" ? "good" : t === "warn" || t === "bad" || t === "info" ? t : "neutral");
const sevBadge = (entityType: string, severity: string): DashBadge => {
  const w = statusWord(entityType, severity, "severity");
  return { label: w.label, tone: toneOf(w.tone), entity: entityType, value: severity, field: "severity" };
};
const statusBadge = (entityType: string, status: string): DashBadge => {
  const w = statusWord(entityType, status);
  return { label: w.label, tone: toneOf(w.tone), entity: entityType, value: status };
};
/** The KPIs that apply (a `false` / null one is left out). */
const kpis = (ks: (DashKpi | false | null | undefined)[]): DashKpi[] => ks.filter((k): k is DashKpi => !!k);
/** A warn / bad tone only when there is something to say: a zero stays neutral. */
const toneIf = (n: number, tone: Tone): Tone => (n > 0 ? tone : "neutral");

/**
 * A group of the first ROWS records as rows; when there are more, a last row opens the page that has
 * them all ("Show all" goes to the page, DESIGN §3a).
 */
function group<T>(key: string, label: string, all: readonly T[], row: (x: T) => DashRow, o: { attention?: boolean; tone?: Tone; more?: Target | null } = {}): DashGroup {
  const rows = all.slice(0, ROWS).map(row);
  if (all.length > ROWS && o.more) rows.push({ key: `${key}:all`, title: `See all ${all.length.toLocaleString("en-US")}`, to: o.more });
  return { key, label, rows, count: all.length, attention: o.attention, tone: o.tone };
}

/**
 * The dashboard with its groups trimmed to the ones with something in them, at most two of them open,
 * and the Sim mark said once: in the header when every counted record is simulated, else per row.
 */
function finish(kind: DashKind, d: Omit<Dash, "kind" | "attentionTotal" | "sim" | "noun"> & { noun?: string; counted: readonly boolean[] }): Dash {
  const { counted, ...rest } = d;
  const allSim = counted.length > 0 && counted.every(Boolean);
  let open = 0;
  const attention = d.attention
    .filter((g) => g.count > 0)
    .map((g) => {
      const keep = !!g.attention && open < OPEN_GROUPS;
      if (keep) open++;
      const s = settle(g);
      return { ...s, attention: keep, rows: allSim ? s.rows.map((r) => ({ ...r, sim: false })) : s.rows };
    });
  return { ...rest, noun: d.noun ?? "item", kind, attention, attentionTotal: attention.reduce((n, g) => n + g.count, 0), sim: allSim };
}

/**
 * A group's rows as shown: a place every row shares moves to the header (DESIGN §1.4, said once), else it
 * leads each row's fact; a unit gets its run only beside another unit with its number in the same place.
 */
export function settle(g: DashGroup): DashGroup {
  const real = g.rows.filter((r) => r.key !== `${g.key}:all`);
  const p = real[0]?.place;
  const fold = !!p && real.length >= 2 && real.length === g.count && real.every((r) => r.place === p);
  const buckets = new Map<string, number[]>();
  g.rows.forEach((r, i) => {
    const k = fold ? "" : (r.place ?? "");
    buckets.set(k, [...(buckets.get(k) ?? []), i]);
  });
  const titled = [...g.rows];
  for (const idx of buckets.values()) distinctTitles(idx.map((i) => g.rows[i]), (r) => r.unitCode).forEach((r, j) => (titled[idx[j]] = r));
  const rows = titled.map((r) => ({ ...r, fact: (fold ? r.fact : [r.place, r.fact].filter(Boolean).join(" · ")) || undefined }));
  return { ...g, rows, ...(fold ? { fact: p } : {}) };
}

// ---------- rows ----------

/** "simulated inbound truck" → "inbound truck": the Sim mark says simulated once. */
const plainSupplier = (s: string | null) => (s ?? "").replace(/^simulated\s+/i, "").trim();

const ncrRow = (n: Ncr, sites: Map<string, Site>, now: number, badge = true): DashRow => ({
  key: n.id,
  title: withoutSimTail(n.title) || n.ncr_number,
  badge: badge ? sevBadge("ncr", n.severity) : null,
  place: (n.site_id && siteName(sites.get(n.site_id))) || undefined,
  fact: ago(n.created_at, now),
  sim: isSim(n),
  hint: n.ncr_number,
  to: entity("ncr", n.id),
});

/** A work order is named after the unit it builds ("P3 #0094"); the run is added where two share a number. */
const woTitle = (w: WorkOrder) => unitName(serialOfWo(w.wo_number)) || humanTitle("work_order", w as unknown as Record<string, unknown>) || w.wo_number;

const stuckRow = (w: WorkOrder, now: number): DashRow => ({
  key: w.id,
  title: woTitle(w),
  fact: `quiet ${duration(now - ms(w.updated_at))}`,
  sim: isSim(w),
  hint: w.wo_number,
  unitCode: w.wo_number,
  to: entity("work_order", w.id),
});

const lotTitle = (l: Lot, parts: Map<string, Part>) => humanTitle("lot", l as unknown as Record<string, unknown>, { partName: parts.get(l.part_id)?.name }) || l.lot_code;

const lotRow = (l: Lot, parts: Map<string, Part>, fact: string): DashRow => ({
  key: l.id,
  title: lotTitle(l, parts),
  fact,
  sim: isSim(l),
  hint: l.lot_code,
  unitCode: l.lot_code,
  to: entity("lot", l.id),
});

const faultRow = (f: Fault, sites: Map<string, Site>, simSites: Set<string>, now: number, badge = true): DashRow => ({
  key: f.id,
  title: withoutSimTail(f.title) || f.code || "Fault",
  badge: badge ? sevBadge("fault", f.severity) : null,
  place: (f.site_id && siteName(sites.get(f.site_id))) || undefined,
  fact: ago(f.occurred_at, now),
  sim: isSim(f) || (!!f.site_id && simSites.has(f.site_id)),
  hint: f.code ?? undefined,
  to: entity("fault", f.id),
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
  const onHand = onHandByPart(levels);
  const out: LowStock[] = [];
  for (const part of parts) {
    const reorderAt = reorderPoint(part);
    const have = onHand.get(part.id) ?? 0;
    if (reorderAt !== null && have <= reorderAt) out.push({ part, onHand: have, reorderAt });
  }
  return out.sort((a, b) => a.onHand - a.reorderAt - (b.onHand - b.reorderAt));
}

function onHandByPart(levels: readonly StockLevel[]): Map<string, number> {
  const onHand = new Map<string, number>();
  for (const l of levels) onHand.set(l.part_id, (onHand.get(l.part_id) ?? 0) + Number(l.qty || 0));
  return onHand;
}

const stockRow = (s: LowStock, fact: string): DashRow => ({
  key: s.part.id,
  title: s.part.name || s.part.part_number,
  fact,
  sim: isSim(s.part),
  hint: s.part.part_number,
  to: entity("part", s.part.id),
});

// ---------- the dashboards ----------

function procurement(t: Tables, now: number): Dash {
  const by = countBy(t.lots, (l) => l.status);
  const n = (s: string) => by.get(s) ?? 0;
  const parts = lookup(t.parts);
  const low = lowStock(t.parts, t.stock_levels);
  const out = low.filter((s) => s.onHand <= 0);
  const running = low.filter((s) => s.onHand > 0);
  const held = t.lots.filter((l) => l.status === "quarantined").sort((a, b) => ms(b.updated_at) - ms(a.updated_at));
  const waiting = t.lots.filter((l) => l.status === "received" && now - ms(l.received_at) > 2 * DAY).sort((a, b) => ms(a.received_at) - ms(b.received_at));
  const inbound = (stage: string) => page("procurement.inbound", { stage });
  const stock = (stage: string) => page("inventory.sheet", { stage });
  const onHand = onHandByPart(t.stock_levels);
  const inStock = t.parts.filter((p) => (onHand.get(p.id) ?? 0) > 0).length;
  const openPos = t.purchase_orders?.filter((p) => p.status === "requested" || p.status === "approved" || p.status === "ordered").length;
  return finish("procurement", {
    noun: "lot",
    strip: [
      { key: "expected", label: "Expected", count: n("expected"), to: inbound("expected") },
      { key: "received", label: "Received", count: n("received") + n("quarantined"), attention: held.length, attentionLabel: "on hold", attentionTone: "bad", to: inbound("received") },
      { key: "released", label: "Ready", count: n("released"), to: inbound("released") },
      { key: "consumed", label: "Used", count: n("consumed"), to: inbound("consumed") },
    ],
    kpis: [
      { key: "low", label: "Running low", value: running.length, tone: toneIf(running.length, "warn"), hint: "Parts at or below their reorder point, still in stock.", to: stock("low") },
      { key: "out", label: "Out of stock", value: out.length, tone: toneIf(out.length, "bad"), hint: "Parts with a reorder point and none on hand.", to: stock("out") },
      { key: "received", label: "Received this week", value: t.lots.filter((l) => within(l.received_at, now, 7)).length, hint: "Lots received in the last 7 days.", to: inbound("received") },
      { key: "waiting", label: "Waiting 2+ days", value: waiting.length, tone: toneIf(waiting.length, "warn"), hint: "Received lots still waiting for their check after 2 days.", to: inbound("received") },
    ],
    attention: [
      group("out", "Out of stock", out, (s) => stockRow(s, `reorder at ${s.reorderAt.toLocaleString("en-US")}`), { attention: true, tone: "bad", more: stock("out") }),
      group("low", "Running low", running, (s) => stockRow(s, `${s.onHand.toLocaleString("en-US")} on hand`), { attention: true, tone: "warn", more: stock("low") }),
      group("held", "On hold", held, (l) => lotRow(l, parts, ago(l.updated_at, now)), { attention: true, tone: "bad", more: inbound("received") }),
      group("waiting", "Waiting over 2 days", waiting, (l) => ({ ...lotRow(l, parts, ago(l.received_at, now)), place: plainSupplier(l.supplier) || undefined }), { tone: "warn", more: inbound("received") }),
    ],
    deeper: {
      "inventory.sheet": out.length ? { badge: { label: "out", tone: "bad", count: out.length } } : running.length ? { badge: { label: "low", tone: "warn", count: running.length } } : { count: inStock },
      "procurement.inbound": { count: n("received") },
      ...(openPos !== undefined ? { "procurement.orders": { count: openPos } } : {}),
    },
    counted: t.lots.map(isSim),
  });
}

function manufacturing(t: Tables, now: number): Dash {
  const wos = t.work_orders;
  const by = countBy(wos, (w) => w.status);
  const n = (s: string) => by.get(s) ?? 0;
  const sites = lookup(t.sites);
  const parts = lookup(t.parts);
  const stalled = wos.filter((w) => isStalled(w, now)).sort((a, b) => ms(a.updated_at) - ms(b.updated_at));
  const ncrs = t.ncrs.filter(isOpenNcr).sort(bySeverity((x) => x.created_at));
  const serious = ncrs.filter(isSeriousFault);
  const other = ncrs.filter((x) => !isSeriousFault(x));
  const built = new Set(wos.filter((w) => w.status === "complete" && w.serial_id).map((w) => w.serial_id));
  const builtNcrs = ncrs.filter((x) => x.serial_id && built.has(x.serial_id)).length;
  const done = wos.filter((w) => w.status === "complete");
  const recent = done.filter((w) => within(w.completed_at, now, 30) && w.started_at && ms(w.completed_at) >= ms(w.started_at));
  const typical = recent.length >= 3 ? median(recent.map((w) => ms(w.completed_at) - ms(w.started_at))) : null;
  const held = t.lots.filter((l) => l.status === "quarantined").sort((a, b) => ms(b.updated_at) - ms(a.updated_at));
  const sheet = (stage: string) => page("mfg.sheet", { stage });
  return finish("manufacturing", {
    noun: "work order",
    strip: [
      { key: "open", label: "Not started", count: n("open"), to: sheet("open") },
      { key: "in_progress", label: "In build", count: n("in_progress"), attention: stalled.length, attentionLabel: "stuck", attentionTone: "warn", hint: "A build is stuck when nothing has moved for 2 days.", to: sheet("in_progress") },
      { key: "complete", label: "Built", count: n("complete"), attention: builtNcrs, attentionLabel: builtNcrs === 1 ? "open NCR" : "open NCRs", attentionTone: "warn", to: sheet("complete") },
    ],
    kpis: kpis([
      { key: "built", label: "Built this week", value: done.filter((w) => within(w.completed_at, now, 7)).length, hint: "Builds finished in the last 7 days.", to: sheet("complete") },
      typical !== null && { key: "typical", label: "Typical build", value: duration(typical), hint: `Median time from start to finish, ${plural(recent.length, "build")} finished in the last 30 days.` },
      { key: "ncrs", label: "Quality issues", value: ncrs.length, tone: serious.length ? "bad" : "neutral", hint: "Open NCRs: parts or builds that didn't meet spec and wait for a decision.", to: page("ops.board") },
      { key: "held", label: "Lots on hold", value: held.length, tone: toneIf(held.length, "warn"), hint: "Supplier lots held back from the line.", to: page("procurement.inbound", { stage: "received" }) },
    ]),
    attention: [
      group("serious", "Serious quality issues", serious, (x) => ncrRow(x, sites, now), { attention: true, tone: "bad", more: page("ops.board") }),
      group("stuck", "Stuck builds", stalled, (w) => stuckRow(w, now), { attention: true, tone: "warn", more: sheet("in_progress") }),
      group("ncrs", "Other quality issues", other, (x) => ncrRow(x, sites, now), { more: page("ops.board") }),
      group("held", "Lots on hold", held, (l) => lotRow(l, parts, ago(l.updated_at, now)), { tone: "warn", more: page("procurement.inbound", { stage: "received" }) }),
    ],
    deeper: {
      "mfg.sheet": { count: n("in_progress") },
    },
    counted: [...wos.map(isSim), ...ncrs.map(isSim)],
  });
}

const fleetRows = (t: Tables): FleetRows => ({ installs: t.installed_assets, commissionings: t.commissionings, emsLinks: t.ems_links ?? [] });
const onlineHint = `Online: installed, commissioned and ${ONLINE_WORDS}.`;

const SITE_STAGES = ["planned", "constructing", "commissioning", "operating"];

/**
 * A site's stage as its units show it, never behind its record: a unit online makes it operating,
 * units commissioned or being commissioned make it commissioning, units installed make it under
 * construction. People set the record; when it lags, the Dashboard says so instead of trusting it.
 */
export function siteStage(status: string, u: Pick<SiteUnits, "installed" | "online" | "notOnlineYet"> | undefined): string {
  const r = SITE_STAGES.indexOf(status);
  if (r < 0) return status;
  const fromUnits = !u?.installed ? 0 : u.online ? 3 : u.notOnlineYet ? 2 : 1;
  return SITE_STAGES[Math.max(r, fromUnits)];
}

function deployment(t: Tables, now: number, x: Extra): Dash {
  const sites = lookup(t.sites);
  const simSites = simSiteIds(t.sites);
  const rows = fleetRows(t);
  const fc = fleetCounts(rows, now, { operating: x.operating });
  const facts = fleetFacts(rows, x.operating);
  const bySite = unitsBySite(facts);
  const failed = t.commissionings
    .filter((c) => c.status === "failed" && within(c.completed_at ?? c.updated_at, now, 30))
    .sort((a, b) => ms(b.completed_at ?? b.updated_at) - ms(a.completed_at ?? a.updated_at));
  const installed = new Set(facts.filter((f) => f.installed || f.online).map((f) => f.serialId));
  const unplaced = (x.onSite ?? []).filter((s) => !installed.has(s.id));
  const names = new Map(x.serialNos ?? []);
  for (const s of x.onSite ?? []) if (s.serial_no) names.set(s.id, s.serial_no);
  const unitLabel = (id: string) => unitName(names.get(id)) || "P3 unit";
  const atSite = (id: string | null) => (id ? siteName(sites.get(id)) : "");
  const unitRow = (f: UnitFacts, fact?: string): DashRow => ({
    key: f.serialId,
    title: unitLabel(f.serialId),
    place: atSite(f.siteId) || undefined,
    fact,
    sim: !!f.siteId && simSites.has(f.siteId),
    hint: names.get(f.serialId),
    unitCode: names.get(f.serialId),
    to: entity("serial", f.serialId),
  });
  const bySiteName = (a: UnitFacts, b: UnitFacts) => atSite(a.siteId).localeCompare(atSite(b.siteId)) || unitLabel(a.serialId).localeCompare(unitLabel(b.serialId));
  const toCommission = facts.filter(isToCommission).sort(bySiteName);
  const notOnline = facts.filter(isNotOnlineYet).sort(bySiteName);
  const live = t.sites.filter((s) => s.status !== "decommissioned");
  const stages = new Map(live.map((s) => [s.id, siteStage(s.status, bySite.get(s.id))]));
  const behind = live.filter((s) => stages.get(s.id) !== s.status).sort((a, b) => siteName(a).localeCompare(siteName(b)));
  const operatingSites = live.filter((s) => stages.get(s.id) === "operating").length;
  const ships = x.shipments ?? null;
  const onRoad = ships?.filter((s) => s.status === "in_transit") ?? [];
  const late = (ships ?? []).filter((s) => (s.lateBy ?? 0) >= 60).sort((a, b) => (b.lateBy ?? 0) - (a.lateBy ?? 0));
  const arriving = (ships ?? []).filter((s) => s.eta && ms(s.eta) - now <= 7 * DAY);
  const transit = page("deploy.transit", { stage: "in_transit" });
  return finish("deployment", {
    noun: "unit",
    strip: [
      ...(ships
        ? [{ key: "ship", label: "On the way", count: onRoad.length, attention: late.length, attentionLabel: "late", attentionTone: "warn" as Tone, hint: "Shipments on the road to a site.", to: transit }]
        : []),
      { key: "deploy", label: "Installed", count: fc.toCommission, attention: unplaced.length, attentionLabel: "no install record", attentionTone: "warn", hint: "Installed, not commissioned yet.", to: sitesPage("deploy") },
      { key: "commission", label: "Commissioning", count: fc.notOnlineYet, attention: failed.length, attentionLabel: "failed", attentionTone: "bad", hint: "Commissioned or under way, not online in the site EMS yet.", to: sitesPage("commission") },
      { key: "operate", label: "Online", count: fc.online, hint: onlineHint, to: sitesPage("operate") },
    ],
    kpis: kpis([
      { key: "sites", label: "Sites live", value: live.length ? `${operatingSites} of ${live.length}` : 0, hint: "Sites operating, by their units: a unit online makes its site live.", to: sitesPage("operate") },
      { key: "commissioned", label: "Commissioned", value: fc.commissioned, hint: `Units whose commissioning completed in the last 30 days (${plural(fc.checklistRuns, "checklist run")}).`, to: page("deploy.timeline") },
      ships && { key: "arriving", label: "Arriving this week", value: arriving.length, hint: "Shipments planned or on the road due at a site within 7 days.", to: transit },
      { key: "installed", label: "Units on site", value: fc.installed, hint: `Units installed at ${plural(fc.installedSites, "site")}.`, to: sitesPage() },
    ]),
    attention: [
      group(
        "failed",
        "Commissioning failed",
        failed,
        (c) => ({ key: c.id, title: unitLabel(c.serial_id), place: atSite(c.site_id) || undefined, fact: ago(c.completed_at ?? c.updated_at, now), sim: simSites.has(c.site_id), hint: names.get(c.serial_id), unitCode: names.get(c.serial_id), to: entity("commissioning", c.id) }),
        { attention: true, tone: "bad", more: sitesPage("commission") },
      ),
      group("not-commissioned", "Installed, not commissioned", toCommission, (f) => unitRow(f), { attention: true, tone: "warn", more: sitesPage("deploy") }),
      group("not-online", "Commissioned, not online", notOnline, (f) => unitRow(f), { attention: true, tone: "warn", more: sitesPage("commission") }),
      group("late", "Shipments running late", late, (s) => ({ key: s.id, title: s.title, place: s.destination ?? undefined, fact: `${duration((s.lateBy ?? 0) * 1000)} late`, sim: s.sim, to: transit }), { tone: "warn", more: transit }),
      group(
        "unplaced",
        "No install recorded",
        unplaced,
        (s) => ({ key: s.id, title: unitLabel(s.id), badge: statusBadge("serial", s.status), sim: !!s.serial_no && isSimulated({ serial_no: s.serial_no }), hint: s.serial_no, unitCode: s.serial_no, to: entity("serial", s.id) }),
        { tone: "warn" },
      ),
      group(
        "behind",
        "Sites behind their units",
        behind,
        (s) => {
          const u = bySite.get(s.id);
          return {
            key: s.id,
            title: siteName(s),
            badge: { label: `Marked ${statusWord("site", s.status).label}`, tone: "warn", hint: `Its units say ${statusWord("site", stages.get(s.id)!).label.toLowerCase()}; update the site's stage.` },
            fact: u ? `${plural(u.installed, "unit")} installed` : undefined,
            sim: simSites.has(s.id),
            hint: s.code,
            to: entity("site", s.id),
          };
        },
        { tone: "warn" },
      ),
    ],
    deeper: {
      "deploy.transit": ships ? (late.length ? { badge: { label: "late", tone: "warn", count: late.length } } : { count: onRoad.length }) : {},
      "deploy.sites": behind.length ? { badge: { label: "behind", tone: "warn", count: behind.length } } : { count: live.length },
      "deploy.commission": fc.toCommission ? { count: fc.toCommission } : {},
    },
    counted: [...facts.filter((f) => f.installed).map((f) => !!f.siteId && simSites.has(f.siteId)), ...failed.map((c) => simSites.has(c.site_id))],
  });
}

function operations(t: Tables, now: number, x: Extra): Dash {
  const sites = lookup(t.sites);
  const simSites = simSiteIds(t.sites);
  const active = t.faults.filter(isActiveFault).sort(bySeverity((f) => f.occurred_at));
  const isNew = active.filter((f) => f.status === "open");
  const serious = active.filter(isSeriousFault);
  const seriousNew = isNew.filter(isSeriousFault).length;
  const quiet = isNew.filter((f) => !isSeriousFault(f) && now - ms(f.occurred_at) > HOUR);
  const closed = t.faults.filter((f) => f.status === "closed" && within(f.closed_at, now, 30)).length;
  const rows = fleetRows(t);
  const fc = fleetCounts(rows, now, { operating: x.operating });
  // Operating by its units (as Deployment says it), healthy with no open serious fault.
  const bySite = unitsBySite(fleetFacts(rows, x.operating));
  const live = t.sites.filter((s) => siteStage(s.status, bySite.get(s.id)) === "operating");
  const seriousAt = new Set(serious.map((f) => f.site_id));
  const healthy = live.filter((s) => !seriousAt.has(s.id)).length;
  const siteNcrs = t.ncrs.filter((n) => isOpenNcr(n) && n.site_id).sort(bySeverity((n) => n.created_at));
  const sim = (f: Fault) => isSim(f) || (!!f.site_id && simSites.has(f.site_id));
  const board = (stage: string) => page("ops.board", { stage });
  return finish("operations", {
    noun: "fault",
    strip: [
      { key: "open", label: "New", count: isNew.length, attention: seriousNew, attentionLabel: "serious", attentionTone: "bad", hint: "Reported, not acknowledged yet.", to: board("open") },
      { key: "acknowledged", label: "Being handled", count: active.length - isNew.length, to: board("acknowledged") },
      { key: "closed", label: "Closed (30 d)", count: closed, to: board("closed") },
    ],
    kpis: [
      { key: "online", label: "Units online", value: fc.online, hint: onlineHint, to: sitesPage("operate") },
      { key: "healthy", label: "Healthy sites", value: live.length ? `${healthy} of ${live.length}` : 0, tone: healthy < live.length ? "warn" : "neutral", hint: "Operating sites with no open major or critical fault.", to: sitesPage("operate") },
      { key: "serious", label: "Serious faults", value: serious.length, tone: toneIf(serious.length, "bad"), hint: "Open major or critical faults.", to: page("ops.board") },
      { key: "ncrs", label: "Site quality issues", value: siteNcrs.length, tone: toneIf(siteNcrs.length, "warn"), hint: "Open NCRs raised at a site.", to: page("ops.board") },
    ],
    attention: [
      group("serious", "Serious faults", serious, (f) => faultRow(f, sites, simSites, now), { attention: true, tone: "bad", more: page("ops.board") }),
      group("new", "New for over an hour", quiet, (f) => faultRow(f, sites, simSites, now), { attention: true, tone: "warn", more: board("open") }),
      group("ncrs", "Site quality issues", siteNcrs, (n) => ncrRow(n, sites, now), { tone: "warn", more: page("ops.board") }),
    ],
    deeper: {
      "ops.board": serious.length ? { badge: { label: "serious", tone: "bad", count: serious.length } } : { count: active.length },
    },
    counted: [...active.map(sim), ...siteNcrs.map(isSim)],
  });
}

// ---------- Simulations: its machines ----------

/** Past this, a machine that stopped sending heartbeats is shown as not reporting. */
export const MACHINE_STALE_MS = 15 * 60_000;
const fresh = (m: Pick<Machine, "last_heartbeat_at">, now: number) => !!m.last_heartbeat_at && now - Date.parse(m.last_heartbeat_at) <= MACHINE_STALE_MS;
/** Reporting now: a fresh heartbeat saying online or busy. */
export const machineOnline = (m: Pick<Machine, "status" | "last_heartbeat_at">, now: number) => fresh(m, now) && (m.status === "online" || m.status === "busy");

/** Where a machine is: online, busy (running), fault (fresh heartbeat saying so), else not reporting. */
export type MachineStage = "online" | "busy" | "quiet" | "fault";
export function machineStage(m: Pick<Machine, "status" | "last_heartbeat_at">, now: number): MachineStage {
  if (!fresh(m, now)) return "quiet";
  return m.status === "busy" ? "busy" : m.status === "fault" ? "fault" : m.status === "online" ? "online" : "quiet";
}

const MACHINE_BADGE: Record<MachineStage, DashBadge> = {
  online: { label: "Online", tone: "good" },
  busy: { label: "Running", tone: "info" },
  quiet: { label: "Not reporting", tone: "neutral" },
  fault: { label: "Fault", tone: "bad" },
};

/** A machine as a row: name · its state · when it last reported. */
export function machineRow(m: Machine, now: number, badge = true): DashRow {
  const stage = machineStage(m, now);
  return {
    key: m.id,
    title: m.name,
    badge: badge ? (stage === "quiet" && !m.last_heartbeat_at ? { label: "Never connected", tone: "neutral" } : MACHINE_BADGE[stage]) : null,
    fact: m.last_heartbeat_at ? `heartbeat ${ago(m.last_heartbeat_at, now)}` : "no heartbeat yet",
    hint: [m.description, m.host].filter(Boolean).join(" · ") || undefined,
  };
}

/** The Machines panel: sim computers, then robots. */
export function machineGroups(machines: readonly Machine[], now: number): DashGroup[] {
  const sorted = [...machines].sort((a, b) => Number(machineOnline(b, now)) - Number(machineOnline(a, now)) || a.name.localeCompare(b.name));
  const of = (kind: string) => sorted.filter((m) => (kind === "robot" ? m.kind === "robot" : m.kind !== "robot"));
  return [
    { ...group("hosts", "Sim computers", of("host"), (m) => machineRow(m, now)), open: true },
    { ...group("robots", "Robots", of("robot"), (m) => machineRow(m, now)), open: true },
  ].filter((g) => g.count > 0);
}

function sims(t: Tables, now: number, x: Extra): Dash {
  const sites = lookup(t.sites);
  const simSites = simSiteIds(t.sites);
  const machines = (t.machines ?? []).filter((m) => m.space_id === (x.spaceId ?? "dodo"));
  const hosts = machines.filter((m) => m.kind !== "robot");
  const robots = machines.filter((m) => m.kind === "robot");
  const up = (ms: readonly Machine[]) => ms.filter((m) => machineOnline(m, now)).length;
  const stageOf = new Map(machines.map((m) => [m.id, machineStage(m, now)]));
  const n = (s: MachineStage) => machines.filter((m) => stageOf.get(m.id) === s).length;
  const findings = t.faults.filter((f) => isActiveFault(f) && (isSim(f) || (!!f.site_id && simSites.has(f.site_id)))).sort(bySeverity((f) => f.occurred_at));
  const broken = machines.filter((m) => stageOf.get(m.id) === "fault");
  // Stopped reporting; a machine that never connected is still being set up, not a problem.
  const quiet = machines.filter((m) => stageOf.get(m.id) === "quiet" && !!m.last_heartbeat_at);
  const of = (k: readonly Machine[]) => (k.length ? `${up(k)} of ${k.length}` : 0);
  return finish("sims", {
    noun: "machine",
    strip: [
      { key: "online", label: "Online", count: n("online"), to: null },
      { key: "busy", label: "Running", count: n("busy"), to: null },
      { key: "quiet", label: "Not reporting", count: n("quiet"), attention: quiet.length, attentionLabel: "stopped", attentionTone: "warn", hint: "No heartbeat for 15 minutes, or never connected.", to: null },
      { key: "fault", label: "Fault", count: n("fault"), to: null },
    ],
    kpis: [
      { key: "hosts", label: "Sim computers online", value: of(hosts) },
      { key: "robots", label: "Robots connected", value: of(robots) },
      { key: "changes", label: "Changes last hour", value: x.simChanges ?? null, hint: "Records written by simulations in the last hour.", to: page("changewatch", activityParams(null, { who: "sims" })) },
      { key: "findings", label: "Open sim findings", value: findings.length, hint: "Open faults raised by simulations or at simulated sites.", to: page("ops.board") },
    ],
    attention: [
      group("fault", "Machines with a fault", broken, (m) => machineRow(m, now, false), { attention: true, tone: "bad" }),
      group("quiet", "Stopped reporting", quiet, (m) => machineRow(m, now, false), { attention: true, tone: "warn" }),
      group("findings", "Open sim findings", findings, (f) => ({ ...faultRow(f, sites, simSites, now), sim: false }), { tone: "warn", more: page("ops.board") }),
    ],
    deeper: {},
    // The page is about simulations: no Sim badge (DESIGN §4).
    counted: [],
  });
}

function rnd(): Dash {
  // R&D has no Omega Star data of its own yet: no strip, no numbers (DESIGN §4); its Plan leads.
  return finish("rnd", { strip: [], kpis: [], attention: [], deeper: {}, counted: [] });
}

function generic(t: Tables, now: number, x: Extra): Dash {
  const sites = lookup(t.sites);
  const simSites = simSiteIds(t.sites);
  const active = t.faults.filter(isActiveFault).sort(bySeverity((f) => f.occurred_at));
  const ncrs = t.ncrs.filter(isOpenNcr).sort(bySeverity((n) => n.created_at));
  const fc = fleetCounts(fleetRows(t), now, { operating: x.operating });
  const wip = t.work_orders.filter((w) => w.status === "in_progress");
  return finish("generic", {
    strip: [],
    kpis: [
      { key: "faults", label: "Open faults", value: active.length, tone: toneIf(active.filter(isSeriousFault).length, "bad"), to: page("ops.board") },
      { key: "ncrs", label: "Quality issues", value: ncrs.length, to: page("ops.board") },
      { key: "wip", label: "In build", value: wip.length, to: page("mfg.sheet", { stage: "in_progress" }) },
      { key: "online", label: "Units online", value: fc.online, hint: onlineHint },
    ],
    attention: [
      group("faults", "Serious faults", active.filter(isSeriousFault), (f) => faultRow(f, sites, simSites, now), { attention: true, tone: "bad", more: page("ops.board") }),
      group("ncrs", "Serious quality issues", ncrs.filter(isSeriousFault), (n) => ncrRow(n, sites, now), { attention: true, tone: "bad", more: page("ops.board") }),
    ],
    deeper: {},
    counted: [...active.map((f) => isSim(f) || (!!f.site_id && simSites.has(f.site_id))), ...wip.map(isSim)],
  });
}

const BUILDERS: Record<DashKind, (t: Tables, now: number, x: Extra) => Dash> = { manufacturing, procurement, deployment, operations, sims, rnd, generic };

export const buildDash = (kind: DashKind, t: Tables, now: number, x: Extra = {}): Dash => BUILDERS[kind](t, now, x);

/** Which dashboards read the fleet (installs, commissionings, EMS links and the operating serials). */
export const FLEET_KINDS: ReadonlySet<DashKind> = new Set<DashKind>(["deployment", "operations", "generic"]);
