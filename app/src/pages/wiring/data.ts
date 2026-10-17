// Deployment › Wiring & cables: a site's cable runs (Omegastar's deploy.connections), the
// functional locations they join, and the site BOM roll-up, read live over REST through the same
// Rust command as Inventory. Everything here is pure or takes the call as an argument (tests fake it).

import { readSite, type Site } from "../commission/contract";
import { listPages, omegastarCall, type Call } from "../../omega/osRest";
import { nameOf, tierOf } from "./graph";
import { loadEvidence, type EvidenceLoad } from "./evidence";

export type { Call };
export { omegastarCall };

/** The classes Omegastar accepts, in the palette's slot order (wiring.css gives each its colour). */
export const CABLE_CLASSES = ["control", "lv_power", "fibre", "dc_power", "mv_power", "ground"] as const;
export type CableClass = (typeof CABLE_CLASSES)[number];
export const CLASS_LABEL: Record<string, string> = {
  control: "Control",
  lv_power: "LV power",
  fibre: "Fibre",
  dc_power: "DC power",
  mv_power: "MV power",
  ground: "Ground",
};

/** A run's lifecycle; `removed` runs leave the BOM and are shown apart. */
export const LIFECYCLE = ["planned", "pulled", "terminated", "tested"] as const;
export const STATUSES = [...LIFECYCLE, "removed"] as const;

/** Weakest first, as the server ranks them for a BOM line. */
export const SOURCE_STATUSES = ["illustrative", "assumed", "derived", "measured"] as const;

/** What a run with no cable part shows: the spec is the electrical design's to resolve, never guessed here. */
export const SPEC_PENDING = "spec pending (electrical design)";
/** The same, for people (the page); SPEC_PENDING stays the tools' word. */
export const CABLE_PENDING = "Cable not chosen yet";

// ---------- the server's shapes (src/areas/deploy/{connections,functional_locations,site_bom}.rs) ----------

export interface RawConnection {
  id: string;
  site_id: string;
  code: string;
  from_functional_location_id: string;
  from_port: string;
  to_functional_location_id: string;
  to_port: string;
  cable_part_id: string | null;
  cable_class: string;
  length_m: number;
  route: Record<string, unknown> | null;
  source_status: string;
  status: string;
  lot_id?: string | null;
  test_blob_id?: string | null;
  scenario: string | null;
  updated_at?: string;
}

export interface RawFl {
  id: string;
  site_id: string;
  code: string;
  name: string;
  kind: string;
  parent_id: string | null;
}

export interface BomLine {
  source: "connection" | "kit_bom_line" | string;
  part_id: string | null;
  part_number: string | null;
  cable_class: string | null;
  runs: number;
  qty: number;
  uom: string;
  pulled_m: number;
  source_status: string | null;
}

export interface SlotLine {
  part_id: string;
  part_number: string;
  planned: number;
  installed: number;
  mismatched: number;
}

export interface SiteBom {
  site_id: string;
  site_code: string;
  as_of: string;
  kit_revision_id: string | null;
  lines: BomLine[];
  slots: SlotLine[];
}

export interface WiringData {
  site: Site;
  connections: RawConnection[];
  fls: RawFl[];
  /** null when the server has no BOM route (an older Omegastar) or the read failed (see bomError). */
  bom: SiteBom | null;
  bomError: string | null;
  evidence: EvidenceLoad;
  /** Lists cut off at the page cap (more rows exist on the server). */
  truncated: string[];
}

// ---------- reads ----------

