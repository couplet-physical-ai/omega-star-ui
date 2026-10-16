import type { SurveyArtifact } from "./surveyEvidence";

/** Recorded, simulated usage of the artifact's own robot/run/site; not live fleet status. */
export type RecordedUsageState = "available" | "in_use" | "released";
export interface RecordedUsageEvent {
  id: string; state: RecordedUsageState; occurredAt: string; timeSeconds: number; sequence: number;
  resourceId: string; sourceRunId: string; sourceSiteId: string;
  kind: string; classification: "simulated"; modeled: true;
}

const SHA = /^[0-9a-f]{64}$/;
const ISO = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
function time(v: unknown): number {
  if (typeof v !== "string") return NaN;
  const fields = ISO.exec(v);
  if (!fields) return NaN;
  const [year, month, day, hour, minute, second] = fields.slice(1, 7).map(Number);
  const local = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return local.toISOString().slice(0, 19) === v.slice(0, 19) ? Date.parse(v) : NaN;
}
const isState = (v: unknown): v is RecordedUsageState => v === "available" || v === "in_use" || v === "released";

function sameSource(row: Record<string, unknown>, artifact: SurveyArtifact): boolean {
  return row.resource_id === artifact.robotId && row.run_id === artifact.runId && row.site_id === artifact.sourceSiteId;
}

function validEventIdentity(row: Record<string, unknown>): boolean {
  return row.modeled === true && row.classification === "simulated" && isState(row.state)
    && typeof row.id === "string" && SHA.test(row.id) && text(row.kind);
}

function validEvent(row: Record<string, unknown>): boolean {
  return validEventIdentity(row) && Number.isSafeInteger(row.sequence) && (row.sequence as number) >= 0
    && Number.isFinite(time(row.occurred_at)) && Array.isArray(row.evidence) && row.evidence.every(text);
}

function event(row: Record<string, unknown>, start: number): RecordedUsageEvent {
  return { id: row.id as string, state: row.state as RecordedUsageState,
    occurredAt: row.occurred_at as string, timeSeconds: (time(row.occurred_at) - start) / 1000,
    sequence: row.sequence as number, resourceId: row.resource_id as string,
    sourceRunId: row.run_id as string, sourceSiteId: row.site_id as string,
    kind: row.kind as string, classification: "simulated", modeled: true };
}

function ordered(events: RecordedUsageEvent[]): boolean {
  return events.every((e, index) => index === 0 || e.sequence > events[index - 1].sequence);
}

/** Only modeled simulated events with matching resource, source run and source site are usable. */
export function usageEvents(artifact: SurveyArtifact): RecordedUsageEvent[] {
  if (artifact.classification !== "simulated" || artifact.provenance !== "recorded_simulation") return [];
  const start = time(artifact.capturedAt);
  if (!Number.isFinite(start) || !Array.isArray(artifact.modeledResourceUsage)) return [];
  if (artifact.modeledResourceUsage.length > 1000) return [];
  return matchingEvents(artifact, start);
}

function matchingEvents(artifact: SurveyArtifact, start: number): RecordedUsageEvent[] {
  const events: RecordedUsageEvent[] = [];
  for (const raw of artifact.modeledResourceUsage) {
    if (!record(raw) || !sameSource(raw, artifact)) continue;
    // A corrupt event for this robot/run/site invalidates its whole modeled timeline.
    if (!validEvent(raw)) return [];
    events.push(event(raw, start));
  }
  events.sort((a, b) => a.timeSeconds - b.timeSeconds || a.sequence - b.sequence);
  return ordered(events) ? events : [];
}

/** Playback seconds relative to capture start; null means no recorded state at this instant. */
export function usageAt(artifact: SurveyArtifact, timeSeconds: number): RecordedUsageState | null {
  if (!Number.isFinite(timeSeconds)) return null;
  let state: RecordedUsageState | null = null;
  for (const e of usageEvents(artifact)) {
    if (e.timeSeconds > timeSeconds) break;
    state = e.state;
  }
  return state;
}
