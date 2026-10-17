// Measurement and readout math, in plain numbers so it is unit-tested without a GPU.

export type Vec3 = [number, number, number];

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function length(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

export function midpoint(a: Vec3, b: Vec3): Vec3 {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

export interface Measurement {
  /** straight-line distance, mm */
  distance: number;
  /** per-axis deltas, mm (absolute) */
  dx: number;
  dy: number;
  dz: number;
}

/** Distance between two picked points given in scene units, reported in mm. */
export function measure(a: Vec3, b: Vec3, mmPerUnit = 1): Measurement {
  const d = sub(b, a);
  return {
    distance: length(d) * mmPerUnit,
    dx: Math.abs(d[0]) * mmPerUnit,
    dy: Math.abs(d[1]) * mmPerUnit,
    dz: Math.abs(d[2]) * mmPerUnit,
  };
}

/** "12.35 mm", "1 234.5 mm", "2.400 m": enough digits to be useful, never 14 of them. */
export function formatMm(mm: number): string {
  if (!Number.isFinite(mm)) return "–";
  const a = Math.abs(mm);
  if (a >= 10000) return `${trim((mm / 1000).toFixed(3))} m`;
  const digits = a >= 1000 ? 1 : a >= 100 ? 1 : a >= 1 ? 2 : 3;
  return `${group(mm.toFixed(digits))} mm`;
}

function trim(s: string): string {
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** Thin-space thousands grouping on the integer part. */
function group(s: string): string {
  const [i, f] = s.split(".");
  const neg = i.startsWith("-");
  const digits = neg ? i.slice(1) : i;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (neg ? "-" : "") + grouped + (f !== undefined ? "." + f : "");
}

/** Bounding box size in mm from scene-unit min/max. */
export function boxSize(min: Vec3, max: Vec3, mmPerUnit = 1): Vec3 {
  return [(max[0] - min[0]) * mmPerUnit, (max[1] - min[1]) * mmPerUnit, (max[2] - min[2]) * mmPerUnit];
}

/**
 * One unit for a set of lengths, picked from the largest: metres from 1 m up, millimetres below
 * (CAD convention: no centimetres). Digits from the largest too, so a triple lines up.
 */
export function unitFor(valuesMm: number[]): { unit: "m" | "mm"; per: number; digits: number } {
  const big = Math.max(0, ...valuesMm.filter(Number.isFinite).map(Math.abs));
  const unit = big >= 1000 ? "m" : "mm";
  const per = unit === "m" ? 1000 : 1;
  const v = big / per;
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : v >= 1 || v === 0 ? 2 : 3;
  return { unit, per, digits };
}

const fmt = (mm: number, u: { per: number; digits: number }) => (Number.isFinite(mm) ? group((mm / u.per).toFixed(u.digits)).replace(/^-/, "−") : "–");

/** Lengths in one unit, printed once: "14.5 × 5.5 × 6.1 m", "88.3 × 82.1 × 17.0 mm". */
export function formatLengths(valuesMm: number[], sep = " × "): string {
  const u = unitFor(valuesMm);
  return `${valuesMm.map((v) => fmt(v, u)).join(sep)} ${u.unit}`;
}

/** A single length by the same rule: "1.24 m", "−42.0 mm". */
export function formatLength(mm: number): string {
  return Number.isFinite(mm) ? formatLengths([mm]) : "–";
}

/** The bounding box size, X × Y × Z, one unit. */
export function formatBox(size: Vec3): string {
  return formatLengths(size);
}

/** A measurement's per-axis parts, one unit: "Δx 0.80 · Δy 0.86 · Δz 1.76 m". */
export function formatDeltas(m: Pick<Measurement, "dx" | "dy" | "dz">): string {
  const u = unitFor([m.dx, m.dy, m.dz]);
  return `Δx ${fmt(m.dx, u)} · Δy ${fmt(m.dy, u)} · Δz ${fmt(m.dz, u)} ${u.unit}`;
}

export type Axis = "x" | "y" | "z";
export const AXIS_INDEX: Record<Axis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

/**
 * Where a section plane at slider position t ∈ [0, 1] sits along an axis of the box, padded a
 * hair so t = 0 and t = 1 show the whole part rather than a sliver.
 */
export function sectionOffset(min: Vec3, max: Vec3, axis: Axis, t: number): number {
  const i = AXIS_INDEX[axis];
  const lo = min[i];
  const hi = max[i];
  const pad = (hi - lo) * 0.001 || 1e-6;
  const c = Math.min(1, Math.max(0, t));
  return lo - pad + (hi - lo + 2 * pad) * c;
}

/**
 * Camera distance that fits a sphere of `radius` in a perspective view with vertical field of
 * view `fovDeg` and the given aspect (width / height), with a little margin.
 */
export function fitDistance(radius: number, fovDeg: number, aspect: number, margin = 1.15): number {
  const vfov = (fovDeg * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * Math.max(aspect, 1e-3));
  const fov = Math.min(vfov, hfov);
  return (radius * margin) / Math.sin(fov / 2);
}

/** Unit view directions (camera position relative to the target), Y up. */
export const VIEWS = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  right: [1, 0, 0],
  left: [-1, 0, 0],
  iso: [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)],
} satisfies Record<string, Vec3>;
export type ViewName = keyof typeof VIEWS;

/** Grid step: a power of ten (×1, ×2 or ×5) giving roughly 10–25 lines across the model. */
export function gridStep(span: number): number {
  const raw = Math.max(span, 1e-6) / 12;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const k of [1, 2, 5, 10]) if (p * k >= raw) return p * k;
  return p * 10;
}
