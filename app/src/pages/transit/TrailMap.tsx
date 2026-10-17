// A shipment's route on a plain SVG plot (no tiles, no map library): a light latitude/longitude grid
// for scale and direction, the start and the site labelled in words, the GPS trail, the last fix with
// its heading, the site's geofence, north up, with a km scale bar.

import { fitView, km, mapPoints, type LatLon, type MapView, type ShipmentTracking } from "./model";

const W = 540;
const H = 300;
const NICE_KM = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];
const NICE_DEG = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10];

const pt = (v: MapView, p: LatLon) => `${v.x(p.lon).toFixed(1)},${v.y(p.lat).toFixed(1)}`;

function ScaleBar({ v }: { v: MapView }) {
  const target = W / 5 / v.pxPerKm;
  const k = NICE_KM.reduce((best, n) => (Math.abs(n - target) < Math.abs(best - target) ? n : best), NICE_KM[0]);
  const w = k * v.pxPerKm;
  return (
    <g className="tr-scale" transform={`translate(16 ${H - 16})`}>
      <path d={`M0 -4 V0 H${w.toFixed(1)} V-4`} />
      <text x={w / 2} y={-8} textAnchor="middle">{km(k)}</text>
    </g>
  );
}

/** Lines of latitude and longitude every "nice" step, labelled at the edges: where on Earth, and which way is which. */
function Graticule({ v }: { v: MapView }) {
  // Invert the view at the corners to find the lat/lon span on screen.
  const lonAt = (x: number) => {
    const a = v.x(0);
    const b = v.x(1);
    return (x - a) / (b - a);
  };
  const latAt = (y: number) => {
    const a = v.y(0);
    const b = v.y(1);
    return (y - a) / (b - a);
  };
  const [lon0, lon1] = [lonAt(0), lonAt(W)];
  const [lat1, lat0] = [latAt(0), latAt(H)];
  const span = Math.max(Math.abs(lon1 - lon0), Math.abs(lat1 - lat0));
  const step = NICE_DEG.find((d) => span / d <= 8) ?? 10;
  const lines = (from: number, to: number) => {
    const out: number[] = [];
    for (let x = Math.ceil(Math.min(from, to) / step) * step; x <= Math.max(from, to) && out.length < 20; x += step) out.push(Math.round(x / step) * step);
    return out;
  };
  const deg = (d: number, pos: string, neg: string) => `${Math.abs(Math.round(d * 100) / 100)}°${d >= 0 ? pos : neg}`;
  return (
    <g className="tr-grid" aria-hidden>
      {lines(lon0, lon1).map((lon) => (
        <g key={`x${lon}`}>
          <line x1={v.x(lon)} y1={0} x2={v.x(lon)} y2={H} />
          <text x={v.x(lon) + 3} y={12}>{deg(lon, "E", "W")}</text>
        </g>
      ))}
      {lines(lat0, lat1).filter((lat) => v.y(lat) > 22 && v.y(lat) < H - 4).map((lat) => (
        <g key={`y${lat}`}>
          <line x1={0} y1={v.y(lat)} x2={W} y2={v.y(lat)} />
          <text x={W - 4} y={v.y(lat) - 3} textAnchor="end">{deg(lat, "N", "S")}</text>
        </g>
      ))}
    </g>
  );
}

function Truck({ v, t }: { v: MapView; t: ShipmentTracking }) {
  const p = t.last_fix;
  if (!p) return null;
  const [x, y] = [v.x(p.lon), v.y(p.lat)];
  return (
    <g className="tr-last" transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
      <circle r={9} className="tr-last-halo" />
      <circle r={5} />
      {p.heading_deg != null && t.shipment.status === "in_transit" && <path d="M0 -15 L4 -8 L-4 -8 Z" transform={`rotate(${p.heading_deg})`} />}
    </g>
  );
}

/** A label above (or below) its point that stays inside the frame: centred, or anchored away from the nearer edge. */
function Label({ x, y, text, className, below }: { x: number; y: number; text: string; className: string; below?: boolean }) {
  const half = text.length * 3.6;
  const anchor = x - half < 8 ? "start" : x + half > W - 8 ? "end" : "middle";
  const ax = anchor === "start" ? Math.max(8, x - 8) : anchor === "end" ? Math.min(W - 8, x + 8) : x;
  const ay = below ? y + 22 : y - 18;
  return (
    <text className={className} x={ax} y={Math.max(16, Math.min(H - 30, ay))} textAnchor={anchor}>
      {text}
    </text>
  );
}

