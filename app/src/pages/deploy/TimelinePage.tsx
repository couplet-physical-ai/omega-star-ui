import { useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from "react";
import { CalendarRange, LocateFixed } from "lucide-react";
import type { PageProps } from "../types";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { useOpsInput, useTuesdayStatus } from "../ops/data";
import {
  buildMarks,
  DAY,
  clusterMarks,
  layoutRow,
  localDay,
  markRange,
  prettyDay,
  scaleFor,
  siteRows,
  timeWindow,
  TYPE_LABEL,
  ZOOMS,
  type Mark,
  type Scale,
  type SiteRow,
  type Zoom,
} from "./timeline";
import "./TimelinePage.css";

const LANE = 26;
const LEFT = 196;
/** Tall enough for the site label: code, name, status. */
const ROW_MIN = 74;
const ZOOM_LABEL: Record<Zoom, string> = { month: "Month", quarter: "Quarter" };
const zoomOf = (z: string | undefined): Zoom => (ZOOMS.includes(z as Zoom) ? (z as Zoom) : "month");

export default function TimelinePage({ tab, setParams, open }: PageProps) {
  const zoom = zoomOf(tab.page.params?.zoom);
  const sample = useOsGate().state === "skipped";
  const scroller = useRef<HTMLDivElement>(null);
  const setZoom = (z: Zoom) => setParams({ zoom: z });
  return (
    <div className="page tl">
      <div className="toolbar">
        <CalendarRange size={16} className="tl-ico" />
        <span className="title">Deployment timeline</span>
        <div className="tl-seg" role="group" aria-label="Zoom">
          {ZOOMS.map((z) => (
            <button key={z} className={z === zoom ? "btn ghost on" : "btn ghost"} aria-pressed={z === zoom} onClick={() => setZoom(z)}>
              {ZOOM_LABEL[z]}
            </button>
          ))}
        </div>
        <button className="btn ghost" title="Scroll to today (T)" onClick={() => scroller.current?.dispatchEvent(new CustomEvent("tl-today"))}>
          <LocateFixed /> Today
        </button>
        <div className="spacer" />
        <Legend />
        {sample && <span className="pill accent">Sample data</span>}
      </div>
      <SignInGate skeleton={<GateSkeleton rows={8} />}>
        <Body zoom={zoom} sample={sample} open={open} scroller={scroller} setZoom={setZoom} />
      </SignInGate>
    </div>
  );
}

function Legend() {
  return (
    <div className="tl-legend muted" aria-label="Legend">
      <span><i className="tl-key fact" /> Recorded</span>
      <span><i className="tl-key plan" /> Planned in Tuesday</span>
      <span><i className="tl-key overdue" /> Overdue</span>
      <span><i className="tl-key now" /> Today</span>
    </div>
  );
}

interface BodyProps {
  zoom: Zoom;
  sample: boolean;
  open: PageProps["open"];
  scroller: React.RefObject<HTMLDivElement | null>;
  setZoom(z: Zoom): void;
}

function Body({ zoom, sample, open, scroller, setZoom }: BodyProps) {
  const input = useOpsInput(sample);
  const tuesday = useTuesdayStatus(!sample);
  const today = localDay();
  const built = useMemo(() => buildMarks(input, today), [input, today]);
  const rows = useMemo(() => siteRows(input.sites, built.marks), [input.sites, built.marks]);
  const scale = useMemo(() => scaleFor(timeWindow(built.marks, today, zoom), zoom), [built.marks, today, zoom]);
  const go = (m: Mark) => m.open && open(m.open);
  return (
    <div className="tl-body">
      {sample && <div className="tl-banner" role="note">Sample data: these sites and dates are made up. Sign in to see real deployments and Tuesday plans.</div>}
      <Summary rows={rows} undated={built.undated.length} tuesdayOff={!sample && !tuesday?.enabled} />
      {rows.length === 0 ? (
        <div className="empty tl-empty">
          <h2>No sites yet</h2>
          <p>Sites appear here with their commissionings, installs and EMS go-live once they are recorded in Omegastar.</p>
        </div>
      ) : (
        <Chart rows={rows} scale={scale} today={today} onPick={go} scroller={scroller} setZoom={setZoom} />
      )}
      <EventTable rows={rows} onPick={go} />
    </div>
  );
}

function Summary({ rows, undated, tuesdayOff }: { rows: SiteRow[]; undated: number; tuesdayOff: boolean }) {
  const marks = rows.flatMap((r) => r.marks);
  const plans = marks.filter((m) => m.plan).length;
  const overdue = rows.reduce((n, r) => n + r.overdue, 0);
  return (
    <div className="tl-summary">
      <span><b className="num">{rows.length}</b> {rows.length === 1 ? "site" : "sites"}</span>
      <span><b className="num">{marks.length - plans}</b> recorded</span>
      <span><b className="num">{plans}</b> planned</span>
      <span className={overdue ? "bad" : ""}><b className="num">{overdue}</b> overdue</span>
      {undated > 0 && <span className="muted">{undated} planned {undated === 1 ? "item has" : "items have"} no date yet</span>}
      {tuesdayOff && <span className="muted tl-note">Tuesday not connected: planned items appear once the server links them</span>}
    </div>
  );
}

interface ChartProps {
  rows: SiteRow[];
  scale: Scale;
  today: number;
  onPick(m: Mark): void;
  scroller: React.RefObject<HTMLDivElement | null>;
  setZoom(z: Zoom): void;
}

const PAN_KEYS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

function usePan(scroller: ChartProps["scroller"], todayX: number, setZoom: (z: Zoom) => void) {
  const toToday = () => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, LEFT + todayX - el.clientWidth * 0.35);
  };
  useEffect(() => {
    toToday();
    const el = scroller.current;
    el?.addEventListener("tl-today", toToday);
    return () => el?.removeEventListener("tl-today", toToday);
  }, [todayX]);
  return (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = PAN_KEYS[e.key];
    const el = e.currentTarget;
    if (dir) el.scrollLeft += dir * (e.shiftKey ? el.clientWidth * 0.8 : 120);
    else if (e.key === "t" || e.key === "Home") toToday();
    else if (e.key === "+" || e.key === "=") setZoom("month");
    else if (e.key === "-") setZoom("quarter");
    else return;
    e.preventDefault();
  };
}

