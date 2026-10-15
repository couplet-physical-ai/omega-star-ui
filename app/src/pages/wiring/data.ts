// Deployment › Wiring & cables: a site's cable runs (Omegastar's deploy.connections), the
// functional locations they join, and the site BOM roll-up. Read over REST through the same Rust
// command as Inventory, or, without Omegastar, from a capture of the devbox server (./demo.ts).
// Everything here is pure or takes the call as an argument, so the tests run it over the fixture.

import type { Settings } from "../../omega/settings";
import { readSite, type Site } from "../commission/contract";
import { inventorySource, listPages, omegastarCall, type Call } from "../sheets/inventory/omegastar";

export type { Call };
export { omegastarCall };

/** Live once Settings › Connections has Omegastar's URL and key (Mode applies as for Inventory). */
export type WiringMode = "demo" | "live";
export const wiringMode = (s: Settings | null): WiringMode => (inventorySource(s) === "live" ? "live" : "demo");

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

/** A site's runs, its functional locations and its BOM, in parallel. */
export async function loadWiring(site: Site, call: Call = omegastarCall): Promise<WiringData> {
  const q = { site_id: site.id };
  const [conns, fls, bom] = await Promise.all([
    listPages<RawConnection>(call, "/api/v1/connections", q),
    listPages<RawFl>(call, "/api/v1/functional-locations", q),
    call("GET", `/api/v1/sites/${encodeURIComponent(site.id)}/bom`).then(
      (r) => ({ bom: r.body as SiteBom, error: null }),
      (e: { status?: number; message?: string }) => ({ bom: null, error: e?.status === 404 ? null : (e?.message ?? "the BOM read failed") }),
    ),
  ]);
  const truncated = [conns.truncated && "connections", fls.truncated && "functional locations"].filter((x): x is string => !!x);
  return { site, connections: conns.items, fls: fls.items, bom: bom.bom, bomError: bom.error, truncated };
}

// ---------- rows ----------

export interface End {
  id: string;
  code: string;
  name: string;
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
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function end(fls: Map<string, RawFl>, id: string, port: string): End {
  const fl = fls.get(id);
  return { id, code: fl?.code ?? id.slice(0, 8), name: fl?.name ?? "", kind: fl?.kind ?? "unknown", port };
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
  from: (a, b) => a.from.code.localeCompare(b.from.code, undefined, { numeric: true }) || a.to.code.localeCompare(b.to.code, undefined, { numeric: true }),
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