export async function loadSites(call: Call = omegastarCall): Promise<Site[]> {
  const { items } = await listPages<unknown>(call, "/api/v1/sites");
  return items
    .map(readSite)
    .filter((s): s is Site => !!s)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The site of the newest run anywhere: the page opens there rather than on a site without wiring. */
export async function newestWiredSite(call: Call = omegastarCall): Promise<string | null> {
  const r = await call("GET", "/api/v1/connections?limit=1");
  const first = (listItemsOf(r.body)[0] ?? null) as RawConnection | null;
  return first?.site_id ?? null;
}

const listItemsOf = (body: unknown): unknown[] => {
  const items = (body as { items?: unknown })?.items;
  return Array.isArray(items) ? items : [];
};

function settledValue<T>(result: PromiseSettledResult<T>): T {
  if (result.status === "rejected") throw result.reason;
  return result.value;
}

/** Drain all parallel reads before rejecting, so the next timed refresh cannot overlap abandoned siblings. */
export async function loadWiring(site: Site, call: Call = omegastarCall): Promise<WiringData> {
  const q = { site_id: site.id };
  const results = await Promise.allSettled([
    listPages<RawConnection>(call, "/api/v1/connections", q, 100),
    listPages<RawFl>(call, "/api/v1/functional-locations", q, 100),
    call("GET", `/api/v1/sites/${encodeURIComponent(site.id)}/bom`).then(
      (r) => ({ bom: r.body as SiteBom, error: null }),
      (e: { status?: number; message?: string }) => ({ bom: null, error: e?.status === 404 ? null : (e?.message ?? "the BOM read failed") }),
    ),
    loadEvidence(site, call),
  ]);
  const conns = settledValue(results[0]);
  const fls = settledValue(results[1]);
  const bom = settledValue(results[2]);
  const evidence = settledValue(results[3]);
  const truncated = [conns.truncated && "connections", fls.truncated && "functional locations"].filter((x): x is string => !!x);
  return { site, connections: conns.items, fls: fls.items, bom: bom.bom, bomError: bom.error, evidence, truncated };
}

/** The kit's cable parts (name, spec, class), read once per part; failures leave the part out (the row falls back to its number). */
export async function loadKitParts(bom: SiteBom | null, call: Call, cache: Map<string, KitPartRow> = new Map()): Promise<KitPartRow[]> {
  const ids = [...new Set((bom?.lines ?? []).filter((l) => l.source === "kit_bom_line" && l.part_id).map((l) => l.part_id!))];
  const got = await Promise.all(
    ids.map(async (id) => {
      const hit = cache.get(id);
      if (hit) return hit;
      const r = await call("GET", `/api/v1/parts/${encodeURIComponent(id)}`).catch(() => null);
      const b = (r?.body ?? null) as Partial<KitPartRow> | null;
      if (!b || typeof b !== "object" || !b.id) return null;
      const row: KitPartRow = { id: b.id, part_number: String(b.part_number ?? ""), name: String(b.name ?? ""), attrs: (b.attrs && typeof b.attrs === "object" ? b.attrs : {}) as Record<string, unknown> };
      cache.set(id, row);
      return row;
    }),
  );
  return got.filter((p): p is KitPartRow => !!p);
}

export interface KitPartRow {
  id: string;
  part_number: string;
  name: string;
  attrs: Record<string, unknown>;
}

/** Per site: cable operation records (and how many are pulled) and the kit's cable metres, for the site switcher. */
export async function loadSiteFacts(siteIds: readonly string[], call: Call): Promise<Map<string, { recorded: number; pulled: number; kitM: number | null }>> {
  const out = new Map<string, { recorded: number; pulled: number; kitM: number | null }>();
  for (const id of siteIds) out.set(id, { recorded: 0, pulled: 0, kitM: null });
  const [conns, boms] = await Promise.all([
    listPages<RawConnection>(call, "/api/v1/connections", {}, 5).catch(() => ({ items: [] as RawConnection[], truncated: false })),
    Promise.all(
      siteIds.map((id) =>
        call("GET", `/api/v1/sites/${encodeURIComponent(id)}/bom`).then(
          (r) => [id, r.body as SiteBom] as const,
          () => [id, null] as const,
        ),
      ),
    ),
  ]);
  for (const c of conns.items) {
    const f = out.get(c.site_id);
    if (!f || c.status === "removed") continue;
    f.recorded += 1;
    if (c.status !== "planned") f.pulled += 1;
  }
  for (const [id, bom] of boms) {
    const kit = (bom?.lines ?? []).filter((l) => l.source === "kit_bom_line" && (l.uom ?? "m").toLowerCase() === "m");
    if (kit.length) out.get(id)!.kitM = kit.reduce((s, l) => s + l.qty, 0);
  }
  return out;
}

// ---------- rows ----------

export interface End {
  id: string;
  code: string;
  name: string;
  /** What a person calls it: "Spot 1 · Hive 5", "AC combiner". */
  label: string;
  kind: string;
  port: string;
}

/** One run as the table, the diagram and the tools show it. */
export interface ConnectionRow {
  id: string;
  code: string;
  from: End;
  to: End;
  cls: string;
  /** Producer plane preserves copper Ethernet even though its catalog class is control. */
  plane: string | null;
  lotId: string | null;
  testBlobId: string | null;
  status: string;
  lengthM: number;
  sourceStatus: string;
  partId: string | null;
  /** The cable part's number, when the run has one and the BOM names it. */
  part: string | null;
  /** route.spec_id / route.spec_pending, as the producer wrote them (informational). */
  spec: string | null;
  specNote: string | null;
  scenario: string | null;
  /** route.simulated: the run came from a simulation, not the field. */
  simulated: boolean;
  trenches: string[];
  /** The unit it serves (or its sub-block), for grouping the table; null = site-wide. */
  group: { id: string; label: string; code: string; kind: string } | null;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function end(fls: Map<string, RawFl>, id: string, port: string): End {
  const fl = fls.get(id);
  return { id, code: fl?.code ?? id.slice(0, 8), name: fl?.name ?? "", label: fl ? nameOf(fl, fls) : id.slice(0, 8), kind: fl?.kind ?? "unknown", port };
}

/** The first of `id` and its parents that passes `ok`. */
function lineage(fls: Map<string, RawFl>, id: string, ok: (f: RawFl) => boolean): RawFl | null {
  let cur = fls.get(id);
  for (let i = 0; cur && i < 8; i++, cur = cur.parent_id ? fls.get(cur.parent_id) : undefined) if (ok(cur)) return cur;
  return null;
}

/** A run belongs to the unit at either end, else to the sub-block it sits in, else to the site. */
function groupOf(fls: Map<string, RawFl>, ids: string[]): ConnectionRow["group"] {
  const pick = (ok: (f: RawFl) => boolean) => ids.map((id) => lineage(fls, id, ok)).find((f): f is RawFl => !!f);
  const g = pick((f) => tierOf(f.kind) === "unit") ?? pick((f) => f.kind === "subblock");
  return g ? { id: g.id, label: nameOf(g, fls), code: g.code, kind: g.kind } : null;
}

/** Joins each run with its two functional locations and its cable part's number. */
export function toRows(d: Pick<WiringData, "connections" | "fls" | "bom">): ConnectionRow[] {
  const fls = new Map(d.fls.map((f) => [f.id, f]));
  const parts = new Map((d.bom?.lines ?? []).filter((l) => l.part_id && l.part_number).map((l) => [l.part_id!, l.part_number!]));
  return d.connections.map((c) => {
    const route = c.route ?? {};
    const trenches = Array.isArray(route.trench_codes) ? route.trench_codes.filter((x): x is string => typeof x === "string") : [];
    return {
      id: c.id,
      code: c.code,
      from: end(fls, c.from_functional_location_id, c.from_port),
      to: end(fls, c.to_functional_location_id, c.to_port),
      cls: c.cable_class,
      plane: text(route.plane),
      lotId: c.lot_id ?? null,
      testBlobId: c.test_blob_id ?? null,
      status: c.status,
      lengthM: c.length_m,
      sourceStatus: c.source_status,
      partId: c.cable_part_id,
      part: c.cable_part_id ? (parts.get(c.cable_part_id) ?? null) : null,
      spec: text(route.spec_id),
      specNote: text(route.spec_pending),
      scenario: c.scenario,
      simulated: route.simulated === true,
      trenches,
      group: groupOf(fls, [c.from_functional_location_id, c.to_functional_location_id]),
    };
  });
}

/** The cable column: the part number, its id when the BOM doesn't name it, else the pending note. */
export const partLabel = (r: Pick<ConnectionRow, "part" | "partId">): string => r.part ?? (r.partId ? r.partId.slice(0, 8) : SPEC_PENDING);

export const fmtM = (m: number): string => `${m.toLocaleString("en-US", { maximumFractionDigits: m < 100 ? 1 : 0 })} m`;

// ---------- filters, sort, summary ----------

export interface RowFilter {
  cls?: string | null;
  status?: string | null;
}

export const filterRows = (rows: ConnectionRow[], f: RowFilter): ConnectionRow[] =>
  rows.filter((r) => (!f.cls || r.cls === f.cls) && (!f.status || r.status === f.status));

export const SORT_KEYS = ["from", "class", "status", "length", "part", "scenario"] as const;
export type SortKey = (typeof SORT_KEYS)[number];

const rank = (list: readonly string[], v: string) => (list.includes(v) ? list.indexOf(v) : list.length);
const SORT: Record<SortKey, (a: ConnectionRow, b: ConnectionRow) => number> = {
  from: (a, b) => a.from.label.localeCompare(b.from.label, undefined, { numeric: true }) || a.to.label.localeCompare(b.to.label, undefined, { numeric: true }),
  class: (a, b) => rank(CABLE_CLASSES, a.cls) - rank(CABLE_CLASSES, b.cls),
  status: (a, b) => rank(STATUSES, a.status) - rank(STATUSES, b.status),
  length: (a, b) => a.lengthM - b.lengthM,
  part: (a, b) => partLabel(a).localeCompare(partLabel(b)),
  scenario: (a, b) => (a.scenario ?? "~").localeCompare(b.scenario ?? "~"),
};

/** Sorted by `key` (ties: from → to), without touching `rows`. */
export function sortRows(rows: ConnectionRow[], key: SortKey, desc = false): ConnectionRow[] {
  const by = SORT[key] ?? SORT.from;
  return [...rows].sort((a, b) => (desc ? -1 : 1) * (by(a, b) || SORT.from(a, b)));
}

export interface WiringSummary {
  runs: number;
  metres: number;
  /** Every class Omegastar knows, in palette order, plus any other the server sent. */
  classes: { cls: string; runs: number; metres: number }[];
  statuses: Record<string, number>;
  sourceStatuses: Record<string, number>;
  scenarios: string[];
  simulated: number;
  specPending: number;
}

export function summarise(rows: ConnectionRow[]): WiringSummary {
  const extra = [...new Set(rows.map((r) => r.cls))].filter((c) => !(CABLE_CLASSES as readonly string[]).includes(c)).sort();
  const classes = [...CABLE_CLASSES, ...extra].map((cls) => {
    const of = rows.filter((r) => r.cls === cls);
    return { cls, runs: of.length, metres: of.reduce((s, r) => s + r.lengthM, 0) };
  });
  const count = (f: (r: ConnectionRow) => string) => rows.reduce<Record<string, number>>((m, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {});
  return {
    runs: rows.length,
    metres: rows.reduce((s, r) => s + r.lengthM, 0),
    classes,
    statuses: count((r) => r.status),
    sourceStatuses: count((r) => r.sourceStatus),
    scenarios: [...new Set(rows.map((r) => r.scenario).filter((s): s is string => !!s))].sort(),
    simulated: rows.filter((r) => r.simulated).length,
    specPending: rows.filter((r) => !r.partId).length,
  };
}

// ---------- the BOM roll-up ----------

export interface BomView {
  /** Connection lines: one per cable part, or per class while the spec is unresolved. */
  runs: (BomLine & { label: string })[];
  kit: BomLine[];
  slots: SlotLine[];
  metres: number;
  pulled: number;
}

export function bomView(bom: SiteBom | null): BomView | null {
  if (!bom) return null;
  const runs = bom.lines
    .filter((l) => l.source === "connection")
    .map((l) => ({ ...l, label: l.part_number ?? (l.part_id ? l.part_id.slice(0, 8) : SPEC_PENDING) }))
    .sort((a, b) => rank(CABLE_CLASSES, a.cable_class ?? "") - rank(CABLE_CLASSES, b.cable_class ?? "") || a.label.localeCompare(b.label));
  return {
    runs,
    kit: bom.lines.filter((l) => l.source === "kit_bom_line"),
    slots: bom.slots,
    metres: runs.reduce((s, l) => s + l.qty, 0),
    pulled: runs.reduce((s, l) => s + l.pulled_m, 0),
  };
}

// ---------- the page's words ----------

const PULLED = ["pulled", "terminated", "tested"];

export const fmtLength = (m: number): string => (m >= 1000 ? `${(m / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} km` : fmtM(m));

/** "80 cable runs planned for 6 units · 1.1 km · none pulled yet · cable specs waiting on electrical design" */
export function wiringSentence(rows: ConnectionRow[]): string {
  const live = rows.filter((r) => r.status !== "removed");
  if (!live.length) return "No cable runs at this site yet.";
  const units = new Set(
    live
      .map((r) => r.group)
      .filter((g) => g && tierOf(g.kind) === "unit")
      .map((g) => g!.id),
  ).size;
  const allPlanned = live.every((r) => r.status === "planned");
  const pulled = live.filter((r) => PULLED.includes(r.status)).length;
  const tested = live.filter((r) => r.status === "tested").length;
  const pending = live.filter((r) => !r.partId).length;
  const head = `${live.length.toLocaleString("en-US")} cable run${live.length === 1 ? "" : "s"}${allPlanned ? " planned" : ""}${units ? ` for ${units} unit${units === 1 ? "" : "s"}` : ""}`;
  const progress = pulled === 0 ? "none pulled yet" : `${pulled} pulled${tested ? `, ${tested} tested` : ""}`;
  const specs =
    pending === live.length
      ? "cable specs waiting on electrical design"
      : pending
        ? `${pending} cable spec${pending === 1 ? "" : "s"} waiting on electrical design`
        : "every cable spec resolved";
  return [head, fmtLength(live.reduce((n, r) => n + r.lengthM, 0)), progress, specs].join(" · ");
}

const SOURCE_WORDS: Record<string, string> = {
  illustrative: "illustrative, not measured",
  assumed: "assumed",
  derived: "derived from the layout",
  measured: "measured",
};

/** The data's caveats, said once: simulated or not, the scenario tags, and where the lengths come from. */
export function caveatLine(rows: ConnectionRow[]): string {
  if (!rows.length) return "";
  const s = summarise(rows);
  const tags = s.scenarios.length ? ` (scenario ${s.scenarios.join(", ")})` : "";
  const sim = s.simulated === s.runs ? `Simulated${tags}.` : s.simulated ? `${s.simulated} of ${s.runs} runs simulated${tags}.` : tags ? `Tagged${tags}.` : "";
  const src = Object.entries(s.sourceStatuses).sort((a, b) => b[1] - a[1]);
  const lengths = src.length === 1 ? `Lengths are ${SOURCE_WORDS[src[0][0]] ?? src[0][0]}.` : `Lengths: ${src.map(([k, n]) => `${n} ${k}`).join(", ")}.`;
  return [sim, lengths].filter(Boolean).join(" ");
}

/** Runs per lifecycle status, for the stacked progress bar. */
export function progress(rows: ConnectionRow[]): { status: string; runs: number }[] {
  return LIFECYCLE.map((st) => ({ status: st, runs: rows.filter((r) => r.status === st).length }));
}

export interface RunGroup {
  id: string;
  label: string;
  code: string | null;
  rows: ConnectionRow[];
  metres: number;
  /** Runs per class, in palette order. */
  classes: { cls: string; runs: number }[];
}

/** The table's groups: one per unit (or sub-block), site-wide runs first, then by code. */
export function groupRuns(rows: ConnectionRow[]): RunGroup[] {
  const groups = new Map<string, RunGroup>();
  for (const r of rows) {
    const key = r.group?.id ?? "";
    const g = groups.get(key) ?? { id: key || "site", label: r.group?.label ?? "Site-wide", code: r.group?.code ?? null, rows: [], metres: 0, classes: [] };
    g.rows.push(r);
    g.metres += r.lengthM;
    groups.set(key, g);
  }
  for (const g of groups.values())
    g.classes = [...CABLE_CLASSES, ...new Set(g.rows.map((r) => r.cls))]
      .filter((c, i, all) => all.indexOf(c) === i)
      .map((cls) => ({ cls, runs: g.rows.filter((r) => r.cls === cls).length }))
      .filter((c) => c.runs > 0);
  return [...groups.values()].sort((a, b) => (a.code === null ? -1 : b.code === null ? 1 : a.code.localeCompare(b.code, undefined, { numeric: true })));
}

/** The length source most runs share: a row only mentions its own when it differs. */
export function majoritySource(rows: readonly Pick<ConnectionRow, "sourceStatus">[]): string {
  const n = new Map<string, number>();
  for (const r of rows) n.set(r.sourceStatus, (n.get(r.sourceStatus) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "illustrative";
}

/** What a row says beyond the header: a resolved cable part, or a length whose source differs from the rest's. */
export function exceptions(r: ConnectionRow, majority = "illustrative"): string[] {
  const out: string[] = [];
  if (r.partId) out.push(partLabel(r));
  if (r.sourceStatus !== majority) out.push(`${r.sourceStatus} length`);
  return out;
}