function Chart({ rows, scale, today, onPick, scroller, setZoom }: ChartProps) {
  const todayX = scale.x(today) + 0.5 * (scale.x(today + DAY) - scale.x(today));
  const onKey = usePan(scroller, todayX, setZoom);
  return (
    <section className="card tl-chart">
      <div className="tl-scroll" ref={scroller} tabIndex={0} role="region" aria-label="Timeline: arrow keys pan, T jumps to today, + and − zoom" onKeyDown={onKey}>
        <div className="tl-canvas" style={{ width: LEFT + scale.width + 24 }}>
          <Axis scale={scale} />
          <div className="tl-rows">
            <Grid scale={scale} />
            <div className="tl-now" style={{ left: LEFT + todayX }} title={`Today, ${prettyDay(today)}`} />
            {rows.map((r) => (
              <Row key={r.site.id} row={r} scale={scale} onPick={onPick} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Axis({ scale }: { scale: Scale }) {
  return (
    <div className="tl-axis">
      <div className="tl-corner">Site</div>
      {scale.ticks
        .filter((t) => !t.minor)
        .map((t) => (
          <div key={t.key} className="tl-tick" style={{ left: LEFT + t.x, width: t.w }}>
            <span>{t.label}</span>
            {t.sub && <small>{t.sub}</small>}
          </div>
        ))}
    </div>
  );
}

function Grid({ scale }: { scale: Scale }) {
  return (
    <>
      {scale.ticks.map((t) => (
        <div key={t.key} className={t.minor ? "tl-grid minor" : "tl-grid"} style={{ left: LEFT + t.x }} />
      ))}
    </>
  );
}

function Row({ row, scale, onPick }: { row: SiteRow; scale: Scale; onPick(m: Mark): void }) {
  const { placed, lanes } = useMemo(() => layoutRow(clusterMarks(row.marks), scale), [row.marks, scale]);
  const s = row.site;
  return (
    <div className="tl-row" style={{ height: Math.max(ROW_MIN, lanes * LANE + 14) }}>
      <div className="tl-site">
        <span className="mono">{s.code}</span>
        <span className="muted tl-site-name">{s.name}</span>
        <span className="tl-site-meta muted">
          <span className="tl-cap">{s.status}</span>
          {row.overdue > 0 && <span className="tl-overdue">{row.overdue} overdue</span>}
        </span>
      </div>
      {placed.length === 0 && <div className="tl-none muted" style={{ left: LEFT + 12 }}>Nothing recorded or planned yet</div>}
      {placed.map((p) => (
        <MarkButton key={p.m.id} p={p} onPick={onPick} />
      ))}
    </div>
  );
}

function markTitle(m: Mark): string {
  const who = m.owner ? ` · ${m.owner}` : "";
  return `${m.title} · ${markRange(m)} · ${TYPE_LABEL[m.type]} · ${m.status}${who}`;
}

function MarkButton({ p, onPick }: { p: ReturnType<typeof layoutRow>["placed"][number]; onPick(m: Mark): void }) {
  const m = p.m;
  const cls = `tl-mark ${m.type} ${m.state} ${m.plan ? "plan" : "fact"} ${p.range ? "range" : "point"}${m.count ? " group" : ""}`;
  const style = { left: LEFT + (p.range ? p.x0 : p.x0 - 6), top: 7 + p.lane * LANE, "--w": `${p.x1 - p.x0}px` } as CSSProperties;
  return (
    <button className={cls} style={style} title={markTitle(m)} aria-label={markTitle(m)} disabled={!m.open && !m.count} onClick={() => onPick(m)}>
      {p.range ? <span className="tl-bar" /> : <span className="tl-dot" />}
      <span className="tl-label">{m.title}</span>
    </button>
  );
}

const TABLE_CAP = 300;

function EventTable({ rows, onPick }: { rows: SiteRow[]; onPick(m: Mark): void }) {
  const all = useMemo(() => rows.flatMap((r) => r.marks.map((m) => ({ m, site: r.site }))).sort((a, b) => a.m.start - b.m.start), [rows]);
  if (!all.length) return null;
  return (
    <>
      <h2 className="tl-h2">All events</h2>
      <div className="card tl-tablecard">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Site</th>
              <th>Event</th>
              <th>Kind</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {all.slice(0, TABLE_CAP).map(({ m, site }) => (
              <tr key={m.id} data-testid="tl-row" className={m.open ? "link" : undefined} onClick={() => onPick(m)}>
                <td className="mono tl-date">{markRange(m)}</td>
                <td className="mono">{site.code}</td>
                <td>{m.title}</td>
                <td className="muted">{TYPE_LABEL[m.type]}</td>
                <td>
                  <span className={`pill tl-pill ${m.state}`}>{m.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
