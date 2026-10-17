// The node-link diagram (pure, so it is tested). Functional locations sit in columns from the grid
// side to the ground, and runs are curves coloured by class. By default it is bundled: a unit's
// hives, PCU and TES fold into the unit, and P3 units fold into their sub-block, each with a count;
// clicking one expands it. Plane tabs (power, network, control, ground) pick which runs are drawn.

import type { ConnectionRow, RawFl } from "./data";
import { slotWords } from "../deploy/words";

export interface Tier {
  id: string;
  label: string;
}

/** Columns, left to right. A kind not listed here sits with the units. */
export const TIERS: Tier[] = [
  { id: "grid", label: "Grid & site" },
  { id: "dist", label: "Distribution" },
  { id: "unit", label: "Units" },
  // After the units, so no power line from distribution passes behind the switch.
  { id: "net", label: "Network" },
  { id: "part", label: "Unit equipment" },
  { id: "ground", label: "Ground" },
];

const KIND_TIER: Record<string, string> = {
  grid_poi: "grid",
  substation: "grid",
  transformer: "grid",
  meter: "grid",
  backhaul: "grid",
  site_controller: "grid",
  block: "dist",
  row: "dist",
  subblock: "dist",
  power_router: "dist",
  energy_buffer: "dist",
  ac_combiner: "dist",
  dc_combiner: "dist",
  net_switch: "net",
  slot: "unit",
  p3_slot: "unit",
  pcu: "part",
  tes: "part",
  hive: "part",
  ground_grid: "ground",
};

export const tierOf = (kind: string): string => KIND_TIER[kind] ?? "unit";

/** What a person calls each kind. */
const KIND_NAME: Record<string, string> = {
  grid_poi: "Grid connection",
  substation: "Substation",
  transformer: "Transformer",
  meter: "Meter",
  backhaul: "Backhaul link",
  site_controller: "Site controller",
  block: "Block",
  row: "Row",
  subblock: "Sub-block",
  power_router: "Power router",
  energy_buffer: "Energy buffer",
  ac_combiner: "AC combiner",
  dc_combiner: "DC combiner",
  net_switch: "Network switch",
  ground_grid: "Ground grid",
  slot: "Unit",
  p3_slot: "P3 unit",
  pcu: "PCU",
  tes: "TES",
  hive: "Hive",
};

// ---------- planes ----------

export const PLANES = [
  { id: "all", label: "All", classes: null },
  { id: "power", label: "Power", classes: ["lv_power", "mv_power", "dc_power"] },
  { id: "network", label: "Network", classes: ["fibre"] },
  { id: "control", label: "Control", classes: ["control"] },
  { id: "ground", label: "Ground", classes: ["ground"] },
] as const;
export type Plane = (typeof PLANES)[number]["id"];

export const planeOf = (cls: string): Plane => PLANES.find((p) => p.classes?.includes(cls as never))?.id ?? "all";
export const rowPlane = (r: { cls: string; plane?: string | null }): Plane =>
  r.plane === "network" ? "network" : planeOf(r.cls);
export const inPlane = (r: { cls: string; plane?: string | null }, plane: Plane) => plane === "all" || rowPlane(r) === plane;

/** A site wired on more than two planes (a whole wiring model) opens on Power; a cable schedule opens on All. */
export function defaultPlane(rows: { cls: string; plane?: string | null }[]): Plane {
  const planes = new Set(rows.map(rowPlane));
  return planes.size > 2 && planes.has("power") ? "power" : "all";
}

// ---------- names ----------

const lastSeg = (code: string) => code.split(/[-/]/).pop() ?? code;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** "Unit C1", "Unit C1 · Hive 5", "Block B00", "AC combiner": a name first; the code goes under it. */
export function nameOf(fl: Pick<RawFl, "code" | "kind" | "parent_id">, byId: Map<string, RawFl>): string {
  const kind = KIND_NAME[fl.kind];
  // Blocks and rows count from 0 on the site plan ("B00" → Block 0, "B00-R0" → Row 0).
  const planNo = (fl.kind === "block" ? /^(?:.*-)?B(\d+)$/i : fl.kind === "row" ? /-R(\d+)$/i : null)?.exec(fl.code)?.[1];
  if (planNo !== undefined) return `${kind} ${Number(planNo)}`;
  // A unit's slot in the kit's words, short: "Spot 4" (B00-R0-C4, the plan counts from 0), "Slot 6" (P3-QR-06).
  // The full place ("Block 0, row 0, spot 4") is slotWords(code), for tooltips and second lines.
  if (fl.kind === "slot" || fl.kind === "p3_slot") {
    const words = slotWords(fl.code);
    if (words) return cap(words.split(", ").pop()!);
  }
  if (fl.kind === "slot" || fl.kind === "p3_slot" || fl.kind === "block" || fl.kind === "row" || fl.kind === "subblock") return `${kind} ${lastSeg(fl.code)}`;
  if (tierOf(fl.kind) === "part") {
    const unit = ancestor(fl, byId, (f) => tierOf(f.kind) === "unit");
    const own = fl.kind === "hive" ? `Hive ${(/HIVE-?(\d+)/i.exec(fl.code) ?? [])[1] ?? lastSeg(fl.code)}` : kind;
    return unit ? `${nameOf(unit, byId)} · ${own}` : own;
  }
  return kind ?? fl.code;
}

