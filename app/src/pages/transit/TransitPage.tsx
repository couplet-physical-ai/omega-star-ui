// deploy.transit: P3 shipments on the road, live from Omegastar. The fleet board (params status,
// scenario) and one shipment (params shipment): trail map, ETA, units on board and GPS fixes.

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Route } from "lucide-react";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import type { PageProps } from "../types";
import { Section, StatusPill } from "../entity/parts";
import { utc } from "../entity/JourneySections";
import "../entity/entity.css";
import { useBoard, useTracking, BOARD_LIMIT } from "./data";
import {
  boardSummary, destinationText, fixAge, isSimulated, km, methodInfo, scenarioOptions, speedKmh, STATUS_FILTERS, statusFilterOf,
  type ShipmentTracking, type ShippedUnit, type StatusFilter, type TrackPoint,
} from "./model";
import { EtaCell, Late, MethodBadge, Progress, SimTags } from "./parts";
import { TrailMap } from "./TrailMap";

type Open = PageProps["open"];

/** Re-renders every `ms` while shown, so "in 2 h" and "5 min ago" stay true. */
function useNow(active: boolean, ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}

export default function TransitPage({ tab, setParams, setTitle, open, visible }: PageProps) {
  const p = tab.page.params ?? {};
  const status = statusFilterOf(p.status);
  const scenario = p.scenario ?? "";
  const shipment = p.shipment ?? "";
  const [known, setKnown] = useState<string[]>([]);
  const addScenarios = useCallback((seen: string[]) => setKnown((k) => (seen.every((x) => k.includes(x)) ? k : scenarioOptions([], [...k, ...seen], ""))), []);
  useEffect(() => {
    if (!shipment) setTitle("Transit");
  }, [shipment, setTitle]);
  return (
    <div className="page tr">
      <div className="toolbar">
        <Route size={16} className="tr-ico" />
        <span className="title">Transit</span>
        {shipment ? (
          <button className="btn ghost" onClick={() => setParams({ shipment: "" })}><ArrowLeft /> Fleet board</button>
        ) : (
          <Filters status={status} scenario={scenario} known={known} setParams={setParams} />
        )}
        <div className="spacer" />
        <span className="muted tr-tool-note">Live from Omegastar · ETA derived on every read</span>
      </div>
      <SignInGate skeleton={<div className="page-pad"><GateSkeleton rows={8} /></div>}>
        <div className="tr-scroll">
          <div className="page-pad tr-pad">
            {shipment ? (
              <Detail id={shipment} open={open} setTitle={setTitle} visible={visible} />
            ) : (
              <Board q={{ status, scenario }} open={open} pick={(id) => setParams({ shipment: id })} visible={visible} onScenarios={addScenarios} />
            )}
          </div>
        </div>
      </SignInGate>
    </div>
  );
}

interface FiltersProps {
  status: StatusFilter;
  scenario: string;
  known: string[];
  setParams(p: Record<string, string>): void;
}

function Filters({ status, scenario, known, setParams }: FiltersProps) {
  const options = scenarioOptions([], known, scenario);
  return (
    <>
      <div className="tr-seg" role="group" aria-label="Status">
        {STATUS_FILTERS.map((f) => (
          <button key={f.id} className={f.id === status.id ? "btn ghost on" : "btn ghost"} aria-pressed={f.id === status.id} onClick={() => setParams({ status: f.id })}>
            {f.label}
          </button>
        ))}
      </div>
      <select className="field tr-select" aria-label="Scenario" value={scenario} onChange={(e) => setParams({ scenario: e.target.value })}>
        <option value="">All scenarios</option>
        {options.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
    </>
  );
}

// ---------- the fleet board ----------

interface BoardProps {
  q: { status: StatusFilter; scenario: string };
  open: Open;
  pick(id: string): void;
  visible: boolean;
  onScenarios(s: string[]): void;
}

function Board({ q, open, pick, visible, onScenarios }: BoardProps) {
  const b = useBoard(q);
  const now = useNow(visible);
  const seen = useMemo(() => scenarioOptions(b.rows, [], ""), [b.rows]);
  useEffect(() => {
    if (seen.length) onScenarios(seen);
  }, [seen, onScenarios]);
  if (b.error && !b.rows.length) return <p className="ent-empty bad" role="alert">Couldn't load the fleet board: {b.error}</p>;
  if (b.missing && b.loading) return <GateSkeleton rows={6} />;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Deployment · P3 shipments</div>
          <h1>Transit</h1>
          <p className="sub">Every truck carrying P3s: where it is, when it gets there, and how that ETA was found.</p>
        </div>
      </div>
      <Summary rows={b.rows} filter={q.status} />
      {b.error && <p className="ent-empty bad" role="alert">Refresh failed, showing the last answer: {b.error}</p>}
      {b.rows.length === 0 ? <Empty filter={q.status} scenario={q.scenario} /> : <BoardTable rows={b.rows} now={now} open={open} pick={pick} />}
      {b.truncated && <p className="muted tr-note">Showing the newest {BOARD_LIMIT} per status; pick a scenario or status to narrow it.</p>}
    </>
  );
}

