// A shipment's trail on a plain SVG plot (no tiles, no map library): origin, the GPS trail, the
// last fix with its heading, the destination and its geofence, north up, with a km scale bar.

import { fitView, km, mapPoints, type LatLon, type MapView, type ShipmentTracking } from "./model";

const W = 640;
const H = 360;
const NICE_KM = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];

const pt = (v: MapView, p: LatLon) => `${v.x(p.lon).toFixed(1)},${v.y(p.lat).toFixed(1)}`;

function ScaleBar({ v }: { v: MapView }) {
  const target = (W / 5) / v.pxPerKm;
  const k = NICE_KM.reduce((best, n) => (Math.abs(n - target) < Math.abs(best - target) ? n : best), NICE_KM[0]);
  const w = k * v.pxPerKm;
  return (
    <g className="tr-scale" transform={`translate(16 ${H - 18})`}>
      <path d={`M0 -4 V0 H${w.toFixed(1)} V-4`} />
      <text x={w / 2} y={-7} textAnchor="middle">{km(k)}</text>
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
      {p.heading_deg != null && <path d="M0 -15 L4 -8 L-4 -8 Z" transform={`rotate(${p.heading_deg})`} />}
    </g>
  );
}

export function TrailMap({ t }: { t: ShipmentTracking }) {
  const m = mapPoints(t);
  const geofenceKm = (t.shipment.geofence_m || 0) / 1000;
  const all = [m.origin, ...m.trail, m.last, m.dest].filter((p): p is LatLon => !!p);
  const v = fitView(all, W, H, 28, m.dest ? { at: m.dest, km: geofenceKm } : undefined);
  if (!v) return <p className="ent-empty">No position to draw: no origin, no GPS fix and no destination coordinates yet.</p>;
  const from = m.last ?? m.origin;
  const label = `Map: ${m.trail.length} fixes${m.dest ? `, destination ${t.destination?.code}` : ", destination has no coordinates"}`;
  return (
    <figure className="tr-map">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="xMidYMid meet">
        <rect className="tr-map-bg" x={0} y={0} width={W} height={H} rx={8} />
        {m.dest && geofenceKm > 0 && <circle className="tr-fence" cx={v.x(m.dest.lon)} cy={v.y(m.dest.lat)} r={Math.max(3, geofenceKm * v.pxPerKm)} />}
        {from && m.dest && t.shipment.status !== "arrived" && <line className="tr-togo" x1={v.x(from.lon)} y1={v.y(from.lat)} x2={v.x(m.dest.lon)} y2={v.y(m.dest.lat)} />}
        {m.trail.length > 1 && <polyline className="tr-trail" points={m.trail.map((p) => pt(v, p)).join(" ")} />}
        {m.trail.map((p) => <circle key={p.occurred_at} className="tr-fix" cx={v.x(p.lon)} cy={v.y(p.lat)} r={1.6} />)}
        {m.origin && <rect className="tr-origin" x={v.x(m.origin.lon) - 5} y={v.y(m.origin.lat) - 5} width={10} height={10} rx={2} />}
        {m.dest && (
          <g className="tr-dest" transform={`translate(${v.x(m.dest.lon).toFixed(1)} ${v.y(m.dest.lat).toFixed(1)})`}>
            <path d="M0 0 L-6 -11 A7 7 0 1 1 6 -11 Z" />
            <text x={10} y={-8}>{t.destination?.code}</text>
          </g>
        )}
        <Truck v={v} t={t} />
        <text className="tr-north" x={W - 18} y={22} textAnchor="middle">N ↑</text>
        <ScaleBar v={v} />
      </svg>
      <figcaption className="tr-legend muted">
        <span><i className="tr-key origin" /> Origin</span>
        <span><i className="tr-key trail" /> GPS trail ({m.trail.length} of {t.fix_count} fixes)</span>
        <span><i className="tr-key last" /> Last fix</span>
        <span><i className="tr-key dest" /> Destination{geofenceKm > 0 ? ` · ${km(geofenceKm)} geofence` : ""}</span>
        <span><i className="tr-key togo" /> Straight line to go</span>
        <span>Straight lines on a flat projection; not a road map.</span>
      </figcaption>
    </figure>
  );
}
