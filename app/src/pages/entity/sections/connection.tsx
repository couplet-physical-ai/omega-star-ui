// The cable run page: "PCU → Hive 1 power cable" with where it is, its length and how we know it, its
// two ends in words, where it is in planned → pulled → connected → tested, and its route as a small
// drawing. Pulls, terminations and tests are recorded in Wiring & cables, so the next step opens it there.

import { mirror, type Row } from "../../../omega/data";
import { Status, statusWord, type Fact } from "../../../ui/human";
import { fmtLength, type RawConnection } from "../../wiring/data";
import { EntityChip, Section } from "../parts";
import { classWord, nextRunStep, runWords } from "../records/cable";
import { BlobFile } from "../records/File";
import { inChangeWatch, inWiring } from "../records/links";
import { Badge } from "../../../ui/flow";
import { connectionLife } from "../records/life";
import { nbspPosition, siteTitle } from "../records/text";
import type { TypeModule } from "./types";

type Conn = RawConnection & Row;

const siteName = (id: string) => siteTitle((mirror.row("sites", id) as { name?: string } | null)?.name);

/** "8.1 m DC power run from PCU to Hive 4; pulled." */
export function connLede(c: Pick<Conn, "length_m" | "cable_class" | "status">, w: { from: string; to: string }): string {
  const len = Number.isFinite(c.length_m) && c.length_m > 0 ? `${fmtLength(c.length_m)} ` : "";
  const what = `${len}${classWord(c.cable_class)} run`;
  const ends = w.from && w.to ? ` from ${w.from} to ${w.to}` : "";
  const state = c.status === "planned" ? "planned, not pulled yet" : statusWord("connection", c.status).label.toLowerCase().replace(/^cable /, "");
  const lead = what.charAt(0).toUpperCase() + what.slice(1);
  return `${lead}${ends}${state ? `; ${state}` : ""}.`;
}

// ---------- route ----------

type Pt = [number, number];
const isPt = (p: unknown): p is Pt => Array.isArray(p) && p.length >= 2 && p.every((n, i) => i > 1 || Number.isFinite(n));

/** The route's waypoints scaled into a 320 × 120 box (y up in the site frame, down on screen). */
export function routePath(route: unknown): { points: Pt[]; label: string } | null {
  const r = (route && typeof route === "object" ? route : {}) as Record<string, unknown>;
  const pts = (Array.isArray(r.waypoints) ? r.waypoints : []).filter(isPt) as Pt[];
  if (pts.length < 2) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const k = Math.min(300 / (Math.max(...xs) - x0 || 1), 100 / (Math.max(...ys) - y0 || 1));
  const points = pts.map(([x, y]) => [10 + (x - x0) * k, 110 - (y - y0) * k] as Pt);
  const label = typeof r.trench === "string" ? `In trench ${r.trench}` : typeof r.kind === "string" ? `${r.kind.charAt(0).toUpperCase()}${r.kind.slice(1)} route` : "Route";
  return { points, label };
}

function Route({ route, from, to }: { route: unknown; from: string; to: string }) {
  const p = routePath(route);
  if (!p) return null;
  const [a, b] = [p.points[0], p.points[p.points.length - 1]];
  return (
    <Section title="Route" id="route" badges={<Badge plain>{p.label}</Badge>}>
      <svg className="rec-route" viewBox="0 0 320 120" role="img" aria-label={`${p.label}, from ${from || "start"} to ${to || "end"}`}>
        <polyline points={p.points.map((q) => q.join(",")).join(" ")} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <circle cx={a[0]} cy={a[1]} r="4" fill="currentColor" />
        <circle cx={b[0]} cy={b[1]} r="4" fill="var(--panel)" stroke="currentColor" strokeWidth="2" />
      </svg>
      <details className="rec-raw">
        <summary>Show the route data</summary>
        <pre>{JSON.stringify(route, null, 2)}</pre>
      </details>
    </Section>
  );
}

// ---------- the page ----------

function ConnectionSections({ row }: { row: Conn }) {
  const w = runWords(row);
  return (
    <>
      {row.test_blob_id && (
        <Section title="Evidence" id="test" badges={<Badge plain tone="good">Test record</Badge>}>
          <BlobFile blobId={row.test_blob_id} />
        </Section>
      )}
      <Route route={row.route} from={w.from} to={w.to} />
    </>
  );
}

/** "PCU → Hive 4 · 8.1 m" (the run's two ends and its length). */
export function connNowText(c: Pick<Conn, "length_m">, w: { from: string; to: string }): string {
  const len = Number.isFinite(c.length_m) && c.length_m > 0 ? fmtLength(c.length_m) : "";
  const ends = w.from && w.to ? `${w.from} → ${w.to}` : w.from || w.to || "Ends not recorded";
  return len ? `${ends} · ${len}` : ends;
}

function connFacts(c: Conn): Fact[] {
  const w = runWords(c);
  const len = Number.isFinite(c.length_m) && c.length_m > 0 ? fmtLength(c.length_m) : null;
  return [
    { key: "from_functional_location_id", label: "From", value: w.from ? `${w.from}${c.from_port && !/^(in|out|tap)$/.test(c.from_port) ? ` · port ${c.from_port}` : ""}` : null, tier: "core" },
    { key: "to_functional_location_id", label: "To", value: w.to ? `${w.to}${c.to_port && !/^(in|out)$/.test(c.to_port) ? ` · port ${c.to_port}` : ""}` : null, tier: "core" },
    { key: "length_m", label: "Length", value: len ? <>{len} <Status entity="connection" field="source_status" value={c.source_status} /></> : null, tier: "core" },
    { key: "cable_class", label: "Carries", value: classWord(c.cable_class) || null },
    { key: "place", label: "Where", value: <span className="rec-line"><EntityChip type="site" id={c.site_id} label={siteName(c.site_id) || undefined} />{nbspPosition(w.place)}</span>, tier: "core" },
    { key: "source_status", value: null },
    { key: "test_blob_id", value: null },
    { key: "route", value: null },
    { key: "code", label: "Run code", tier: "details", value: c.code || null },
  ];
}

function connStep(c: Conn) {
  const step = nextRunStep(c.status);
  const cw = { label: "Open in Activity", page: inChangeWatch("connection", c.id) };
  if (!step) return { label: "", more: [{ label: "Open in Wiring & cables", page: inWiring(c.site_id, c.id) }, cw] };
  return { label: `${step.verb} ${step.detail}`, detail: "Recorded in Wiring & cables.", page: inWiring(c.site_id, c.id), action: "Open wiring", more: [cw] };
}

export const module: TypeModule<Conn> = {
  Sections: ConnectionSections,
  life: (c) => connectionLife(c.status),
  now: (c) => ({ text: connNowText(c, runWords(c)), badge: c.status === "removed" ? { label: "Taken out", tone: "neutral" } : null }),
  tip: "A cable run is one cable between two points on a site: planned, pulled, connected at both ends, then tested.",
  title: (c) => runWords(c).title,
  lede: (c) => connLede(c, runWords(c)),
  keyFields: ["place", "from_functional_location_id", "to_functional_location_id", "length_m", "cable_part_id", "lot_id"],
  hiddenFields: ["scenario", "route", "test_blob_id", "source_status", "from_port", "to_port", "site_id"],
  facts: connFacts,
  nextStep: connStep,
};
