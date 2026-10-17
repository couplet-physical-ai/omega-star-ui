import { useEffect, useState } from "react";
import { parseLidarCsv, type LidarBounds, type LidarData, type LidarRange } from "./lidar";
import { runLength } from "./words";

type State = { data?: LidarData; error?: string };
const PLOT = { left: 56, top: 14, width: 584, height: 360 };

function span(range: LidarRange): number {
  const difference = range.max - range.min;
  return Number.isFinite(difference) ? difference : range.max / 2 - range.min / 2;
}

function fraction(value: number, range: LidarRange): number {
  const size = span(range);
  if (size === 0) return 0.5;
  const numerator = Number.isFinite(range.max - range.min) ? value - range.min : value / 2 - range.min / 2;
  return Math.max(0, Math.min(1, numerator / size));
}

function viewport(bounds: LidarBounds) {
  const dx = span(bounds.x), dy = span(bounds.y);
  const ratio = dx / dy;
  const width = !dy || ratio >= PLOT.width / PLOT.height ? PLOT.width : PLOT.height * ratio;
  const height = !dx || ratio < PLOT.width / PLOT.height ? PLOT.height : PLOT.width / ratio;
  return { left: PLOT.left + (PLOT.width - width) / 2, top: PLOT.top + (PLOT.height - height) / 2, width, height };
}

/** Viridis from 30 % up: perceptually even, colour-blind safe, and ≥ 3:1 against the dark scan surface. */
const VIRIDIS = ["#31688e", "#2a788e", "#23888e", "#1f988b", "#22a884", "#35b779", "#54c568", "#7ad151", "#a5db36", "#d2e21b", "#fde725"];
export const HEIGHT_GRADIENT = `linear-gradient(90deg, ${VIRIDIS.join(", ")})`;

function heightColor(z: number, range: LidarRange): string {
  const f = fraction(z, range) * (VIRIDIS.length - 1);
  return VIRIDIS[Math.round(f)];
}

/** The 2nd–98th percentile of heights, so a few tall points don't flatten everything else to one colour. */
export function heightDomain(points: { z_m: number }[], full: LidarRange): LidarRange & { clipped: boolean } {
  const z = points.map((p) => p.z_m).filter(Number.isFinite).sort((a, b) => a - b);
  if (z.length < 20) return { ...full, clipped: false };
  const min = z[Math.floor(z.length * 0.02)], max = z[Math.ceil(z.length * 0.98) - 1];
  return max > min ? { min, max, clipped: min > full.min || max < full.max } : { ...full, clipped: false };
}

function number(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000 || (abs > 0 && abs < 0.001)) return value.toExponential(2);
  return value.toFixed(abs < 100 ? 2 : 1).replace(/\.?0+$/, "").replace(/^-?$/, "0");
}

