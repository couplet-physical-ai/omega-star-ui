// The node-link diagram's layout (pure, so it is tested): the functional locations a site's runs
// join, in columns from the grid side to the units and the ground, and each run as a curve.
// Inside a column nodes sort by code, which follows the FL hierarchy (B01-SB01-G1-M02 sits by its
// siblings), and spread over the tallest column's height so a parent lines up with its children.

import type { ConnectionRow } from "./data";

export interface Tier {
  id: string;
  label: string;
}

/** Columns, left to right. A kind not listed here goes by its FL depth (see tierOf). */
export const TIERS: Tier[] = [
  { id: "grid", label: "Grid & site" },
  { id: "dist", label: "Distribution" },
  { id: "net", label: "Network" },
  { id: "unit", label: "Units" },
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

export interface GNode {
  id: string;
  code: string;
  /** The code without the prefix every node shares (X04R1-, B00-R0-). */
  label: string;
  kind: string;
  tier: string;
  x: number;
  y: number;
}

export interface GEdge {
  id: string;
  from: string;
  to: string;
  cls: string;
  /** SVG path data. */
  d: string;
}

export interface Graph {
  nodes: GNode[];
  edges: GEdge[];
  columns: (Tier & { x: number })[];
  width: number;
  height: number;
}

export const NODE_W = 140;
export const NODE_H = 18;
const ROW = 26;
const GAP = 96;
const MIN_SPAN = 340;
const HEAD = 30;
const PAD = 8;

/** The longest prefix all codes share, cut back to a separator ("-" or "/"); "" when there is none. */
export function sharedPrefix(codes: string[]): string {
  if (codes.length < 2) return "";
  let p = codes[0];
  for (const c of codes) while (!c.startsWith(p)) p = p.slice(0, -1);
  const cut = Math.max(p.lastIndexOf("-"), p.lastIndexOf("/"));
  return cut > 0 ? p.slice(0, cut + 1) : "";
}

const byCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code, undefined, { numeric: true });

/** The run between two nodes in different columns: an S-curve from the left node's right edge. */
function across(a: GNode, b: GNode, ya: number, yb: number): string {
  const [l, r, yl, yr] = a.x <= b.x ? [a, b, ya, yb] : [b, a, yb, ya];
  const x1 = l.x + NODE_W,
    x2 = r.x;
  const dx = Math.max(24, (x2 - x1) / 2);
  return `M${x1} ${yl} C${x1 + dx} ${yl} ${x2 - dx} ${yr} ${x2} ${yr}`;
}

/** The run between two nodes in one column: an arc out to the right, wider the further apart they are. */
function within(a: GNode, ya: number, yb: number): string {
  const x = a.x + NODE_W;
  const bulge = Math.min(GAP * 0.85, 16 + Math.abs(yb - ya) * 0.22);
  return `M${x} ${ya} C${x + bulge} ${ya} ${x + bulge} ${yb} ${x} ${yb}`;
}

export function layout(rows: ConnectionRow[]): Graph {
  const ends = new Map<string, { id: string; code: string; kind: string }>();
  for (const r of rows) for (const e of [r.from, r.to]) ends.set(e.id, e);
  const prefix = sharedPrefix([...ends.values()].map((e) => e.code));
  const used = TIERS.filter((t) => [...ends.values()].some((e) => tierOf(e.kind) === t.id));
  const tallest = Math.max(1, ...used.map((t) => [...ends.values()].filter((e) => tierOf(e.kind) === t.id).length));
  const span = Math.max(MIN_SPAN, tallest * ROW);
  const nodes = new Map<string, GNode>();
  const columns = used.map((t, i) => {
    const x = PAD + i * (NODE_W + GAP);
    const col = [...ends.values()].filter((e) => tierOf(e.kind) === t.id).sort(byCode);
    col.forEach((e, k) => {
      const y = HEAD + ((k + 0.5) * span) / col.length;
      nodes.set(e.id, { id: e.id, code: e.code, label: e.code.slice(prefix.length) || e.code, kind: e.kind, tier: t.id, x, y });
    });
    return { ...t, x };
  });
  return {
    nodes: [...nodes.values()],
    edges: edgesFor(rows, nodes),
    columns,
    width: PAD * 2 + used.length * NODE_W + Math.max(0, used.length - 1) * GAP + GAP * 0.85,
    height: HEAD + span + PAD,
  };
}

/** Runs between the same two nodes fan out a few pixels apart instead of drawing over each other. */
function edgesFor(rows: ConnectionRow[], nodes: Map<string, GNode>): GEdge[] {
  const pairs = new Map<string, ConnectionRow[]>();
  for (const r of rows) {
    const key = [r.from.id, r.to.id].sort().join("|");
    pairs.set(key, [...(pairs.get(key) ?? []), r]);
  }
  const out: GEdge[] = [];
  for (const group of pairs.values())
    group.forEach((r, i) => {
      const a = nodes.get(r.from.id)!,
        b = nodes.get(r.to.id)!;
      const off = (i - (group.length - 1) / 2) * 3;
      const d = a.tier === b.tier ? within(a, a.y + off, b.y + off) : across(a, b, a.y + off, b.y + off);
      out.push({ id: r.id, from: r.from.id, to: r.to.id, cls: r.cls, d });
    });
  return out;
}
