import { useMemo } from "react";
import type { SurveyArtifact } from "./surveyEvidence";
import { usageAt, usageEvents, type RecordedUsageState } from "./surveyUsage";

const LABEL: Record<RecordedUsageState, string> = { available: "Available", in_use: "In use", released: "Released" };

export function VehicleUsage({ artifact, seconds }: { artifact: SurveyArtifact; seconds: number }) {
  const events = useMemo(() => usageEvents(artifact), [artifact]);
  const state = usageAt(artifact, seconds);
  const last = events.at(-1);
  return <section className="survey-usage" aria-label="Recorded vehicle use">
    <div className="survey-usage-head"><h3>{artifact.robotId}</h3>
      <span className={`survey-use-state ${state === "in_use" ? "on" : ""}`} aria-label="Recorded vehicle state">{state ? LABEL[state] : "Unknown"}</span>
    </div>
    <p className="muted">Recorded vehicle use at {seconds.toFixed(1)} s{artifact.contentType === "video/mp4" ? " · follows video playback" : " · capture start"}.
      {last && <> Last recorded state: <strong>{LABEL[last.state]}</strong>.</>}</p>
    <p className="survey-caveat">Modeled simulation evidence, not live fleet status. Playing or opening a survey does not dispatch or change a vehicle.</p>
    {events.length === 0 ? <p className="muted">No validated modeled usage events for this vehicle in this capture.</p> :
      <ol className="survey-events">{events.map((event) => <li key={event.id}>
        <strong>{LABEL[event.state]}</strong><span>{event.timeSeconds.toFixed(1)} s</span>
        <time dateTime={event.occurredAt}>{event.occurredAt.replace("T", " ")}</time>
      </li>)}</ol>}
  </section>;
}