/** A round step (1, 2 or 5 × 10ⁿ) giving about `count` ticks over `size`. */
export function niceStep(size: number, count = 5): number {
  if (!(size > 0) || !Number.isFinite(size)) return 1;
  const raw = size / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

function ticks(range: LidarRange): number[] {
  const step = niceStep(span(range));
  const out: number[] = [];
  for (let v = Math.ceil(range.min / step) * step; v <= range.max + step * 1e-9 && out.length < 12; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

function Axes({ bounds, box }: { bounds: LidarBounds; box: ReturnType<typeof viewport> }) {
  const bottom = box.top + box.height;
  return <g className="lidar-axes" fontSize="11">
    {ticks(bounds.x).map((v) => {
      const x = box.left + fraction(v, bounds.x) * box.width;
      return <g key={`x${v}`}><line x1={x} x2={x} y1={bottom} y2={bottom + 4} /><text x={x} y={bottom + 16} textAnchor="middle">{number(v)}</text></g>;
    })}
    {ticks(bounds.y).map((v) => {
      const y = box.top + (1 - fraction(v, bounds.y)) * box.height;
      return <g key={`y${v}`}><line x1={box.left - 4} x2={box.left} y1={y} y2={y} /><text x={box.left - 7} y={y + 4} textAnchor="end">{number(v)}</text></g>;
    })}
    <text x={box.left + box.width} y={bottom + 30} textAnchor="end">x (m) →</text>
    <text x={8} y={box.top + 4}>y (m)</text>
  </g>;
}

function ScaleBar({ bounds, box }: { bounds: LidarBounds; box: ReturnType<typeof viewport> }) {
  const dx = span(bounds.x);
  if (!(dx > 0)) return null;
  const metres = niceStep(dx, 4);
  const px = (metres / dx) * box.width;
  const x = box.left + box.width - px - 10, y = box.top + box.height - 12;
  return <g className="lidar-scale" aria-hidden>
    <rect x={x - 6} y={y - 16} width={px + 12} height={24} rx={4} />
    <line x1={x} x2={x + px} y1={y} y2={y} strokeWidth="2" />
    <line x1={x} x2={x} y1={y - 4} y2={y + 4} /><line x1={x + px} x2={x + px} y1={y - 4} y2={y + 4} />
    <text x={x + px / 2} y={y - 5} textAnchor="middle" fontSize="11">{number(metres)} m</text>
  </g>;
}

function PlanView({ data }: { data: LidarData }) {
  const bounds = data.bounds;
  if (!bounds) return <p role="status">No readable points to draw ({data.invalidCount.toLocaleString("en-US")} unreadable rows).</p>;
  const box = viewport(bounds);
  const z = heightDomain(data.points, bounds.z);
  return <>
    <svg className="lidar-plot" viewBox="0 0 660 420" role="img"
      aria-label={`3D scan seen from above, in metres: x ${number(bounds.x.min)} to ${number(bounds.x.max)}, y ${number(bounds.y.min)} to ${number(bounds.y.max)}; colour shows height`}>
      <rect className="lidar-frame" x={box.left} y={box.top} width={box.width} height={box.height} />
      <g fillOpacity="0.85">
        {data.points.map((point, i) => <circle key={i}
          cx={box.left + fraction(point.x_m, bounds.x) * box.width}
          cy={box.top + (1 - fraction(point.y_m, bounds.y)) * box.height}
          r="1.5" fill={heightColor(point.z_m, z)} />)}
      </g>
      <Axes bounds={bounds} box={box} />
      <ScaleBar bounds={bounds} box={box} />
    </svg>
    <div className="lidar-legend">
      <span>Height</span>
      <span className="lidar-legend-min">{z.clipped && z.min > bounds.z.min ? "≤ " : ""}{number(z.min)} m</span>
      <span className="lidar-legend-bar" style={{ background: HEIGHT_GRADIENT }} aria-hidden />
      <span>{z.clipped && z.max < bounds.z.max ? "≥ " : ""}{number(z.max)} m</span>
      {z.clipped && <span className="muted">(full range {number(bounds.z.min)} to {number(bounds.z.max)} m)</span>}
    </div>
  </>;
}

/** "607,438 points (showing 1 in 256) · 1 min 52 s". */
function summary(d: LidarData): string {
  const n = `${d.validCount.toLocaleString("en-US")} points`;
  const sample = d.sampleStride > 1 ? ` (showing 1 in ${d.sampleStride.toLocaleString("en-US")})` : "";
  const bad = d.invalidCount ? ` · ${d.invalidCount.toLocaleString("en-US")} unreadable rows skipped` : "";
  const t = d.bounds ? runLength(span(d.bounds.t)) : "";
  return `${n}${sample}${bad}${t ? ` · ${t}` : ""}`;
}

/** Preview verified CSV text only; fetching, authentication and sensor-frame metadata stay with the parent. */
export function LidarPreview({ text }: { text: string }) {
  const [state, setState] = useState<State>({});
  useEffect(() => {
    const ctl = new AbortController();
    setState({});
    void parseLidarCsv(text, ctl.signal).then((data) => {
      if (!ctl.signal.aborted) setState({ data });
    }).catch((error: unknown) => {
      if (!ctl.signal.aborted) setState({ error: error instanceof Error ? error.message : "the file isn't a readable scan" });
    });
    return () => ctl.abort();
  }, [text]);
  return <div className="lidar-preview">
    {!state.data && !state.error && <p role="status" className="muted">Reading the scan…</p>}
    {state.error && <p role="alert" className="scene-warning">Couldn't draw this scan: {state.error}</p>}
    {state.data && <>
      <p role="status" className="lidar-count">{summary(state.data)}</p>
      <PlanView data={state.data} />
      <p className="scene-note">Seen from above in the scan's own frame (metres), not a map.{" "}
        {state.data.hasGroundLabel ? "Ground is a simulator label, not a measured classification." : ""}</p>
    </>}
  </div>;
}
