// The space dashboard's numbers, built from the Omegastar mirror (pure, so it is tested alone and
// runs in a few ms on 100k rows). SpaceDashboard.tsx draws it; every figure carries where it opens.

import type {
  Commissioning, Fault, FaultSeverity, InstalledAsset, Lot, Ncr, Part, Site, StockLevel, WorkOrder,
} from "../../omega/data/types";
import type { PageRef } from "../../omega/types";
import { isHiddenKind } from "../../omega/platform";
import { ENTITY_TYPES } from "../../shell/deepLink";

export type DashKind = "procurement" | "manufacturing" | "deployment" | "operations" | "generic";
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
  value: number;
  sub: string;
  tone: Tone;
  trend: Trend | null;
  to: Target;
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
}
export interface ListRow {
  id: string;
  title: string;
  meta: string;
  badge: { label: string; tone: Tone } | null;
  to: Target;
}
export interface DashList {
  title: string;
  empty: string;
  rows: ListRow[];
  /** Rows beyond those shown. */
  more: number;
  to: Target;
}
export interface Dash {
  tiles: Tile[];
  breakdown: Breakdown | null;
  list: DashList;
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
}

const DAY = 86_400_000;
const LIST_MAX = 6;
const TREND_DAYS = 14;

// ---------- which dashboard ----------

const BY_NAME: [RegExp, DashKind][] = [
  [/procure|purchas|supply|receiv|inventor|stock/i, "procurement"],
  [/manufact|build|production|factory|assembly/i, "manufacturing"],
  [/deploy|commission|install|construct/i, "deployment"],
  [/operat|o&m|maint|fleet|service/i, "operations"],
];
const KINDS = new Set<string>(["procurement", "manufacturing", "deployment", "operations"]);

/** The space's dashboard, by its id, else by words in its name, else the generic one. */
export function dashKind(space: { id: string; name: string }): DashKind {
  if (KINDS.has(space.id)) return space.id as DashKind;
  return BY_NAME.find(([re]) => re.test(space.name))?.[1] ?? "generic";
}

// ---------- small helpers ----------

export const entity = (type: string, id: string): Target => ({ kind: "os.entity", params: { type, id } });
const page = (kind: string): Target => ({ kind });
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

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

