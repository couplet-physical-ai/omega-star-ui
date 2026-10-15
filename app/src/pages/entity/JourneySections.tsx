// The detail sections of mfg.journey (Omegastar PR #21): BOM expected vs as-built, every step with its
// duration, people & time, test results, the deployment site and one UTC timeline. Read-only.

import type { ReactNode } from "react";
import { Section, StatusPill } from "./parts";

export interface CrewMember {
  name: string;
  kind: string;
  seconds?: number | null;
  started_at?: string | null;
  ended_at?: string | null;
}
export interface BomFill {
  kind: "serial" | "lot" | string;
  id?: string;
  code: string;
  qty?: number;
  at: string;
  by: string | null;
}
export interface BomLine {
  level: number;
  parent_serial_no: string;
  find_number: string;
  part_number: string;
  part_name: string;
  uom: string;
  qty_expected: number;
  qty_filled: number;
  state: "filled" | "partial" | "missing" | "unplanned" | string;
  fills: BomFill[];
}
export interface JourneyWorker {
  name: string;
  kind: string;
  steps: string[];
  stations: string[];
  serials: string[];
  first_at: string | null;
  last_at: string | null;
  total_s: number;
}
export interface JourneyTest {
  serial_no: string;
  step_code: string | null;
  name: string;
  value: number | null;
  unit: string | null;
  lower_limit: number | null;
  upper_limit: number | null;
  pass: boolean | null;
  source: string;
  at: string;
}
export interface TimelineEvent {
  at: string;
  end_at: string | null;
  duration_s: number | null;
  kind: string;
  section: string;
  serial_no: string | null;
  title: string;
  detail: string;
  by: string | null;
}
export interface JourneyMove {
  kind: string;
  from: string | null;
  to: string | null;
  reference: string | null;
  by: string | null;
  at: string;
  valid_to?: string | null;
}
export interface Deployment {
  site: { code: string; name: string; address?: string; lat: number | null; lon: number | null; status: string } | null;
  slot_path: { code: string; name?: string; kind?: string }[];
  installs: { site_code?: string; slot_code: string; slot_name?: string; from: string; until: string | null; by: string | null; note?: string }[];
  logistics: JourneyMove[];
  cables: {
    code: string; from_slot: string; from_port: string; to_slot: string; to_port: string; cable_class: string;
    cable_part?: string | null; length_m: number; status: string; source_status?: string; by?: string | null; updated_at?: string;
  }[];
  provisionings: {
    status: string; protocol: string; endpoint: string; module_id: number | null; nameplate_kw: number | null;
    ems_system_id: string | null; last_result?: { enrolled_at?: string } | null; updated_at?: string;
  }[];
  commissionings: { status: string; slot_code?: string | null; completed_at: string | null; checklist: unknown }[];
  scans: {
    kind: string; payload: string; location: string | null; lat: number | null; lon: number | null; accuracy_m: number | null;
    truck: string | null; eta: string | null; note: string | null; by: string | null; at: string;
  }[];
  ems_links: { ems_site_id: string; ems_system_id: string; active: boolean; by?: string | null; created_at?: string }[];
  qr: string | null;
  position: [number, number] | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `Sep 1, 08:13:22 UTC`: every journey time is UTC (sim time when the producer dated it), labelled. */
export function utc(iso: unknown): string {
  if (typeof iso !== "string" || !iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.toISOString().slice(11, 19)} UTC`;
}
const clock = (iso: string | null | undefined) => (iso ? `${new Date(iso).toISOString().slice(11, 19)} UTC` : "");
export const span = (a: string | null | undefined, b: string | null | undefined) => (a && b && a !== b ? `${utc(a)} → ${clock(b)}` : utc(b || a));

/** 0 → instant, 44.7 s, 5 min 27 s, 3 h 2 min. */
export function dur(s: number | null | undefined): string {
  if (s == null) return "—";
  if (s === 0) return "instant";
  if (s < 60) return `${(Math.round(s * 10) / 10).toFixed(1)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${Math.round(s % 60)} s`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
}

const TONE: Record<string, string> = { filled: "ok", partial: "warn", missing: "bad", unplanned: "warn", pass: "ok", fail: "bad" };
const Badge = ({ text, tone }: { text: string; tone?: string }) => <span className={`jr-badge ${tone ?? TONE[text] ?? ""}`}>{text}</span>;

function Table({ head, children, empty, rows }: { head: string[]; children: ReactNode; empty: string; rows: number }) {
  if (!rows) return <p className="ent-empty">{empty}</p>;
  return (
    <div className="ent-table-wrap">
      <table className="table ent-table jr-table">
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function crewText(c: CrewMember): string {
  return `${c.name} (${c.kind}${c.seconds != null ? `, ${dur(c.seconds)}` : ""})`;
}

export function BomSection({ lines }: { lines: readonly BomLine[] }) {
  const open = lines.filter((l) => l.state === "missing" || l.state === "partial").length;
  return (
    <Section title="Bill of materials: expected vs as-built" count={lines.length}>
      {lines.length ? <p className={open ? "jr-flag" : "muted"}>{open ? `${open} line${open === 1 ? "" : "s"} not fully filled.` : "Every expected line is filled."}</p> : null}
      <Table head={["Level", "Parent", "Find #", "Expected part", "Qty", "Built", "State", "Filled by (lot / serial · when · by)"]} rows={lines.length} empty="No catalog BOM lines for the parts in this tree.">
        {lines.map((l, i) => (
          <tr key={`${l.parent_serial_no}-${l.find_number}-${l.part_number}-${i}`} className={`jr-lvl${l.level}`}>
            <td>{"· ".repeat(Math.max(0, l.level - 1))}L{l.level}</td>
            <td className="mono">{l.parent_serial_no}</td>
            <td className="mono">{l.find_number || "—"}</td>
            <td>{l.part_name} <span className="mono muted">{l.part_number}</span></td>
            <td className="num">{l.qty_expected} {l.uom}</td>
            <td className="num">{l.qty_filled}</td>
            <td><Badge text={l.state} /></td>
            <td>
              {l.fills.length ? l.fills.map((f, k) => (
                <div key={`${f.code}-${k}`}><span className="mono">{f.code}</span> <span className="muted">{f.kind} · {utc(f.at)}{f.by ? ` · by ${f.by}` : ""}</span></div>
              )) : <Badge text="unfilled" tone="bad" />}
            </td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

export function PeopleSection({ people }: { people: readonly JourneyWorker[] }) {
  return (
    <Section title="People & time" count={people.length}>
      <p className="muted">Technicians, robots, vehicles and equipment on this unit's steps; time on task is per-person labor when sent, else the union of their step spans.</p>
      <Table head={["Who", "Kind", "Steps", "Stations", "Units", "First start → last end", "Time on task"]} rows={people.length} empty="No workers recorded on the steps.">
        {people.map((w) => (
          <tr key={w.name}>
            <td><strong>{w.name}</strong></td>
            <td>{w.kind}</td>
            <td>{w.steps.length} <span className="muted">{[...new Set(w.steps)].slice(0, 6).join(", ")}{new Set(w.steps).size > 6 ? " …" : ""}</span></td>
            <td className="mono">{w.stations.join(", ")}</td>
            <td className="mono">{w.serials.join(", ")}</td>
            <td>{span(w.first_at, w.last_at)}</td>
            <td className="num"><strong>{dur(w.total_s)}</strong></td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

export function TestsSection({ tests }: { tests: readonly JourneyTest[] }) {
  if (!tests.length) return null;
  return (
    <Section title="Test results" count={tests.length}>
      <Table head={["When", "Unit", "Test", "Value", "Limits", "Verdict", "Source"]} rows={tests.length} empty="">
        {tests.map((t, i) => (
          <tr key={`${t.name}-${t.at}-${i}`}>
            <td>{utc(t.at)}</td>
            <td className="mono">{t.serial_no}</td>
            <td>{t.name}</td>
            <td className="num">{t.value ?? "—"} {t.unit ?? ""}</td>
            <td className="num">{t.lower_limit ?? ""} – {t.upper_limit ?? ""}</td>
            <td>{t.pass == null ? "—" : <Badge text={t.pass ? "pass" : "fail"} />}</td>
            <td>{t.source}</td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

export function TimelineSection({ events }: { events: readonly TimelineEvent[] }) {
  return (
    <Section title="Timeline: raw-part receipt → operating" count={events.length}>
      <Table head={["When (UTC)", "Duration", "Kind", "Unit", "What", "By"]} rows={events.length} empty="Nothing dated yet.">
        {events.map((e, i) => (
          <tr key={`${e.at}-${e.kind}-${i}`} className={`jr-${e.section}`}>
            <td>{utc(e.at)}</td>
            <td>{e.duration_s != null ? dur(e.duration_s) : ""}</td>
            <td><Badge text={e.kind} tone="" /></td>
            <td className="mono">{e.serial_no ?? ""}</td>
            <td>{e.title}{e.detail ? <div className="muted">{e.detail}</div> : null}</td>
            <td>{e.by ?? ""}</td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="jr-kv">
      {items.filter(([, v]) => v !== "" && v != null && v !== false).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

interface CheckItem { code?: string; title?: string; status?: string; note?: string; at?: string }

function SiteFacts({ d, status }: { d: Deployment; status: string }) {
  const s = d.site;
  const inst = d.installs.at(-1);
  const prov = d.provisionings.at(-1);
  const comm = d.commissionings.at(-1);
  const ems = d.ems_links.at(-1);
  const path = s ? [s.code, ...d.slot_path.map((x) => x.code)].join(" → ") : "";
  return (
    <Facts items={[
      ["Site", s ? <><strong>{s.name}</strong> <span className="mono">{s.code}</span> · {s.status}</> : <span className="jr-flag">not tied to a site yet</span>],
      ["Site lat / lon", s && s.lat != null ? `${s.lat}, ${s.lon}` : ""],
      ["Unit GPS", d.position ? `${d.position[0]}, ${d.position[1]}` : ""],
      ["Site → block → row → slot", path && <span className="mono">{path}</span>],
      ["Installed", inst && <>{utc(inst.from)} into <span className="mono">{inst.slot_code}</span>{inst.by ? ` by ${inst.by}` : ""}{inst.until ? ` · removed ${utc(inst.until)}` : ""}</>],
      ["QR", d.qr && <span className="mono">{d.qr}</span>],
      ["Controller", prov && <>{prov.status} · {prov.protocol} <span className="mono">{prov.endpoint}</span> · module {prov.module_id ?? "—"} · {prov.nameplate_kw ?? "—"} kW{prov.last_result?.enrolled_at ? ` · enrolled ${utc(prov.last_result.enrolled_at)}` : ""}</>],
      ["Commissioning", comm && <><strong>{comm.status}</strong>{comm.completed_at ? ` · ${utc(comm.completed_at)}` : ""}</>],
      ["EMS link", ems && <><span className="mono">{ems.ems_site_id}/{ems.ems_system_id}</span> · {ems.active ? "active" : "inactive"}</>],
      ["Operating status", <StatusPill key="s" status={status} />],
    ]} />
  );
}

function Checklist({ d }: { d: Deployment }) {
  const raw = d.commissionings.at(-1)?.checklist;
  const items: CheckItem[] = Array.isArray(raw) ? (raw as CheckItem[]) : [];
  return (
    <Table head={["When", "Check", "Result", "Note"]} rows={items.length} empty="No commissioning checklist yet.">
      {items.map((c, i) => (
        <tr key={`${c.code}-${i}`}><td>{utc(c.at)}</td><td><strong>{c.title}</strong> <span className="mono muted">{c.code}</span></td><td><Badge text={c.status ?? "—"} /></td><td>{c.note ?? ""}</td></tr>
      ))}
    </Table>
  );
}

export function DeploymentSection({ d, status }: { d: Deployment | undefined; status: string }) {
  if (!d) return null;
  return (
    <Section title="Deployment site: in deployment → installed → operating">
      <SiteFacts d={d} status={status} />
      <h3 className="jr-h3">Commissioning checklist</h3>
      <Checklist d={d} />
      <h3 className="jr-h3">Logistics: trucks, freight, staging</h3>
      <Table head={["When", "Move", "From → to", "Reference", "By"]} rows={d.logistics.length} empty="No trucks or deliveries recorded.">
        {d.logistics.map((m, i) => (
          <tr key={`${m.at}-${i}`}><td>{utc(m.at)}</td><td className="jr-nowrap">{m.kind}</td><td className="mono">{m.from ?? "—"} → {m.to ?? ""}</td><td className="mono">{m.reference ?? ""}</td><td>{m.by ?? ""}</td></tr>
        ))}
      </Table>
      <h3 className="jr-h3">Scans at the gate and in the field (QR, GPS)</h3>
      <Table head={["When", "Kind", "Read", "Where", "GPS", "By"]} rows={d.scans.length} empty="No scans of the unit.">
        {d.scans.map((x, i) => (
          <tr key={`${x.at}-${i}`}>
            <td>{utc(x.at)}</td><td className="jr-nowrap">{x.kind}</td><td className="mono">{x.payload}</td>
            <td>{x.location ?? x.note ?? ""}{x.truck ? <div className="muted">truck {x.truck}{x.eta ? ` · ETA ${utc(x.eta)}` : ""}</div> : null}</td>
            <td>{x.lat != null ? `${x.lat}, ${x.lon} ±${x.accuracy_m ?? "?"} m` : ""}</td><td>{x.by ?? ""}</td>
          </tr>
        ))}
      </Table>
      <h3 className="jr-h3">Cables &amp; connections ({d.cables.length})</h3>
      <Table head={["Cable", "From → to", "Class", "Length", "Status", "By"]} rows={d.cables.length} empty="No cables or connections recorded for this slot.">
        {d.cables.map((c) => (
          <tr key={c.code}>
            <td className="mono">{c.code}</td><td className="mono">{c.from_slot}:{c.from_port} → {c.to_slot}{c.to_port ? `:${c.to_port}` : ""}</td>
            <td>{c.cable_class}{c.cable_part ? <span className="mono muted"> {c.cable_part}</span> : null}</td><td className="num">{c.length_m} m</td>
            <td>{c.status}{c.source_status ? <span className="muted"> ({c.source_status})</span> : null}</td><td>{c.by ?? ""}</td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}
