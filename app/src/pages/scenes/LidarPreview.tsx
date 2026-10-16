import { useEffect, useState } from "react";
import { parseLidarCsv, type LidarBounds, type LidarData, type LidarRange } from "./lidar";

type State = { data?: LidarData; error?: string };
const PLOT = { left: 54, top: 20, width: 552, height: 260 };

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

function heightColor(z: number, range: LidarRange): string {
  return `hsl(${Math.round(220 - 200 * fraction(z, range))} 88% 57%)`;
}

function number(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000 || (abs > 0 && abs < 0.001)) return value.toExponential(2);
  return value.toFixed(abs < 100 ? 2 : 1).replace(/\.0+$/, "");
}

function PlanView({ data }: { data: LidarData }) {
  const bounds = data.bounds;
  if (!bounds) return <p role="status">No valid LiDAR points to preview; {data.invalidCount.toLocaleString()} invalid rows.</p>;
  const box = viewport(bounds);
  return <>
    <svg className="lidar-preview-plot" viewBox="0 0 660 324" role="img"
      aria-label="Recorded sensor-frame LiDAR XY plan view in metres; points colored by z height"
      style={{ display: "block", width: "100%", height: "auto", background: "#0b1828", borderRadius: 6 }}>
      <rect x={PLOT.left} y={PLOT.top} width={PLOT.width} height={PLOT.height} fill="#10243a" stroke="#52718d" />
      <g fillOpacity="0.78">
        {data.points.map((point, i) => <circle key={i}
          cx={box.left + fraction(point.x_m, bounds.x) * box.width}
          cy={box.top + (1 - fraction(point.y_m, bounds.y)) * box.height}
          r="1.4" fill={heightColor(point.z_m, bounds.z)} />)}
      </g>
      <text x="58" y="309" fill="#d9e8f5" fontSize="13">x (m) →</text>
      <text x="8" y="19" fill="#d9e8f5" fontSize="13">y (m) ↑</text>
    </svg>
    <p className="scene-note">Recorded sensor frame · XY plan view in metres, x increases right, y increases up.
      x: {number(bounds.x.min)} to {number(bounds.x.max)} m; y: {number(bounds.y.min)} to {number(bounds.y.max)} m.
      Height color (z): <span style={{ color: "hsl(220 88% 57%)" }}>low</span> {number(bounds.z.min)} m
      to <span style={{ color: "hsl(20 88% 57%)" }}>high</span> {number(bounds.z.max)} m.
    </p>
  </>;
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
      if (!ctl.signal.aborted) setState({ error: error instanceof Error ? error.message : "LiDAR CSV could not be parsed" });
    });
    return () => ctl.abort();
  }, [text]);
  return <div className="lidar-preview">
    {!state.data && !state.error && <p role="status">Parsing recorded LiDAR CSV…</p>}
    {state.error && <p role="alert">LiDAR preview unavailable: {state.error}</p>}
    {state.data && <>
      <p role="status">{state.data.validCount.toLocaleString()} valid points, {state.data.invalidCount.toLocaleString()} invalid rows;
        showing {state.data.points.length.toLocaleString()} sampled points (one per {state.data.sampleStride.toLocaleString()} valid {state.data.sampleStride === 1 ? "row" : "rows"}).
        {state.data.bounds && <> Capture time: {number(state.data.bounds.t.min)} to {number(state.data.bounds.t.max)} s.</>}
      </p>
      <PlanView data={state.data} />
      <p className="scene-note">{state.data.hasGroundLabel
        ? "Ground is a simulator-provided label, not a measured ground classification."
        : "No ground label supplied."} This is not a georeferenced map or an engineering-accuracy survey.</p>
    </>}
  </div>;
}
