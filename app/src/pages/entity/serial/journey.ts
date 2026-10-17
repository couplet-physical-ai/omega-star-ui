// The server's Journey for one serial (GET /serials/{id}/journey), read as it is: the stages the
// rail groups, the people and time the People & time table shows, and the steps. Same URL as the
// Journey page, so both share one cached answer. Only the fields this page reads are typed.

import { useQuery } from "../../../omega/data";

export interface JStage {
  key: string;
  label: string;
  section: string;
  state: "done" | "current" | "pending" | string;
  at: string | null;
  detail: string;
}
export interface JUnit {
  depth: number;
  serial_id: string;
  serial_no: string;
  part_name: string;
  status: string;
  role: string;
  parent_serial_no: string | null;
}
export interface JCrew {
  name: string;
  kind: string;
  seconds: number | null;
  started_at?: string | null;
  ended_at?: string | null;
}
export interface JStep {
  serial_no: string;
  step_code: string;
  station: string | null;
  result?: string;
  performed_by: string | null;
  actor: string | null;
  started_at?: string | null;
  occurred_at: string;
  duration_s?: number | null;
  crew?: JCrew[];
}
export interface JWorker {
  name: string;
  kind: string;
  steps: string[];
  stations: string[];
  serials: string[];
  first_at: string | null;
  last_at: string | null;
  total_s: number | null;
}
export interface JTest {
  name?: string;
  step_code?: string;
  value?: number | null;
  unit?: string | null;
  pass?: boolean | null;
  at?: string | null;
  occurred_at?: string | null;
  serial_no?: string;
  [k: string]: unknown;
}
export interface JourneyData {
  serial_id: string;
  serial_no: string;
  status: string;
  journey_status: string;
  status_since: string | null;
  stages: JStage[];
  units?: JUnit[];
  steps?: JStep[];
  people?: JWorker[];
  tests?: JTest[];
  /** Read only to date the stages an older server leaves undated (journey/evidence). */
  moves?: { kind?: string | null; at: string; to?: string | null }[];
  deployment?: { scans?: { at: string }[]; installs?: { from: string }[]; logistics?: { kind?: string | null; at: string; to?: string | null }[] } | null;
}

/** Anything that can move a stage; the cached answer refreshes on their sync events. */
export const JOURNEY_TYPES = [
  "serials", "stock_moves", "genealogy_edges", "genealogy_events", "step_executions", "installed_assets", "scans", "lots",
  "provisionings", "commissionings", "ems_links",
];

export const journeyPath = (serialId: string) => `/serials/${encodeURIComponent(serialId)}/journey`;

/** A server without the endpoint (or a proxy page) can answer something else: only a journey counts. */
export const isJourneyData = (d: unknown): d is JourneyData => Array.isArray((d as JourneyData | undefined)?.stages);

export function useSerialJourney(serialId: string | null, enabled = true) {
  const q = useQuery<JourneyData>(serialId ? journeyPath(serialId) : null, undefined, { types: JOURNEY_TYPES, maxAgeMs: 5000, enabled });
  return { ...q, data: isJourneyData(q.data) ? q.data : undefined };
}