/** "just now", "5m ago", "3h ago", "2d ago", or a date past a month. */
export function ago(iso: string | null | undefined, now: number): string {
  const t = ms(iso);
  if (Number.isNaN(t)) return "";
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)}h ago`;
  if (m < 30 * 24 * 60) return `${Math.round(m / 1440)}d ago`;
  return new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });
}

const within = (iso: string | null | undefined, now: number, days: number) => now - ms(iso) <= days * DAY;
const countBy = <T>(rows: readonly T[], key: (r: T) => string) => {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
  return m;
};
const lookup = <T extends { id: string }>(rows: readonly T[]) => new Map(rows.map((r) => [r.id, r]));

// ---------- tones ----------

export const SEVERITY_ORDER: FaultSeverity[] = ["critical", "major", "minor", "info"];
const SEVERITY_TONE: Record<string, Tone> = { critical: "bad", major: "warn", minor: "", info: "" };
const sevRank = (s: string) => {
  const i = SEVERITY_ORDER.indexOf(s as FaultSeverity);
  return i < 0 ? SEVERITY_ORDER.length : i;
};
const sevBadge = (s: string) => ({ label: s, tone: SEVERITY_TONE[s] ?? "" });
const LOT_TONE: Record<string, Tone> = { quarantined: "warn", expected: "", received: "", released: "ok", scrapped: "bad" };

// ---------- the open sets ----------

const isWip = (w: WorkOrder) => w.status === "open" || w.status === "in_progress";
const isOpenNcr = (n: Ncr) => n.status !== "closed";
const isActiveFault = (f: Fault) => f.status !== "closed";
const isOpenCommissioning = (c: Commissioning) => c.status === "open";

function list(title: string, empty: string, rows: ListRow[], to: Target): DashList {
  return { title, empty, rows: rows.slice(0, LIST_MAX), more: Math.max(0, rows.length - LIST_MAX), to };
}

function tile(id: string, label: string, value: number, sub: string, to: Target, extra: Partial<Tile> = {}): Tile {
  return { id, label, value, sub, to, tone: "", trend: null, ...extra };
}

// ---------- rows ----------

const ncrRow = (n: Ncr, now: number): ListRow => ({
  id: n.id,
  title: `${n.ncr_number} · ${n.title}`,
  meta: `${n.status} · opened ${ago(n.created_at, now)}`,
  badge: sevBadge(n.severity),
  to: entity("ncr", n.id),
});

const woRow = (w: WorkOrder, now: number): ListRow => ({
  id: w.id,
  title: w.notes ? `${w.wo_number} · ${w.notes}` : w.wo_number,
  meta: w.started_at ? `started ${ago(w.started_at, now)}` : "not started",
  badge: { label: w.status.replace("_", " "), tone: "" },
  to: entity("work_order", w.id),
});

const faultRow = (f: Fault, sites: Map<string, Site>, now: number): ListRow => ({
  id: f.id,
  title: f.title,
  meta: [f.site_id && sites.get(f.site_id)?.code, f.code, f.status, ago(f.occurred_at, now)].filter(Boolean).join(" · "),
  badge: sevBadge(f.severity),
  to: entity("fault", f.id),
});

const lotRow = (l: Lot, parts: Map<string, Part>): ListRow => ({
  id: l.id,
  title: `${l.lot_code} · ${parts.get(l.part_id)?.name ?? "part"}`,
  meta: [l.supplier, l.netsuite_po_ref, `qty ${l.qty_received}`].filter(Boolean).join(" · "),
  badge: { label: l.status, tone: LOT_TONE[l.status] ?? "" },
  to: entity("lot", l.id),
});

const checks = (c: Commissioning) => {
  const all = Array.isArray(c.checklist) ? c.checklist : [];
  return { done: all.filter((i) => /^(done|pass|passed|ok|complete)$/i.test(i.status)).length, total: all.length };
};

const commissioningRow = (c: Commissioning, sites: Map<string, Site>, now: number): ListRow => {
  const k = checks(c);
  const site = sites.get(c.site_id);
  return {
    id: c.id,
    title: `Commissioning at ${site?.name ?? site?.code ?? "a site"}`,
    meta: [k.total ? `${k.done}/${k.total} checks` : "", `opened ${ago(c.created_at, now)}`].filter(Boolean).join(" · "),
    badge: { label: c.status, tone: "" },
    to: entity("commissioning", c.id),
  };
};

const bySeverityThenRecent = <T extends { severity: string; created_at: string }>(a: T, b: T) =>
  sevRank(a.severity) - sevRank(b.severity) || ms(b.created_at) - ms(a.created_at);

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
  title: `${s.part.part_number} · ${s.part.name}`,
  meta: `${s.onHand} on hand · reorder at ${s.reorderAt}`,
  badge: { label: s.onHand <= 0 ? "out" : "low", tone: s.onHand <= 0 ? "bad" : "warn" },
  to: entity("part", s.part.id),
});

// ---------- the four lifecycles ----------

function manufacturing(t: Tables, now: number): Dash {
  const wip = t.work_orders.filter(isWip);
  const ncrs = t.ncrs.filter(isOpenNcr);
  const done = t.work_orders.filter((w) => w.status === "complete" && within(w.completed_at, now, 7));
  const held = t.lots.filter((l) => l.status === "quarantined");
  const rows = [...ncrs.sort(bySeverityThenRecent).map((n) => ncrRow(n, now)), ...wip.map((w) => woRow(w, now))];
  return {
    tiles: [
      tile("wip", "WIP work orders", wip.length, `${wip.filter((w) => w.status === "in_progress").length} in progress`, page("mfg.sheet")),
      tile("ncrs", "Open NCRs", ncrs.length, `${ncrs.filter((n) => n.severity !== "minor").length} major or critical`, page("ops.board"), { tone: ncrs.length ? "warn" : "" }),
      tile("built", "Built this week", done.length, "work orders completed, 7 days", page("mfg.sheet"), {
        trend: trend(t.work_orders.map((w) => w.completed_at), now, "completed"),
      }),
      tile("held", "Quarantined lots", held.length, held.length ? "held from the line" : "nothing held", page("procurement.inbound"), { tone: held.length ? "warn" : "" }),
    ],
    breakdown: statusBars("Work orders by status", t.work_orders, ["open", "in_progress", "complete"], "mfg.sheet"),
    list: list("Needs attention", "No open NCRs or work in progress.", rows, page("ops.board")),
  };
}

function procurement(t: Tables, now: number): Dash {
  const by = countBy(t.lots, (l) => l.status);
  const parts = lookup(t.parts);
  const low = lowStock(t.parts, t.stock_levels);
  const inbound = t.lots.filter((l) => l.status === "expected" || l.status === "quarantined" || l.status === "received");
  const order = { quarantined: 0, received: 1, expected: 2 } as Record<string, number>;
  inbound.sort((a, b) => order[a.status] - order[b.status] || ms(b.updated_at) - ms(a.updated_at));
  const rows = [...low.map(lowRow), ...inbound.map((l) => lotRow(l, parts))];
  const received7 = t.lots.filter((l) => within(l.received_at, now, 7)).length;
  return {
    tiles: [
      tile("expected", "Expected", by.get("expected") ?? 0, "lots on the way", page("procurement.inbound")),
      tile("received", "Received", by.get("received") ?? 0, `awaiting release · ${received7} in 7 days`, page("procurement.inbound"), {
        trend: trend(t.lots.map((l) => l.received_at), now, "received"),
      }),
      tile("quarantined", "Quarantined", by.get("quarantined") ?? 0, "lots held", page("procurement.inbound"), { tone: by.get("quarantined") ? "warn" : "" }),
      tile("low", "Low stock", low.length, low.length ? `${low.filter((s) => s.onHand <= 0).length} out` : "all above reorder", page("inventory.sheet"), {
        tone: low.length ? "bad" : "",
      }),
    ],
    breakdown: statusBars("Lots by status", t.lots, ["expected", "received", "quarantined", "released", "consumed"], "procurement.inbound", LOT_TONE),
    list: list("Inbound & low stock", "Nothing inbound and nothing low.", rows, page("procurement.inbound")),
  };
}

const SITE_STAGES = ["planned", "constructing", "commissioning", "operating"];

function deployment(t: Tables, now: number): Dash {
  const sites = lookup(t.sites);
  const open = t.commissionings.filter(isOpenCommissioning);
  const done30 = t.commissionings.filter((c) => c.status === "complete" && within(c.completed_at, now, 30));
  const installed = t.installed_assets.filter((a) => !a.valid_to);
  const live = t.sites.filter((s) => s.status !== "decommissioned");
  const rows = open.map((c) => commissioningRow(c, sites, now));
  return {
    tiles: [
      tile("sites", "Sites", live.length, `${live.filter((s) => s.status === "operating").length} operating`, page("deploy.timeline")),
      tile("commissioning", "Commissioning", open.length, "in progress", page("deploy.timeline"), { tone: open.some((c) => c.status === "failed") ? "bad" : "" }),
      tile("commissioned", "Commissioned", done30.length, "last 30 days", page("deploy.timeline"), {
        trend: trend(t.commissionings.map((c) => (c.status === "complete" ? c.completed_at : null)), now, "commissioned"),
      }),
      tile("installed", "Installed assets", installed.length, `across ${new Set(installed.map((a) => a.site_id)).size} sites`, page("deploy.timeline")),
    ],
    breakdown: statusBars("Sites by stage", t.sites, SITE_STAGES, "deploy.timeline"),
    list: list("Commissioning in progress", "No commissioning in progress.", rows, page("deploy.timeline")),
  };
}

/** Operating sites with no active major or critical fault. */
export function healthySites(sites: readonly Site[], faults: readonly Fault[]) {
  const hurt = new Set(faults.filter((f) => isActiveFault(f) && sevRank(f.severity) <= 1 && f.site_id).map((f) => f.site_id));
  const operating = sites.filter((s) => s.status === "operating");
  return { healthy: operating.filter((s) => !hurt.has(s.id)).length, operating: operating.length };
}

function operations(t: Tables, now: number): Dash {
  const sites = lookup(t.sites);
  const active = t.faults.filter(isActiveFault);
  const serious = active.filter((f) => sevRank(f.severity) <= 1);
  const h = healthySites(t.sites, t.faults);
  const siteNcrs = t.ncrs.filter((n) => isOpenNcr(n) && n.site_id);
  const sorted = [...active].sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || ms(b.occurred_at) - ms(a.occurred_at));
  return {
    tiles: [
      tile("faults", "Active faults", active.length, `${active.filter((f) => f.status === "open").length} not acknowledged`, page("ops.board"), {
        trend: trend(t.faults.map((f) => f.occurred_at), now, "raised"),
      }),
      tile("serious", "Major or critical", serious.length, serious.length ? "need a plan" : "none active", page("ops.board"), { tone: serious.length ? "bad" : "" }),
      tile("healthy", "Sites healthy", h.healthy, `of ${plural(h.operating, "operating site")}`, page(isHiddenKind("emu.global") ? "deploy.timeline" : "emu.global"), {
        tone: h.operating && h.healthy === h.operating ? "ok" : h.operating ? "warn" : "",
      }),
      tile("ncrs", "Open NCRs at sites", siteNcrs.length, "field quality", page("ops.board")),
    ],
    breakdown: severityBars(active),
    list: list("Active faults", "No active faults.", sorted.map((f) => faultRow(f, sites, now)), page("ops.board")),
  };
}

function generic(t: Tables, now: number): Dash {
  const sites = lookup(t.sites);
  const active = t.faults.filter(isActiveFault);
  const ncrs = t.ncrs.filter(isOpenNcr);
  const rows = [
    ...[...active].sort((a, b) => sevRank(a.severity) - sevRank(b.severity)).map((f) => faultRow(f, sites, now)),
    ...ncrs.sort(bySeverityThenRecent).map((n) => ncrRow(n, now)),
  ];
  return {
    tiles: [
      tile("parts", "Parts", t.parts.length, "in the catalog", page("inventory.sheet")),
      tile("wip", "WIP work orders", t.work_orders.filter(isWip).length, "open or in progress", page("mfg.sheet")),
      tile("sites", "Sites", t.sites.length, `${t.sites.filter((s) => s.status === "operating").length} operating`, page("deploy.timeline")),
      tile("faults", "Active faults", active.length, plural(ncrs.length, "open NCR"), page("ops.board"), { tone: active.length ? "warn" : "" }),
    ],
    breakdown: null,
    list: list("Needs attention", "No active faults or open NCRs.", rows, page("ops.board")),
  };
}

// ---------- breakdowns ----------

function statusBars<T extends { status: string }>(title: string, rows: readonly T[], order: string[], to: string, tones: Record<string, Tone> = {}): Breakdown | null {
  if (!rows.length) return null;
  const by = countBy(rows, (r) => r.status);
  const keys = [...order, ...[...by.keys()].filter((k) => !order.includes(k))];
  const bars = keys.map((k) => ({ key: k, label: k.replace(/_/g, " "), value: by.get(k) ?? 0, tone: tones[k] ?? "", to: page(to) }));
  return { title, bars: bars.filter((b) => b.value > 0 || order.includes(b.key)) };
}

function severityBars(active: readonly Fault[]): Breakdown | null {
  if (!active.length) return null;
  const by = countBy(active, (f) => f.severity);
  const bars = SEVERITY_ORDER.map((s) => ({ key: s, label: s, value: by.get(s) ?? 0, tone: SEVERITY_TONE[s], to: page("ops.board") }));
  return { title: "Active faults by severity", bars };
}

const BUILDERS: Record<DashKind, (t: Tables, now: number) => Dash> = { manufacturing, procurement, deployment, operations, generic };

export const buildDash = (kind: DashKind, t: Tables, now: number): Dash => BUILDERS[kind](t, now);

// ---------- recent activity (GET /audit) ----------

export interface AuditEvent {
  seq: number;
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  payload: Record<string, unknown> | null;
  person_id: string | null;
  agent_id: string | null;
  occurred_at: string;
}

/** Audit entity types each dashboard shows (noise like keys and sign-ins never shows). */
export const ACTIVITY_TYPES: Record<DashKind, string[]> = {
  procurement: ["lot", "stock_move", "part", "stock_level"],
  manufacturing: ["work_order", "serial", "ncr", "part_revision", "step_execution", "genealogy_edge"],
  deployment: ["site", "commissioning", "installed_asset", "ems_link"],
  operations: ["fault", "ncr", "site", "installed_asset"],
  generic: ["lot", "work_order", "serial", "ncr", "fault", "site", "commissioning", "installed_asset", "part"],
};

/** When the recent window has none of a dashboard's types, the newest of its main type fills in. */
export const ACTIVITY_MAIN: Record<DashKind, string> = {
  procurement: "lot", manufacturing: "work_order", deployment: "commissioning", operations: "fault", generic: "work_order",
};

/** Mirror types whose deltas mean new activity worth re-reading. */
export const ACTIVITY_DEPS = ["lots", "work_orders", "ncrs", "faults", "sites", "commissionings", "installed_assets", "parts", "part_revisions", "stock_levels"];

const TYPE_LABEL: Record<string, string> = {
  ncr: "NCR", work_order: "Work order", lot: "Lot", serial: "Serial", fault: "Fault", site: "Site",
  commissioning: "Commissioning", installed_asset: "Installed asset", part: "Part", part_revision: "Revision",
  stock_move: "Stock move", stock_level: "Stock", ems_link: "EMS link", step_execution: "Step", genealogy_edge: "Genealogy",
};
const NAME_KEYS = ["ncr_number", "wo_number", "lot_code", "serial_no", "part_number", "code", "title", "name"];
const LINKABLE = new Set<string>(ENTITY_TYPES);

export interface ActivityRow {
  id: string;
  what: string;
  name: string;
  detail: string;
  when: string;
  who: string;
  to: Target | null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

/** Actions whose payload describes a part of the entity (a checklist item), not the entity. */
const SUB_ITEM = /item_/;

const nameOf = (e: AuditEvent) => {
  const p = e.payload ?? {};
  if (SUB_ITEM.test(e.action)) return "";
  for (const k of NAME_KEYS) if (str(p[k])) return str(p[k]);
  return "";
};

/** Names for audit rows: who did it, and an entity's label when the payload has none. */
export interface Namer {
  who(personId: string | null, agentId: string | null): string;
  label(type: string, id: string): string;
}

const LABEL_OF: Record<string, (r: Record<string, unknown>) => unknown> = {
  ncrs: (r) => r.ncr_number, lots: (r) => r.lot_code, work_orders: (r) => r.wo_number,
  faults: (r) => r.code || r.title, sites: (r) => r.code, parts: (r) => r.part_number,
};
const SINGULAR: Record<string, string> = { ncrs: "ncr", lots: "lot", work_orders: "work_order", faults: "fault", sites: "site", parts: "part" };

type Labelled = Partial<Record<keyof typeof LABEL_OF, readonly { id: string }[]>> & { commissionings?: readonly Commissioning[] };

/** `type:id` → label for the mirrored rows that have a human name (a commissioning by its site). */
export function entityLabels(t: Labelled): Map<string, string> {
  const out = new Map<string, string>();
  for (const [table, of] of Object.entries(LABEL_OF)) {
    const rows = (t as Record<string, readonly { id: string }[] | undefined>)[table] ?? [];
    for (const r of rows) out.set(`${SINGULAR[table]}:${r.id}`, str(of(r as Record<string, unknown>)));
  }
  for (const c of t.commissionings ?? []) out.set(`commissioning:${c.id}`, out.get(`site:${c.site_id}`) ?? "");
  return out;
}

/** "ncr.status_changed" → "status changed"; the type's label leads when there is no name. */
const verbOf = (e: AuditEvent) => (e.action.split(".").pop() ?? e.action).replace(/_/g, " ");

const words = (v: string) => v.replace(/_/g, " ");

/** What changed, from the payload: "→ rework", "MECH-ANCHOR → pass", "(ship)". */
const detailOf = (e: AuditEvent) => {
  const p = e.payload ?? {};
  if (SUB_ITEM.test(e.action) && str(p.code)) return ` ${p.code}${str(p.status) ? ` → ${words(str(p.status))}` : ""}`;
  if (e.entity_type === "stock_move" && str(p.kind)) return ` (${words(str(p.kind))})`;
  const to = str(p.disposition) || (/status/.test(e.action) ? str(p.status) : "");
  return to ? ` → ${words(to)}` : "";
};

/** The newest `max` events of these types, newest first, in words. */
export function activityRows(events: readonly AuditEvent[], types: string[], names: Namer, now: number, max = 6): ActivityRow[] {
  const want = new Set(types);
  return events
    .filter((e) => want.has(e.entity_type))
    .sort((a, b) => b.seq - a.seq)
    .slice(0, max)
    .map((e) => ({
      id: e.id,
      what: TYPE_LABEL[e.entity_type] ?? e.entity_type.replace(/_/g, " "),
      name: nameOf(e) || names.label(e.entity_type, e.entity_id),
      detail: verbOf(e) + detailOf(e),
      when: ago(e.occurred_at, now),
      who: names.who(e.person_id, e.agent_id),
      to: LINKABLE.has(e.entity_type) && !/deleted|removed/.test(e.action) ? entity(e.entity_type, e.entity_id) : null,
    }));
}

/** `after_seq` for the activity query: moves in steps of 50 so the cache key changes rarely. */
export const activityFrom = (seq: number) => Math.max(0, Math.ceil(seq / 50) * 50 - 150);

// ---------- due soon (GET /tuesday/my-items) ----------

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
  board: string;
  status: string;
  to: Target | null;
  url: string | null;
}

/** "Overdue 2d" / "Due today" / "Due tomorrow" / "Due in 5d", by calendar day. */
export function dueLabel(date: string, now: number): { text: string; tone: Tone } {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const today = new Date(now);
  const days = Math.round((new Date(y, m - 1, d).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / DAY);
  if (days < 0) return { text: `Overdue ${-days}d`, tone: "bad" };
  if (days === 0) return { text: "Due today", tone: "warn" };
  if (days === 1) return { text: "Due tomorrow", tone: "warn" };
  return { text: `Due in ${days}d`, tone: "" };
}

/** Open items with a due date, soonest first; a row opens its linked entity when it has one. */
export function dueRows(items: readonly TuesdayItem[], now: number, max = 8): DueRow[] {
  return items
    .filter((i) => i.end_date && i.status !== "done")
    .sort((a, b) => a.end_date!.localeCompare(b.end_date!))
    .slice(0, max)
    .map((i) => {
      const link = i.links?.find((l) => LINKABLE.has(l.entity_type));
      const due = dueLabel(i.end_date!, now);
      return {
        key: `${i.kind}-${i.id}`, title: i.title, due: due.text, tone: due.tone, board: i.board ?? "",
        status: (i.status ?? "").replace(/_/g, " "), to: link ? entity(link.entity_type, link.entity_id) : null, url: i.url,
      };
    });
}

/** YYYY-MM-DD `days` from now (local), for `due_before`. */
export function isoDay(now: number, days: number): string {
  const d = new Date(now + days * DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
