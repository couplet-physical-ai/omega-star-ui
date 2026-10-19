// People & time: who (people, robots, vehicles, equipment) worked on the unit, at which stations,
// and for how long. From the server's Journey (`people`), else the serial's own labor record
// (attrs.labor, which the Fields card used to print as JSON).

import { useMemo, useState } from "react";
import { agentName, explainCode, workerName } from "../../../ui/human";
import { Section } from "../parts";
import { useSerialJourney, type JWorker } from "./journey";
import { clock, dayKey, moment, secs, stepText, utcTip } from "./words";
import "./serial.css";

export interface Worker {
  name: string;
  /** "Person", "Robot", "Vehicle", "Equipment", "Simulation". */
  kind: string;
  /** Stations (else steps) in words. */
  did: string[];
  seconds: number | null;
  first: string | null;
  last: string | null;
}

const KIND: Record<string, string> = { technician: "Person", person: "Person", robot: "Robot", vehicle: "Vehicle", equipment: "Equipment", sim: "Simulation" };
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
const station = (code: string) => explainCode(code)?.short ?? code;

/** A Journey worker in words (a simulation named as one, not as a "person"). */
export function workerOf(w: JWorker): Worker {
  const sim = /(^|-)sim(-\d+)?$/.test(w.name) || /^[a-z0-9]+(-[a-z0-9]+)+$/.test(w.name);
  const name = sim ? agentName(w.name, "sim") : workerName(w.name);
  const did = w.stations.length ? uniq(w.stations.map(station)) : uniq(w.steps.map(stepText));
  return { name, kind: sim ? "Simulation" : KIND[w.kind] ?? (w.kind ? w.kind.charAt(0).toUpperCase() + w.kind.slice(1) : ""), did, seconds: w.total_s, first: w.first_at, last: w.last_at };
}

interface LaborCrew { name?: string; id?: string; role?: string; time_on_task_s?: number; started_at?: string; ended_at?: string }
interface LaborEntry { crew?: LaborCrew[]; station?: string; step_code?: string; started_at?: string; ended_at?: string }

/** attrs.labor (an array of station visits with their crew) as one row per worker. */
export function workersFromLabor(labor: unknown): Worker[] {
  if (!Array.isArray(labor)) return [];
  const by = new Map<string, Worker>();
  for (const e of labor as LaborEntry[]) {
    for (const c of e?.crew ?? []) {
      const name = c.name || workerName(c.id) || "";
      if (!name) continue;
      const w = by.get(name) ?? { name, kind: KIND[c.role ?? ""] ?? (c.role ? c.role.charAt(0).toUpperCase() + c.role.slice(1) : ""), did: [], seconds: null, first: null, last: null };
      const where = e.station ? station(e.station) : e.step_code ? stepText(e.step_code) : "";
      if (where && !w.did.includes(where)) w.did.push(where);
      if (typeof c.time_on_task_s === "number") w.seconds = (w.seconds ?? 0) + c.time_on_task_s;
      const from = c.started_at ?? e.started_at ?? null;
      const to = c.ended_at ?? e.ended_at ?? null;
      if (from && (!w.first || from < w.first)) w.first = from;
      if (to && (!w.last || to > w.last)) w.last = to;
      by.set(name, w);
    }
  }
  return [...by.values()];
}

const byFirst = (a: Worker, b: Worker) => (a.first ?? "").localeCompare(b.first ?? "");

function span(w: Worker, sameDay: boolean): string {
  const f = (iso: string) => (sameDay ? clock(iso) : moment(iso));
  if (w.first && w.last && w.first !== w.last) return `${f(w.first)}–${sameDay ? clock(w.last) : f(w.last)}`;
  return w.first ? f(w.first) : w.last ? f(w.last) : "";
}

const MAX_DID = 3;
/** Rows shown before "Show all". */
const FIRST = 6;

export function PeopleTable({ workers }: { workers: readonly Worker[] }) {
  const sorted = useMemo(() => [...workers].sort(byFirst), [workers]);
  const [all, setAll] = useState(false);
  const shown = all || sorted.length <= FIRST + 1 ? sorted : sorted.slice(0, FIRST);
  const days = new Set(sorted.flatMap((w) => [w.first, w.last]).filter(Boolean).map((d) => dayKey(d as string)));
  const sameDay = days.size <= 1;
  const total = sorted.reduce((n, w) => n + (w.seconds ?? 0), 0);
  // Columns only when they say something: the kind when not everyone is a person, time when any was logged.
  const kinds = new Set(sorted.map((w) => w.kind).filter(Boolean));
  const showKind = kinds.size > 1 || (kinds.size === 1 && !kinds.has("Person"));
  const timed = sorted.some((w) => w.seconds !== null && w.seconds >= 1);
  return (
    <div className="es-table-wrap">
      <table className="es-table es-stack">
        <thead><tr><th>Who</th><th>Where</th>{timed && <th className="num">Time on task</th>}<th className="num">When</th></tr></thead>
        <tbody>
          {shown.map((w) => (
            <tr key={w.name}>
              <td>{w.name}{showKind && w.kind && <span className="es-sub">{w.kind}</span>}</td>
              <td data-label="Where" title={w.did.length > MAX_DID ? w.did.join(", ") : undefined}>
                {w.did.slice(0, MAX_DID).join(", ")}{w.did.length > MAX_DID && <span className="es-muted"> and {w.did.length - MAX_DID} more</span>}
              </td>
              {timed && <td className="num" data-label={w.seconds !== null && w.seconds >= 1 ? "Time on task" : undefined}>{w.seconds !== null && w.seconds >= 1 ? secs(w.seconds) : ""}</td>}
              <td className="num" data-label="When" title={[w.first && utcTip(w.first), w.last && utcTip(w.last)].filter(Boolean).join(" → ")}>{span(w, sameDay)}</td>
            </tr>
          ))}
        </tbody>
        {sorted.length > 1 && total > 0 && (
          <tfoot><tr><td colSpan={2} className="es-muted">Total, all {sorted.length} workers</td><td className="num">{secs(total)}</td><td /></tr></tfoot>
        )}
      </table>
      {shown.length < sorted.length && (
        <button type="button" className="btn ghost es-more-btn" onClick={() => setAll(true)}>Show all {sorted.length}</button>
      )}
    </div>
  );
}

/** The section: hidden when nobody is on record. */
export function PeopleAndTime({ serialId, labor, enabled = true }: { serialId: string; labor?: unknown; enabled?: boolean }) {
  const j = useSerialJourney(serialId, enabled);
  const workers = useMemo(() => {
    const fromJourney = (j.data?.people ?? []).map(workerOf);
    return fromJourney.length ? fromJourney : workersFromLabor(labor);
  }, [j.data, labor]);
  if (!workers.length) return null;
  return (
    <Section title="People & time" id="people" count={workers.length} className="es-sec">
      <PeopleTable workers={workers} />
    </Section>
  );
}
