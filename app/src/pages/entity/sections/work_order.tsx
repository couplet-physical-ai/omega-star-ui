// A work order: the job of building one unit. The lede says where it stands; the body is its steps
// (in words, who did each, how long it took) and the measurements they recorded.

import { mirror, type Station, type WorkOrder } from "../../../omega/data";
import { explainCode } from "../../../ui/human";
import { SerialChip } from "../serial/SerialChip";
import { NowLine } from "../frame/Now";
import { isStuck, workOrderLife } from "../records/life";
import { stepSummary, useWorkOrderSteps, WorkOrderMeasurements, WorkOrderSteps } from "../serial/WorkOrderBody";
import { between, moment } from "../serial/words";
import { relabel } from "../serial/state";
import type { TypeModule } from "./types";

const stationOf = (id: string | null) => {
  const s = id ? (mirror.row("stations", id) as Station | null) : null;
  return s ? s.name || explainCode(s.code)?.short || s.code : null;
};
/** "Inbound station" → "inbound station"; "P3 final assembly" stays. */
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
/** A producer's note ("Simulated build (is-manufacturing)") isn't something to show a person. */
const producerNote = (n: string | null | undefined) => !n || /^simulated\b/i.test(n.trim());

export function workOrderLede(r: WorkOrder): string {
  const at = stationOf(r.station_id);
  const where = at ? ` at the ${lower(at)}` : "";
  if (r.status === "complete") {
    const took = between(r.started_at, r.completed_at);
    // "13 min 41 s" never breaks across lines (no-break spaces inside the duration).
    return `Finished ${moment(r.completed_at)}${took ? ` after ${took.replace(/ /g, "\u00a0")}` : ""}${where}.`;
  }
  if (r.status === "in_progress") return `Being built${where}${r.started_at ? ` · started ${moment(r.started_at)}` : ""}.`;
  if (r.status === "cancelled") return "Cancelled. The build didn't finish.";
  return `Not started${where}.`;
}

/** "6 steps done · 2 h so far" / "9 steps · took 13 min" / "Not started at the inbound station". */
export function workOrderNowText(r: WorkOrder, sum: { passed: number; failed: number; total: number }, now = Date.now()): string {
  const steps = sum.total ? `${sum.passed} of ${sum.total} steps passed` : "";
  if (r.status === "in_progress") {
    const so = r.started_at ? between(r.started_at, new Date(now).toISOString()) : "";
    return [steps || "Being built", so && `${so} so far`].filter(Boolean).join(" · ");
  }
  if (r.status === "complete") {
    const took = between(r.started_at, r.completed_at);
    return [steps || "Built", took && `took ${took}`].filter(Boolean).join(" · ");
  }
  if (r.status === "cancelled") return "Cancelled before it finished";
  const at = stationOf(r.station_id);
  return `Not started${at ? ` at the ${lower(at)}` : ""}`;
}

function WorkOrderNow({ row }: { row: WorkOrder }) {
  const { steps } = useWorkOrderSteps(row);
  const sum = stepSummary(steps);
  const at = row.status === "complete" ? row.completed_at : row.status === "in_progress" ? row.started_at : null;
  const badge = sum.failed ? { label: `${sum.failed} failed`, tone: "bad" as const } : isStuck(row) ? { label: "Stuck", tone: "warn" as const, tip: "In build for over a day" } : null;
  return <NowLine text={workOrderNowText(row, sum)} at={at} badge={badge} tip={workOrderLede(row)} />;
}

function Sections({ row }: { row: WorkOrder }) {
  return (
    <>
      <WorkOrderSteps wo={row} />
      <WorkOrderMeasurements wo={row} />
    </>
  );
}

export const module: TypeModule<WorkOrder> = {
  Sections,
  life: (r) => workOrderLife(r),
  Now: WorkOrderNow,
  tip: "A work order is the job of building one unit, step by step at the factory's stations.",
  // Its steps are the body; the side card keeps the order's own changes.
  activity: "own",
  lede: workOrderLede,
  keyFields: ["serial_id", "part_revision_id", "station_id", "started_at", "completed_at", "took"],
  hiddenFields: ["classification", "simulated", "scenario"],
  facts: (r) => [
    { key: "serial_id", label: "Unit", value: r.serial_id ? <SerialChip id={r.serial_id} /> : null },
    { key: "station_id", label: "Station", value: stationOf(r.station_id) },
    relabel("started_at", "Started"),
    relabel("completed_at", "Finished"),
    { key: "took", label: "Took", value: between(r.started_at, r.completed_at) || null },
    { key: "notes", label: "Notes", value: producerNote(r.notes) ? null : r.notes },
  ],
};