function ancestor(fl: Pick<RawFl, "parent_id">, byId: Map<string, RawFl>, ok: (f: RawFl) => boolean): RawFl | null {
  let cur = fl.parent_id ? byId.get(fl.parent_id) : undefined;
  for (let i = 0; cur && i < 8; i++, cur = cur.parent_id ? byId.get(cur.parent_id) : undefined) if (ok(cur)) return cur;
  return null;
}

/** The node a functional location is drawn as: its unit (for equipment) or its sub-block (for P3 units), unless expanded. */
export function bundleOf(fl: RawFl, byId: Map<string, RawFl>, expanded: Set<string>): RawFl {
  const tier = tierOf(fl.kind);
  if (tier === "part") {
    const unit = ancestor(fl, byId, (f) => tierOf(f.kind) === "unit");
    if (unit) return expanded.has(unit.id) ? fl : bundleOf(unit, byId, expanded);
  }
  if (fl.kind === "p3_slot") {
    const sb = ancestor(fl, byId, (f) => f.kind === "subblock");
    if (sb && !expanded.has(sb.id)) return sb;
  }
  return fl;
}

// ---------- layout ----------

export interface GNode {
  id: string;
  code: string;
  /** The code without the prefix every node shares (X04R1-, B00-R0-). */
  short: string;
  name: string;
  kind: string;
  tier: string;
  x: number;
  y: number;
  /** Runs folded inside this node (between its own equipment). */
  inner: number;
  /** Functional locations it stands for (1 unless it is a folded sub-block). */
  members: number;
  expandable: boolean;
  expanded: boolean;
}

export interface GEdge {
  /** "<a>|<b>|<class>" */
  id: string;
  from: string;
  to: string;
  cls: string;
  runs: string[];
  /** SVG path data, and the middle of the curve (for the count badge). */
  d: string;
  mid: [number, number];
}

export interface Graph {
  nodes: GNode[];
  edges: GEdge[];
  columns: (Tier & { x: number })[];
  width: number;
  height: number;
}

export const NODE_W = 168;
export const NODE_H = 32;
const ROW = 42;
const GAP = 92;
const HEAD = 30;
const PAD = 8;
const MIN_SPAN = 300;

/** The longest prefix all codes share, cut back to a separator ("-" or "/"); "" when there is none. */
export function sharedPrefix(codes: string[]): string {
  if (codes.length < 2) return "";
  let p = codes[0];
  for (const c of codes) while (!c.startsWith(p)) p = p.slice(0, -1);
  const cut = Math.max(p.lastIndexOf("-"), p.lastIndexOf("/"));
  return cut > 0 ? p.slice(0, cut + 1) : "";
}

const byCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code, undefined, { numeric: true });

function across(a: GNode, b: GNode, ya: number, yb: number): { d: string; mid: [number, number] } {
  const [l, r, yl, yr] = a.x <= b.x ? [a, b, ya, yb] : [b, a, yb, ya];
  const x1 = l.x + NODE_W,
    x2 = r.x;
  const dx = Math.max(24, (x2 - x1) / 2);
  return { d: `M${x1} ${yl} C${x1 + dx} ${yl} ${x2 - dx} ${yr} ${x2} ${yr}`, mid: [(x1 + x2) / 2, (yl + yr) / 2] };
}

function within(a: GNode, ya: number, yb: number, gap = GAP): { d: string; mid: [number, number] } {
  const x = a.x + NODE_W;
  const bulge = Math.min(gap * 0.85, 16 + Math.abs(yb - ya) * 0.22);
  return { d: `M${x} ${ya} C${x + bulge} ${ya} ${x + bulge} ${yb} ${x} ${yb}`, mid: [x + bulge * 0.75, (ya + yb) / 2] };
}

interface Placed {
  fl: RawFl;
  members: number;
  inner: number;
}

export interface LayoutOpts {
  /** The pane's width in px: column gaps shrink (to a floor) so the drawing fits without scrolling. */
  width?: number;
}

const MIN_GAP = 40;

