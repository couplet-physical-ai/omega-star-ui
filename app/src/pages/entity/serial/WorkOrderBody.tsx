// A work order's body: the steps it took (in words, who, where, how long) and the measurements
// they recorded. Step executions and measurements aren't mirrored, so both come from the server.

import { useMemo } from "react";
import { Check, Minus, X } from "lucide-react";
import { mirror, useQuery, type Page, type Station, type WorkOrder } from "../../../omega/data";
import { explainCode, parseSimNote, Section, Who } from "../../../ui/human";
import { useEntity } from "../useEntity";
import { actorOf, clock, componentWords, dayKey, measureValue, moment, secs, stepText, utcTip } from "./words";
import "./serial.css";

export interface StepExecution {
  id: string;
  work_order_id: string | null;
  serial_id: string | null;
  step_code: string;
  performed_by: string | null;
  performed_by_agent_id: string | null;
  station_id: string | null;
  result: string;
  notes: string | null;
  started_at: string | null;
  occurred_at: string;
  person_id: string | null;
  agent_id: string | null;
}
export interface Measurement {
  id: string;
  step_execution_id: string | null;
  serial_id: string | null;
  name: string;
  value: number | null;
  unit: string | null;
  lower_limit: number | null;
  upper_limit: number | null;
  pass: boolean | null;
  source: string;
  occurred_at: string;
}

const STEP_TYPES = ["step_executions", "work_orders"];
const MEASURE_TYPES = ["measurements", "step_executions"];

export function useWorkOrderSteps(wo: Pick<WorkOrder, "id">) {
  const q = useQuery<Page<StepExecution>>("/step-executions", { work_order_id: wo.id, limit: 200 }, { types: STEP_TYPES });
  const steps = useMemo(() => [...(q.data?.items ?? [])].sort((a, b) => (a.started_at ?? a.occurred_at).localeCompare(b.started_at ?? b.occurred_at) || a.occurred_at.localeCompare(b.occurred_at)), [q.data]);
  return { steps, loading: !q.data && q.loading, error: q.data ? null : q.error, more: !!q.data?.next_cursor };
}

/** Seconds a step took (start → done), null without a start. */
export const stepSeconds = (s: Pick<StepExecution, "started_at" | "occurred_at">) => {
  if (!s.started_at) return null;
  const v = (Date.parse(s.occurred_at) - Date.parse(s.started_at)) / 1000;
  return Number.isFinite(v) && v >= 0 ? v : null;
};

/** The work order in numbers: steps passed, first start → last finish, the active time. */
export function stepSummary(steps: readonly StepExecution[]) {
  const passed = steps.filter((s) => s.result === "pass").length;
  const failed = steps.filter((s) => s.result === "fail").length;
  const starts = steps.map((s) => s.started_at ?? s.occurred_at).sort();
  const ends = steps.map((s) => s.occurred_at).sort();
  return { passed, failed, total: steps.length, from: starts[0] ?? null, to: ends[ends.length - 1] ?? null };
}

const stationName = (id: string | null) => {
  const s = id ? (mirror.row("stations", id) as Station | null) : null;
  return s ? s.name || explainCode(s.code)?.short || s.code : null;
};

/** The crew the simulation's note names ("Technician A, Bridge gantry"), else none. */
export const crewOf = (notes: string | null | undefined) => parseSimNote(notes)?.crew.map((c) => c.replace(/\s*\((technician|robot|vehicle|equipment)\)$/, "")) ?? [];

const MARK = { pass: Check, fail: X } as const;

/** Which part of the build a step was on: "Black box", "Lens panel 2", or "The unit" (its own serial). */
function PartOf({ serialId, unitId }: { serialId: string | null; unitId: string | null }) {
  const { row } = useEntity<{ serial_no?: string }>("serial", serialId && serialId !== unitId ? serialId : null);
  if (!serialId || serialId === unitId) return <>The unit</>;
  const w = componentWords(row?.serial_no);
  return <span title={row?.serial_no}>{w ? w.charAt(0).toUpperCase() + w.slice(1) : row?.serial_no ?? ""}</span>;
}

const whoOf = (s: StepExecution) => actorOf({ personId: s.performed_by ?? s.person_id, performerAgentId: s.performed_by_agent_id, agentId: s.agent_id });
const whoKey = (s: StepExecution) => {
  const a = whoOf(s);
  return a ? `${a.kind ?? ""}:${a.name ?? ""}:${a.onBehalfOf ?? ""}` : "";
};

/** One actor for every step (a simulation's run), else null. */
export function sharedWho(steps: readonly StepExecution[]) {
  if (!steps.length) return null;
  const k = whoKey(steps[0]);
  return k && steps.every((s) => whoKey(s) === k) ? whoOf(steps[0]) : null;
}