function Summary({ rows, filter }: { rows: ShipmentTracking[]; filter: StatusFilter }) {
  const s = boardSummary(rows);
  return (
    <div className="tr-summary" aria-label="Summary">
      <span><b className="num">{s.onRoad}</b> on the road</span>
      <span><b className="num">{s.planned}</b> planned</span>
      <span className={s.late ? "bad" : ""}><b className="num">{s.late}</b> running late</span>
      {s.noGps > 0 && <span className="warn"><b className="num">{s.noGps}</b> on the road with no GPS ETA</span>}
      {s.simulated > 0 && <span className="muted">{s.simulated} simulated</span>}
      {filter.id !== "live" && <span className="muted">· {filter.label}</span>}
    </div>
  );
}

function Empty({ filter, scenario }: { filter: StatusFilter; scenario: string }) {
  const what = filter.id === "live" ? "planned or on the road" : filter.id === "all" ? "recorded" : filter.label.toLowerCase();
  return (
    <div className="empty tr-empty">
      <h2>No shipments {what}{scenario ? ` in ${scenario}` : ""}</h2>
      <p>A shipment appears here once a truck and bill of lading are recorded in Omegastar (POST /shipments); its GPS fixes and ETA follow live.</p>
    </div>
  );
}

function BoardTable({ rows, now, open, pick }: { rows: ShipmentTracking[]; now: number; open: Open; pick(id: string): void }) {
  return (
    <div className="tr-table-wrap">
      <table className="table tr-table">
        <thead>
          <tr>
            <th>BOL</th><th>Truck</th><th>Destination</th><th>Status</th><th>ETA</th><th>ETA from</th><th>vs plan</th>
            <th>Progress</th><th className="num">To go</th><th>Last fix</th><th>Units on board</th>
          </tr>
        </thead>
        <tbody>{rows.map((r) => <BoardRow key={r.shipment.id} r={r} now={now} open={open} pick={pick} />)}</tbody>
      </table>
    </div>
  );
}

function BoardRow({ r, now, open, pick }: { r: ShipmentTracking; now: number; open: Open; pick(id: string): void }) {
  const s = r.shipment;
  return (
    <tr className={isSimulated(s) ? "tr-row sim" : "tr-row"}>
      <td>
        <button type="button" className="tr-link mono" onClick={() => pick(s.id)} aria-label={`Open shipment ${s.reference}`}>{s.reference}</button>
        <div className="tr-tags"><SimTags s={s} /></div>
      </td>
      <td><span>{r.vehicle_name}</span><div className="mono muted">{r.vehicle_code}</div></td>
      <td>{r.destination ? <><span>{r.destination.name}</span><div className="mono muted">{r.destination.code}</div></> : <span className="muted">—</span>}</td>
      <td><StatusPill status={s.status} /></td>
      <td><EtaCell t={r} now={now} /></td>
      <td><MethodBadge method={r.eta.method} /></td>
      <td><Late s={r.eta.late_by_s} /></td>
      <td><Progress eta={r.eta} /></td>
      <td className="num">{km(r.eta.remaining_km)}</td>
      <td>{r.last_fix ? <span title={utc(r.last_fix.occurred_at)}>{fixAge(r, now)}</span> : <span className="muted">no fix yet</span>}</td>
      <td><Units units={r.units} open={open} /></td>
    </tr>
  );
}

function Units({ units, open }: { units: ShippedUnit[]; open: Open }) {
  if (!units.length) return <span className="muted">none recorded</span>;
  return (
    <span className="tr-units">
      {units.map((u) => (
        <button key={u.serial_id} type="button" className="ent-chip" title={`${u.serial_no}: open its journey`} onClick={() => open({ kind: "mfg.journey", params: { serial: u.serial_no } })}>
          <span className="ent-chip-code">{u.serial_no}</span>
        </button>
      ))}
    </span>
  );
}

// ---------- one shipment ----------

function Detail({ id, open, setTitle, visible }: { id: string; open: Open; setTitle(t: string): void; visible: boolean }) {
  const q = useTracking(id);
  const now = useNow(visible);
  const t = q.data;
  useEffect(() => {
    if (t) setTitle(`Transit · ${t.shipment.reference}`);
  }, [t, setTitle]);
  if (!t) {
    if (q.loading) return <GateSkeleton rows={8} />;
    const missing = q.error?.status === 404;
    return <p className="ent-empty bad" role="alert">{missing ? `No shipment ${id}, or this Omegastar has no transit tracking yet.` : `Couldn't load: ${q.error?.message ?? "no answer"}`}</p>;
  }
  const s = t.shipment;
  return (
    <>
      <header className="ent-head">
        <div className="ent-head-text">
          <div className="ent-eyebrow">
            <span className="eyebrow">Shipment · {t.vehicle_name}</span>
            <StatusPill status={s.status} />
            <SimTags s={s} />
          </div>
          <h1><span className="ent-code">{s.reference}</span><span className="ent-title">→ {destinationText(t)}</span></h1>
        </div>
      </header>
      {q.error && <p className="ent-empty bad" role="alert">Refresh failed, showing the last answer: {q.error.message}</p>}
      <div className="tr-detail">
        <EtaPanel t={t} now={now} />
        <Section title="Where it is"><TrailMap t={t} /></Section>
      </div>
      <Section title="Units on board" count={t.units.length}><UnitTable units={t.units} open={open} /></Section>
      <Section title="GPS fixes" count={t.fix_count}><FixTable trail={t.trail ?? []} total={t.fix_count} /></Section>
    </>
  );
}

