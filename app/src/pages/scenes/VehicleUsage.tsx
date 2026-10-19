import { useMemo } from "react";
import { InfoTip } from "../../ui/flow";
import { Status } from "../../ui/human";
import type { SurveyArtifact } from "./surveyEvidence";
import { usageAt, usageEvents, type RecordedUsageState } from "./surveyUsage";
import { clock, robotName } from "./words";

/** One vocabulary with Omega Star's vehicle records: "released" reads as Available. */
const WORD: Record<RecordedUsageState, string> = { available: "Available", in_use: "In use", released: "Available" };
const same = (a: RecordedUsageState, b: RecordedUsageState) => WORD[a] === WORD[b];

/** "In use 0:00–1:52, then available": the recorded run in one line (same-instant and repeated states merged). */
export function runStory(artifact: SurveyArtifact): string {
  const steps: { state: RecordedUsageState; at: number }[] = [];
  for (const e of usageEvents(artifact)) {
    const last = steps.at(-1);
    if (last && last.at === e.timeSeconds) steps.pop();
    if (steps.length && same(steps[steps.length - 1].state, e.state)) continue;
    steps.push({ state: e.state, at: e.timeSeconds });
  }
  if (!steps.length) return "";
  return steps.map((s, i) => {
    const next = steps[i + 1];
    const word = i === 0 ? WORD[s.state] : WORD[s.state].toLowerCase();
    return next ? `${word} ${clock(s.at)}–${clock(next.at)}` : `${i ? "then " : ""}${word}${i ? "" : ` from ${clock(s.at)}`}`;
  }).join(", ");
}

/** The vehicle's state at the video's playhead ("Not playing" before playback); the run's story on hover. */
export function VehicleUsage({ artifact, seconds, playing }: { artifact: SurveyArtifact; seconds: number; playing?: boolean }) {
  const story = useMemo(() => runStory(artifact), [artifact]);
  const state = usageAt(artifact, seconds);
  const started = playing || seconds > 0;
  const name = robotName(artifact.robotId);
  const about = `${story ? `Recorded run: ${story}. ` : ""}Playback only: this doesn't move any vehicle.`;
  return <div className="survey-state" aria-label={`${name} during the run`}>
    <span className="survey-state-name">{name}</span>
    <InfoTip label="About this run">{about}</InfoTip>
    {!started ? <span className="survey-state-wait" aria-label="Recorded vehicle state">Not playing</span>
      : state ? <span aria-label="Recorded vehicle state"><Status entity="vehicle" value={state === "released" ? "available" : state} label={`${WORD[state]} · ${clock(seconds)}`} tone={state === "in_use" ? "info" : "neutral"} /></span>
        : <span className="muted" aria-label="Recorded vehicle state">No recorded state at {clock(seconds)}</span>}
  </div>;
}