function StepRows({ steps, unitId }: { steps: readonly StepExecution[]; unitId: string | null }) {
  const multi = new Set(steps.map((s) => s.serial_id)).size > 1;
  const longest = Math.max(1, ...steps.map((s) => stepSeconds(s) ?? 0));
  const sameDay = new Set(steps.map((s) => dayKey(s.occurred_at))).size <= 1;
  const shared = sharedWho(steps);
  const anyCrew = steps.some((s) => crewOf(s.notes).length > 0);
  return (
    <>
      {shared && (
        <p className="es-steps-who">Recorded by <Who actor={shared} /></p>
      )}
      <div className="es-table-wrap">
        <table className="es-table es-steps">
          <thead>
            <tr>
              <th className="es-mark"><span className="sr-only">Result</span></th>
              <th>Step</th>
              {multi && <th>On</th>}
              {(!shared || anyCrew) && <th>{shared ? "Crew" : "Who"}</th>}
              <th className="num">Took</th>
              <th className="num">Done</th>
            </tr>
          </thead>
          <tbody>
            {steps.map((s) => {
              const Icon = MARK[s.result as keyof typeof MARK] ?? Minus;
              const took = stepSeconds(s);
              const timed = took !== null && took >= 1;
              const crew = crewOf(s.notes);
              const where = stationName(s.station_id);
              const who = whoOf(s);
              return (
                <tr key={s.id}>
                  <td className="es-mark"><Icon size={14} strokeWidth={3} className={s.result === "fail" ? "es-bad" : s.result === "pass" ? "es-ok" : "es-quiet"} aria-label={s.result === "pass" ? "Passed" : s.result === "fail" ? "Failed" : s.result} /></td>
                  <td className="es-step" title={s.step_code}>
                    {stepText(s.step_code)}
                    {where && <span className="es-sub">{where}</span>}
                  </td>
                  {multi && <td data-label="On"><PartOf serialId={s.serial_id} unitId={unitId} /></td>}
                  {(!shared || anyCrew) && (
                    <td data-label={shared ? "Crew" : "Who"}>
                      {!shared && (who ? <Who actor={who} /> : <span className="es-muted">Not recorded</span>)}
                      {crew.length > 0 && <span className={shared ? undefined : "es-sub"}>{crew.join(", ")}</span>}
                    </td>
                  )}
                  <td className="num es-took" data-label={timed ? "Took" : undefined}>
                    <span className="es-dur">
                      {timed ? secs(took) : ""}
                      <span className="es-dur-track" aria-hidden>{timed && <span className="es-bar" style={{ width: `${Math.max(3, (took / longest) * 100)}%` }} />}</span>
                    </span>
                  </td>
                  <td className="num es-done" title={utcTip(s.occurred_at)}>{sameDay ? clock(s.occurred_at) : moment(s.occurred_at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function WorkOrderSteps({ wo }: { wo: WorkOrder }) {
  const { steps, loading, error, more } = useWorkOrderSteps(wo);
  const sum = stepSummary(steps);
  const head = steps.length ? `${sum.passed} of ${sum.total} passed${sum.failed ? ` · ${sum.failed} failed` : ""}` : undefined;
  return (
    <Section title="Steps" count={steps.length || undefined} className="ent-section es-sec" action={head ? <span className="es-muted es-num">{head}</span> : undefined}>
      {loading ? <div className="ent-loading" aria-busy="true" /> : error ? <p className="ent-empty bad">Couldn't load the steps.</p> : steps.length ? <StepRows steps={steps} unitId={wo.serial_id} /> : <p className="ent-empty">No steps recorded yet{wo.status === "open" ? ": the build hasn't started" : ""}.</p>}
      {more && <p className="ent-empty">Showing the first {steps.length} steps.</p>}
    </Section>
  );
}

function limits(m: Measurement): string {
  const f = (v: number) => measureValue(v, m.unit);
  if (m.lower_limit !== null && m.upper_limit !== null) return `${f(m.lower_limit)} to ${f(m.upper_limit)}`;
  if (m.lower_limit !== null) return `at least ${f(m.lower_limit)}`;
  if (m.upper_limit !== null) return `at most ${f(m.upper_limit)}`;
  return "";
}

/** A measurement that is a test: it passed or failed, or it has limits. */
export const isTest = (m: Pick<Measurement, "pass" | "lower_limit" | "upper_limit">) => m.pass !== null || m.lower_limit !== null || m.upper_limit !== null;

/** Tests the work order's steps recorded (on its unit). Hidden when there are none. */
export function WorkOrderMeasurements({ wo }: { wo: WorkOrder }) {
  const { steps } = useWorkOrderSteps(wo);
  const q = useQuery<Page<Measurement>>(wo.serial_id ? "/measurements" : null, wo.serial_id ? { serial_id: wo.serial_id, limit: 200 } : undefined, { types: MEASURE_TYPES });
  const byStep = useMemo(() => new Map(steps.map((s) => [s.id, s])), [steps]);
  // Tests (a result or limits); a station's cycle time is already the step's "Took".
  const rows = useMemo(
    () => (q.data?.items ?? []).filter((m) => m.step_execution_id && byStep.has(m.step_execution_id) && isTest(m)).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at)),
    [q.data, byStep],
  );
  if (!rows.length) return null;
  const judged = rows.filter((m) => m.pass !== null);
  const failed = judged.filter((m) => m.pass === false).length;
  const head = judged.length ? (failed ? `${failed} out of limits` : `All ${judged.length} within limits`) : undefined;
  return (
    <Section title="Test results" count={rows.length} className="ent-section es-sec" action={head ? <span className={`es-num ${failed ? "es-bad" : "es-muted"}`}>{head}</span> : undefined}>
      <div className="es-table-wrap">
        <table className="es-table">
          <thead><tr><th>What</th><th>At step</th><th className="num">Value</th><th>Limits</th><th>Result</th></tr></thead>
          <tbody>
            {rows.map((m) => {
              const st = m.step_execution_id ? byStep.get(m.step_execution_id) : null;
              return (
                <tr key={m.id}>
                  <td title={m.name}>{stepText(m.name)}</td>
                  <td className="es-muted">{st ? stepText(st.step_code) : ""}</td>
                  <td className="num" title={m.value !== null ? `${m.value} ${m.unit ?? ""}`.trim() : undefined}>{measureValue(m.value, m.unit)}</td>
                  <td className="es-muted">{limits(m)}</td>
                  <td>{m.pass === true ? <span className="es-ok">Within limits</span> : m.pass === false ? <span className="es-bad">Out of limits</span> : <span className="es-muted">Recorded</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