/** Bundles the runs, then places the nodes column by column, sorted by code, spread over the tallest column. */
export function layout(rows: ConnectionRow[], fls: RawFl[], expanded: Set<string> = new Set(), opts: LayoutOpts = {}): Graph {
  const byId = new Map(fls.map((f) => [f.id, f]));
  const flOf = (e: ConnectionRow["from"]): RawFl => byId.get(e.id) ?? { id: e.id, site_id: "", code: e.code, name: e.name, kind: e.kind, parent_id: null };
  const placed = new Map<string, Placed>();
  const members = new Map<string, Set<string>>();
  const pairs = new Map<string, { a: string; b: string; cls: string; runs: string[] }>();
  for (const r of rows) {
    const [a, b] = [bundleOf(flOf(r.from), byId, expanded), bundleOf(flOf(r.to), byId, expanded)];
    for (const [n, end] of [
      [a, r.from],
      [b, r.to],
    ] as const) {
      if (!placed.has(n.id)) placed.set(n.id, { fl: n, members: 0, inner: 0 });
      members.set(n.id, (members.get(n.id) ?? new Set()).add(end.id));
    }
    if (a.id === b.id) {
      placed.get(a.id)!.inner += 1;
      continue;
    }
    const [x, y] = [a.id, b.id].sort();
    const key = `${x}|${y}|${r.cls}`;
    pairs.set(key, { a: x, b: y, cls: r.cls, runs: [...(pairs.get(key)?.runs ?? []), r.id] });
  }
  const unitOf = (id: string) => {
    const f = byId.get(id);
    return !f || tierOf(f.kind) === "unit" ? id : (ancestor(f, byId, (x) => tierOf(x.kind) === "unit")?.id ?? id);
  };
  for (const [id, p] of placed) p.members = p.fl.kind === "subblock" ? new Set([...members.get(id)!].map(unitOf)).size : 1;
  const prefix = sharedPrefix([...placed.values()].map((p) => p.fl.code));
  // A folded sub-block stands for its P3 units, so it sits in their column.
  const tierOfNode = (p: Placed) => (p.fl.kind === "subblock" ? "unit" : tierOf(p.fl.kind));
  const all = [...placed.values()];
  // With a network switch drawn, the site controller and the ground grid share its column, so no
  // line to them passes behind a node it doesn't touch (W7).
  const hasNet = all.some((p) => tierOfNode(p) === "net");
  const colOf = (p: Placed) => {
    const t = tierOfNode(p);
    return hasNet && (t === "ground" || p.fl.kind === "site_controller") ? "net" : t;
  };
  const shared = hasNet && all.some((p) => tierOfNode(p) === "ground");
  const used = TIERS.filter((t) => all.some((p) => colOf(p) === t.id)).map((t) => (t.id === "net" && shared ? { ...t, label: "Network & ground" } : t));
  const tallest = Math.max(1, ...used.map((t) => all.filter((p) => colOf(p) === t.id).length));
  const span = Math.max(MIN_SPAN, tallest * ROW);
  const fit = opts.width && used.length > 1 ? (opts.width - PAD * 2 - used.length * NODE_W) / (used.length - 1 + 0.85) : GAP;
  const gap = Math.max(MIN_GAP, Math.min(GAP, Math.floor(fit)));
  const nodes = new Map<string, GNode>();
  const columns = used.map((t, i) => {
    const x = PAD + i * (NODE_W + gap);
    const col = all.filter((p) => colOf(p) === t.id).sort((a, b) => byCode(a.fl, b.fl));
    col.forEach((p, k) => {
      const kids = fls.some((f) => f.parent_id === p.fl.id && (tierOf(f.kind) === "part" || f.kind === "p3_slot"));
      nodes.set(p.fl.id, {
        id: p.fl.id,
        code: p.fl.code,
        short: p.fl.code.slice(prefix.length) || p.fl.code,
        name: nameOf(p.fl, byId),
        kind: p.fl.kind,
        tier: t.id,
        x,
        y: HEAD + ((k + 0.5) * span) / col.length,
        inner: p.inner,
        members: p.members,
        expandable: kids && !expanded.has(p.fl.id),
        expanded: expanded.has(p.fl.id),
      });
    });
    return { ...t, x };
  });
  return {
    nodes: [...nodes.values()],
    edges: edgesFor([...pairs.values()], nodes, gap),
    columns,
    width: PAD * 2 + used.length * NODE_W + Math.max(0, used.length - 1) * gap + gap * 0.85,
    height: HEAD + span + PAD,
  };
}

/** One curve per pair and class; classes between the same two nodes sit a few pixels apart. */
function edgesFor(pairs: { a: string; b: string; cls: string; runs: string[] }[], nodes: Map<string, GNode>, gap = GAP): GEdge[] {
  const byPair = new Map<string, typeof pairs>();
  for (const p of pairs) byPair.set(`${p.a}|${p.b}`, [...(byPair.get(`${p.a}|${p.b}`) ?? []), p]);
  const out: GEdge[] = [];
  for (const group of byPair.values())
    group.forEach((p, i) => {
      const a = nodes.get(p.a)!,
        b = nodes.get(p.b)!;
      const off = (i - (group.length - 1) / 2) * 4;
      const g = a.tier === b.tier ? within(a, a.y + off, b.y + off, gap) : across(a, b, a.y + off, b.y + off);
      out.push({ id: `${p.a}|${p.b}|${p.cls}`, from: p.a, to: p.b, cls: p.cls, runs: p.runs, ...g });
    });
  return out;
}