function Kv({ k, children }: { k: string; children: React.ReactNode }) {
  return <div><dt>{k}</dt><dd>{children}</dd></div>;
}

function EtaPanel({ t, now }: { t: ShipmentTracking; now: number }) {
  const s = t.shipment;
  const e = t.eta;
  const m = methodInfo(e.method);
  const fix = t.last_fix;
  return (
    <section className="ent-section tr-eta-panel" aria-label="ETA">
      <div className="tr-eta-big">
        <span className="eyebrow">ETA</span>
        <EtaCell t={t} now={now} />
        <span><MethodBadge method={e.method} /> <Late s={e.late_by_s} /></span>
        <p className="muted tr-hint">{m.hint}.</p>
      </div>
      <Progress eta={e} />
      <dl className="tr-kv">
        <Kv k="To go">{km(e.remaining_km)} of {km(e.total_km)}</Kv>
        <Kv k="Pace">{e.pace_kmh != null ? `${e.pace_kmh.toFixed(1)} km/h` : "—"}</Kv>
        <Kv k="Planned">{utc(s.planned_departure_at) || "—"} → {utc(s.planned_arrival_at) || "—"}</Kv>
        <Kv k={s.arrived_at ? "Departed → arrived" : "Departed"}>{utc(s.departed_at) || "not yet"}{s.arrived_at ? ` → ${utc(s.arrived_at)}` : ""}</Kv>
        <Kv k="Last fix">{fix ? <>{fix.lat.toFixed(4)}, {fix.lon.toFixed(4)} · {utc(fix.occurred_at)} <span className="muted">({fixAge(t, now)})</span></> : "none yet"}</Kv>
        <Kv k="Speed / heading">{fix ? `${speedText(fix)} / ${fix.heading_deg != null ? `${Math.round(fix.heading_deg)}°` : "—"}` : "—"}</Kv>
        <Kv k="Truck">{t.vehicle_name} <span className="mono muted">{t.vehicle_code}</span></Kv>
        <Kv k="Geofence">{km(s.geofence_m / 1000)}{e.at_destination ? " · inside it now" : ""}</Kv>
      </dl>
    </section>
  );
}

const speedText = (p: TrackPoint) => {
  const v = speedKmh(p);
  return v == null ? "—" : `${v.toFixed(0)} km/h`;
};

function UnitTable({ units, open }: { units: ShippedUnit[]; open: Open }) {
  if (!units.length) return <p className="ent-empty">No units recorded on this truck under this bill of lading (no ship moves yet).</p>;
  return (
    <div className="ent-table-wrap">
      <table className="table ent-table">
        <thead><tr><th>Serial</th><th>Status</th><th>Shipped</th><th /></tr></thead>
        <tbody>
          {units.map((u) => (
            <tr key={u.serial_id}>
              <td className="mono">{u.serial_no}</td>
              <td><StatusPill status={u.status} /></td>
              <td>{utc(u.shipped_at)}</td>
              <td className="tr-acts">
                <button type="button" className="btn ghost" onClick={() => open({ kind: "mfg.journey", params: { serial: u.serial_no } })} aria-label={`Journey of ${u.serial_no}`}>Journey</button>
                <button type="button" className="btn ghost" onClick={() => open({ kind: "deploy.unit", params: { serial: u.serial_no } })} aria-label={`Unit ${u.serial_no}`}>Unit</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const FIX_ROWS = 100;

function FixTable({ trail, total }: { trail: TrackPoint[]; total: number }) {
  if (!trail.length) return <p className="ent-empty">No GPS fixes on this trip yet.</p>;
  const rows = [...trail].reverse().slice(0, FIX_ROWS);
  return (
    <>
      <div className="ent-table-wrap">
        <table className="table ent-table">
          <thead><tr><th>Fix time</th><th className="num">Lat</th><th className="num">Lon</th><th className="num">Speed</th><th className="num">Heading</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.occurred_at}>
                <td>{utc(p.occurred_at)}</td>
                <td className="num">{p.lat.toFixed(5)}</td>
                <td className="num">{p.lon.toFixed(5)}</td>
                <td className="num">{speedText(p)}</td>
                <td className="num">{p.heading_deg != null ? `${Math.round(p.heading_deg)}°` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted tr-note">Newest first: {rows.length} shown of {total} fixes on this trip.</p>
    </>
  );
}
