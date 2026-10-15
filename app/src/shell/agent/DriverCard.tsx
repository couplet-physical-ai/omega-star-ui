// Someone else's hands on a page, drawn inside the agent pane's conversation (port of Copper's
// DriveCard.swift): a Jev run, an agent on the MCP server calling tools one by one (Claude Code),
// the pane's own runs when they show as cards. Who, on what goal, what it last said it was doing,
// the newest steps as they land with their times, a ticking clock, and Stop. "Details" opens the
// whole list. A finished card stays where it happened, with how it ended.

import { useState } from "react";
import { Bot, ChevronDown, CircleCheck, CircleAlert, CircleStop, Square } from "lucide-react";
import type { DriverRun, DriverStep } from "./types";
import { fmtMs, fmtSpan, runFailed, since, statusLine, stepWords } from "./format";
import { driverStore, useDrivers, useNow } from "./store";

/** Steps shown folded: the newest few. */
const FOLDED = 3;

/** One driver step as a line: what was done, its time, an error in --bad under it. */
export function DriverStepRow({ step }: { step: DriverStep }) {
  const failed = !step.ok;
  return (
    <div className={`dc-step ${failed ? "failed" : ""}`} title={step.reason ?? undefined}>
      <span className="dc-step-words">
        {stepWords(step)}
        {step.pageChanged && <span className="ag-faint"> → page changed</span>}
        {failed && step.error && <span className="dc-step-error">{step.error.split("\n")[0]}</span>}
      </span>
      {step.ms > 0 && <span className="ag-ms">{fmtMs(step.ms)}</span>}
    </div>
  );
}

export function DriverCard({ run }: { run: DriverRun }) {
  const [open, setOpen] = useState(false);
  const drivers = useDrivers();
  const live = run.state !== "ended";
  const now = useNow(live);
  const stoppedByYou = drivers.stopped.has(run.id);
  const failed = runFailed(run);

  const elapsed = live ? since(run.since, now) : Math.max(0, (Date.parse(run.ended ?? "") || now) - (Date.parse(run.since) || now));
  const byline = [run.byline, run.tab?.title].filter(Boolean).join(" · ") || (live ? "is driving" : "drove a tab");
  const shown = open ? run.steps : run.steps.slice(-FOLDED);

  return (
    <section className={`drive-card ${live ? "live" : "ended"}`} data-run={run.id} aria-label={`${run.name} run`}>
      <header className="dc-head">
        <span className="dc-avatar" aria-hidden>
          {run.kind === "jev" ? <Bot size={12} /> : run.name.charAt(0).toUpperCase()}
        </span>
        <div className="dc-who">
          <div className="dc-name">{run.name}</div>
          <div className="dc-byline">{byline}</div>
        </div>
        <span className={`dc-clock ${live ? "live" : ""}`}>{fmtSpan(elapsed / 1000)}</span>
        {live && (
          <button
            type="button"
            className="dc-stop"
            aria-label={`Stop ${run.name}`}
            title={run.kind === "jev" ? "Stop the run" : "Take the app back — its next calls are refused"}
            onClick={() => void driverStore.stop(run.id)}
          >
            <Square size={8} fill="currentColor" aria-hidden /> Stop
          </button>
        )}
      </header>

      {run.goal && <div className="dc-goal">{run.goal}</div>}
      {run.reason && run.kind !== "jev" && <div className="dc-reason">{run.reason}</div>}

      {shown.length > 0 && (
        <div className="dc-steps">
          {open && run.steps.length > 0
            ? run.steps.map((s, i) => (
                <div key={`${s.at}-${i}`} className="dc-numbered">
                  <span className="dc-n">{i + 1}</span>
                  <div>
                    <DriverStepRow step={s} />
                    {(s.reason || s.operation || s.probability != null || s.candidates?.length) && (
                      <div className="dc-detail">
                        {s.operation && <span className="dc-chip">{s.operation}</span>}
                        {s.probability != null && <span>{Math.round(s.probability * 100)}% sure</span>}
                        {s.reason && <span>{s.reason}</span>}
                        {s.candidates?.length ? <span>Offered: {s.candidates.join(", ")}</span> : null}
                      </div>
                    )}
                  </div>
                </div>
              ))
            : shown.map((s, i) => <DriverStepRow key={`${s.at}-${i}`} step={s} />)}
        </div>
      )}
      {(run.steps.length > FOLDED || open) && (
        <button type="button" className="dc-details" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Fewer details" : `Details · all ${run.steps.length} steps`}
          <ChevronDown size={10} className={open ? "flip" : ""} aria-hidden />
        </button>
      )}

      <footer className="dc-foot">
        {live ? (
          <span className={`dc-dot ${run.state === "thinking" ? "breathing" : ""}`} aria-hidden />
        ) : failed ? (
          <CircleAlert size={12} className="ag-bad" aria-hidden />
        ) : run.status === "stopped" ? (
          <CircleStop size={12} aria-hidden />
        ) : (
          <CircleCheck size={12} aria-hidden />
        )}
        <span className={`dc-status ${failed ? "ag-bad" : ""}`}>{statusLine(run, stoppedByYou)}</span>
        {run.refused ? <span className="ag-faint">· {run.refused} refused</span> : null}
        <span className="dc-spacer" />
        {stoppedByYou && (
          <button type="button" className="dc-resume" title="Accept the agent's calls again now" onClick={() => void driverStore.resume(run.id)}>
            Let it back in
          </button>
        )}
      </footer>
    </section>
  );
}
