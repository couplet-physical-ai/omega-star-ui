// Small pieces the EMS page shares: state words (a dot and coloured text, nothing else), quiet lines, the
// freshness line, a fact grid, and the static 24 h charts with their hourly table.

import { useEffect, useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import type { OsError } from "../../omega/data";
import {
  agoText, coverageText, DASH, hourText, kwText, lastHour, linePath, niceCeil, plotPoints, raisedTitle, sinceText, socText, sourceProblems,
  type EmsReading, type EmsSources, type PlotBox, type Tone,
} from "./model";

/** Re-renders every `ms` while shown, so "20 s ago" stays true; nothing moves on screen for it. */
export function useNow(active: boolean, ms = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}

/** A state as a small dot and the word in its colour: no pill, no box, no border. */
export function State({ tone, children, title, dot = true }: { tone: Tone; children: ReactNode; title?: string; dot?: boolean }) {
  return (
    <span className={`ems-state t-${tone}`} title={title}>
      {dot && <span className="ems-dot" aria-hidden />}
      {children}
    </span>
  );
}

/** One muted line: loading, empty, or a calm "not set up"; `tip` says why on hover. */
export function Quiet({ children, title, tip }: { children: ReactNode; title?: string; tip?: string }) {
  return (
    <div className="ems-quiet" role="status" title={tip}>
      {title && <b className="ems-quiet-title">{title}</b>}
      <span>{children}</span>
    </div>
  );
}

/** "since 10:42" in muted text, the full time and where it came from on hover; nothing when it isn't known. */
export function Since({ at, now, source, after }: { at: string | null | undefined; now: number; source?: string | null; after?: string | null }) {
  const text = sinceText(at, now);
  if (!text) return null;
  return (
    <span className="ems-since" title={raisedTitle(at, source, after)}>
      {text}
    </span>
  );
}

/** A problem in words with a small warning glyph; text colour only. */
export function Warn({ children }: { children: ReactNode }) {
  return (
    <span className="ems-warn">
      <TriangleAlert size={13} aria-hidden />
      <span>{children}</span>
    </span>
  );
}

/** "Fetched 20 s ago from cloud-EMS", then any stale or failed source, then a failed refresh. */
export function Freshness({ sources, error, now }: { sources: EmsSources; error: OsError | null; now: number }) {
  const at = sources.fleet.fetched_at;
  const problems = sourceProblems(sources);
  return (
    <p className="ems-fresh" aria-label="Freshness">
      <span title={at ? new Date(at).toLocaleString() : undefined}>Fetched {agoText(at, now) || "at an unknown time"} from cloud-EMS</span>
      {problems.map((p) => (
        <Warn key={p.source}>
          {p.source}: {p.text}
        </Warn>
      ))}
      {error && <Warn>Couldn't refresh ({error.message}): showing the last answer</Warn>}
    </p>
  );
}

export interface FactRow {
  label: string;
  value: ReactNode;
  title?: string;
}

/** Label over value, in the kit's fact grid; empty values show as "—". */
export function FactGrid({ facts, label }: { facts: FactRow[]; label?: string }) {
  return (
    <dl className="h-facts-grid ems-facts" aria-label={label}>
      {facts.map((f) => (
        <div key={f.label} className="h-fact">
          <dt title={f.title}>{f.label}</dt>
          <dd>{f.value === null || f.value === undefined || f.value === "" ? DASH : f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------- the last 24 hours ----------

const W = 320;
const H = 72;

interface Series {
  key: string;
  label: string;
  pick(r: EmsReading): number | null;
}

function Plot({ title, series, box, axis, rs, now }: { title: string; series: Series[]; box: PlotBox; axis: [string, string]; rs: EmsReading[]; now: number }) {
  const start = box.end - 23 * 3_600_000;
  const summary = series.map((s) => `${s.label}: ${rangeWords(rs.map(s.pick))}`).join("; ");
  return (
    <figure className="ems-plot">
      <figcaption className="ems-plot-head">
        <span>{title}</span>
        {series.length > 1 && (
          <span className="ems-keys">
            {series.map((s) => (
              <span key={s.key} className={`ems-key s-${s.key}`}>
                <svg width="18" height="6" aria-hidden>
                  <line x1="1" x2="17" y1="3" y2="3" />
                </svg>
                {s.label}
                {!rs.some((r) => typeof s.pick(r) === "number") && " (not reported)"}
              </span>
            ))}
          </span>
        )}
      </figcaption>
      <div className="ems-plot-body">
        <div className="ems-axis" aria-hidden>
          <span>{axis[0]}</span>
          <span>{axis[1]}</span>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${title}, hourly means over the last 24 hours. ${summary}`}>
          <line className="ems-base" x1="0" x2={W} y1={H} y2={H} vectorEffect="non-scaling-stroke" />
          <line className="ems-base" x1="0" x2={W} y1="0" y2="0" vectorEffect="non-scaling-stroke" />
          {series.map((s) => (
            <path key={s.key} className={`ems-line s-${s.key}`} d={linePath(plotPoints(rs, s.pick, box))} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        <span />
        <div className="ems-xaxis" aria-hidden>
          <span>{hourText(new Date(start).toISOString(), now)}</span>
          <span>{hourText(new Date(box.end).toISOString(), now)}</span>
        </div>
      </div>
    </figure>
  );
}

function rangeWords(vs: (number | null)[]): string {
  const xs = vs.filter((v): v is number => typeof v === "number");
  if (!xs.length) return "not reported";
  return `${Math.round(Math.min(...xs))} to ${Math.round(Math.max(...xs))}`;
}

const KW: Series[] = [{ key: "kw", label: "Delivered", pick: (r) => r.delivered_kw }];
const SOC: Series[] = [
  { key: "thermal", label: "Thermal (TES)", pick: (r) => r.soc_thermal_pct },
  { key: "electrical", label: "Electrical (BESS)", pick: (r) => r.soc_electrical_pct },
];

/** Delivered kW and the two states of charge (separate axes), and every hour as a table. Viewer's clock. */
export function DayCharts({ rs, ratedKw, now }: { rs: EmsReading[]; ratedKw: number | null; now: number }) {
  const end = lastHour(rs);
  const peak = Math.max(ratedKw ?? 0, ...rs.map((r) => r.delivered_kw ?? 0), 1);
  const hiKw = niceCeil(peak);
  return (
    <div className="ems-day">
      <div className="ems-plots">
        <Plot title="Delivered power (kW)" series={KW} box={{ w: W, h: H, lo: 0, hi: hiKw, end }} axis={[kwText(hiKw), "0"]} rs={rs} now={now} />
        <Plot title="State of charge (%)" series={SOC} box={{ w: W, h: H, lo: 0, hi: 100, end }} axis={["100 %", "0 %"]} rs={rs} now={now} />
      </div>
      <details className="ems-hours">
        <summary>Hourly values ({rs.length})</summary>
        <div className="ems-wrap">
          <HourTable rs={rs} now={now} />
        </div>
      </details>
    </div>
  );
}

function HourTable({ rs, now }: { rs: EmsReading[]; now: number }) {
  return (
    <table className="table ems-table">
      <thead>
        <tr>
          <th scope="col">Hour</th>
          <th scope="col">Coverage</th>
          <th scope="col" className="num">Delivered</th>
          <th scope="col" className="num">Available</th>
          <th scope="col" className="num">Load</th>
          <th scope="col" className="num">Setpoint</th>
          <th scope="col" className="num">Thermal SOC</th>
          <th scope="col" className="num">Electrical SOC</th>
        </tr>
      </thead>
      <tbody>
        {[...rs].reverse().map((r) => (
          <tr key={r.hour}>
            <td>{hourText(r.hour, now)}</td>
            <td className="muted">{coverageText(r.minutes)}</td>
            <td className="num">{kwText(r.delivered_kw)}</td>
            <td className="num">{kwText(r.available_kw)}</td>
            <td className="num">{kwText(r.load_kw)}</td>
            <td className="num">{kwText(r.setpoint_kw)}</td>
            <td className="num">{socText(r.soc_thermal_pct)}</td>
            <td className="num">{socText(r.soc_electrical_pct)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