export interface TrailMapProps {
  t: ShipmentTracking;
  /** The site in words ("Middle East 01 site"). */
  destName: string;
  /** Where it set off, in words, when known ("Austin yard"); else "Start". */
  originName?: string | null;
  /** The route is a simulator's straight line, not GPS on a road. */
  simulatedRoute?: boolean;
}

export function TrailMap({ t, destName, originName, simulatedRoute }: TrailMapProps) {
  const m = mapPoints(t);
  const geofenceKm = (t.shipment.geofence_m || 0) / 1000;
  const all = [m.origin, ...m.trail, m.last, m.dest].filter((p): p is LatLon => !!p);
  const v = fitView(all, W, H, 44, m.dest ? { at: m.dest, km: geofenceKm } : undefined);
  if (!v) return <p className="tr-quiet">No position to draw yet: no start point, no GPS fix and no site location.</p>;
  const from = m.last ?? m.origin;
  const start = originName || "Start";
  const label = `Map of the route from ${start} to ${destName}: ${m.trail.length} GPS points${m.dest ? "" : "; the site has no location"}`;
  return (
    <figure className="tr-map">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="xMidYMid meet">
        <rect className="tr-map-bg" x={0} y={0} width={W} height={H} rx={8} />
        <Graticule v={v} />
        {m.dest && geofenceKm > 0 && <circle className="tr-fence" cx={v.x(m.dest.lon)} cy={v.y(m.dest.lat)} r={Math.max(3, geofenceKm * v.pxPerKm)} />}
        {from && m.dest && t.shipment.status !== "arrived" && <line className="tr-togo" x1={v.x(from.lon)} y1={v.y(from.lat)} x2={v.x(m.dest.lon)} y2={v.y(m.dest.lat)} />}
        {m.trail.length > 1 && <polyline className="tr-trail" points={m.trail.map((p) => pt(v, p)).join(" ")} />}
        {m.trail.length <= 200 && m.trail.map((p) => <circle key={p.occurred_at} className="tr-fix" cx={v.x(p.lon)} cy={v.y(p.lat)} r={1.6} />)}
        {m.origin && (
          <>
            <rect className="tr-origin" x={v.x(m.origin.lon) - 5} y={v.y(m.origin.lat) - 5} width={10} height={10} rx={2} />
            <Label className="tr-place" x={v.x(m.origin.lon)} y={v.y(m.origin.lat)} text={start} below />
          </>
        )}
        {m.dest && (
          <>
            <g className="tr-dest" transform={`translate(${v.x(m.dest.lon).toFixed(1)} ${v.y(m.dest.lat).toFixed(1)})`}>
              <path d="M0 0 L-6 -11 A7 7 0 1 1 6 -11 Z" />
            </g>
            <Label className="tr-place" x={v.x(m.dest.lon)} y={v.y(m.dest.lat) - 4} text={destName} />
          </>
        )}
        <Truck v={v} t={t} />
        <text className="tr-north" x={W - 14} y={H - 14} textAnchor="end">N ↑</text>
        <ScaleBar v={v} />
      </svg>
      <figcaption className="tr-legend">
        <span><i className="tr-key origin" /> {start}</span>
        <span><i className="tr-key trail" /> GPS track ({m.trail.length.toLocaleString("en-US")}{m.trail.length < t.fix_count ? ` of ${t.fix_count.toLocaleString("en-US")}` : ""} points)</span>
        {m.last && <span><i className="tr-key last" /> Last seen</span>}
        <span><i className="tr-key dest" /> {destName}{geofenceKm > 0 ? ` (${geofenceKm < 1 ? `${Math.round(geofenceKm * 1000)} m` : km(geofenceKm)} fence)` : ""}</span>
        {t.shipment.status !== "arrived" && from && m.dest && <span><i className="tr-key togo" /> Still to go (straight line)</span>}
        <span className="tr-legend-note">{simulatedRoute ? "Simulated route: a straight line, not the road taken." : "Lines join GPS points; they are not the road taken."}</span>
      </figcaption>
    </figure>
  );
}
