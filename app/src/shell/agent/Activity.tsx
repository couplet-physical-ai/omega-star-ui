// What the agent did on the way to an answer, folded to one quiet row (port of Copper's
// AgentActivity.swift). A question can take a dozen tool calls; shown one chip each they push
// the answer off the screen and read like a log. Instead: one line under the question — "Worked
// for 4 s · 3 steps" — that opens to the steps, each in words with its time, a failure in
// --bad. While it runs, the line is the step in flight, shimmering, with a clock. A Jev run the
// agent started nests its own steps under the step that asked for it.

import { useState } from "react";
import {
  Bot, ChevronRight, CircleCheck, Eye, LayoutDashboard, MousePointerClick, PenLine, Plug, Table,
  TriangleAlert, Wrench, type LucideIcon,
} from "lucide-react";
import type { AgentItem, DriverRun } from "./types";
import { fmtMs, fmtSpan, plainTool, runFailed, since, statusLine, stepWords } from "./format";
import { findRun, useDrivers, useNow } from "./store";
import { DriverStepRow } from "./DriverCard";

/** One question's activity: its steps and the model's words between them. */
export interface ActivityGroup {
  /** The first item's id: stable while the turn grows. */
  id: string;
  items: AgentItem[];
  /** ISO time the question was asked. */
  started: string;
  running: boolean;
}

export type Block =
  | { type: "user"; item: AgentItem }
  | { type: "answer"; item: AgentItem }
  | { type: "note"; item: AgentItem }
  | { type: "activity"; group: ActivityGroup }
  | { type: "drive"; item: AgentItem }
  /** An outside driver's card not tied to an item, placed where it began. */
  | { type: "run"; run: DriverRun }
  /** Asked, and nothing back yet. */
  | { type: "thinking"; started: string };

export const blockKey = (b: Block): string => {
  switch (b.type) {
    case "activity":
      return `activity-${b.group.id}`;
    case "run":
      return `run-${b.run.id}`;
    case "thinking":
      return "thinking";
    default:
      return b.item.id;
  }
};

export const groupSteps = (g: ActivityGroup) => g.items.filter((i) => i.kind === "tool");
export const groupFailures = (g: ActivityGroup) => groupSteps(g).filter((i) => !i.ok && !i.running).length;
export const groupWarnings = (g: ActivityGroup) => groupSteps(g).filter((i) => i.ok && i.warning).length;

/** When the last step ended (ms since epoch). */
export function groupEnded(g: ActivityGroup): number {
  let end = Date.parse(g.started) || 0;
  for (const i of g.items) {
    const at = Date.parse(i.at);
    if (!Number.isFinite(at)) continue;
    end = Math.max(end, i.kind === "tool" ? at + i.ms : at);
  }
  return end;
}

/** "Worked for 12 s · 6 steps" (the failure part is drawn separately). */
export function workedFor(g: ActivityGroup): string {
  const n = groupSteps(g).length;
  const secs = (groupEnded(g) - (Date.parse(g.started) || 0)) / 1000;
  return `Worked for ${fmtSpan(secs)} · ${n} step${n === 1 ? "" : "s"}`;
}

/**
 * The transcript as drawn: the flat item list with each question's steps folded into one
 * activity, and outside drivers' cards (not tied to an item) placed where they began.
 */
export function buildBlocks(items: AgentItem[], busy: boolean, runs: DriverRun[] = []): Block[] {
  const out: Block[] = [];
  let turnStart = items[0]?.at ?? new Date().toISOString();
  let current: number | null = null; // index in `out` of this question's open activity
  let lastUser = -1;

  // Where each untied card goes: before the first item that landed after it began.
  const at = (iso: string) => Date.parse(iso) || 0;
  const slots = new Map<number, DriverRun[]>();
  for (const r of runs) {
    let i = items.findIndex((it) => at(it.at) > at(r.since));
    if (i < 0) i = items.length;
    slots.set(i, [...(slots.get(i) ?? []), r]);
  }
  const placeRuns = (i: number) => {
    for (const run of slots.get(i) ?? []) {
      out.push({ type: "run", run });
      current = null;
    }
  };

  const fold = (item: AgentItem) => {
    const b = current !== null ? out[current] : null;
    if (b && b.type === "activity") b.group.items.push(item);
    else {
      out.push({ type: "activity", group: { id: item.id, items: [item], started: turnStart, running: false } });
      current = out.length - 1;
    }
  };

  items.forEach((item, i) => {
    placeRuns(i);
    switch (item.kind) {
      case "user":
        out.push({ type: "user", item });
        turnStart = item.at;
        current = null;
        lastUser = out.length - 1;
        break;
      case "tool":
        fold(item);
        break;
      case "assistant":
        if (item.aside) fold(item);
        else {
          current = null;
          out.push({ type: "answer", item });
        }
        break;
      case "note":
        // A quiet note in the middle of the work folds into it; a failure is always a callout
        // you can't miss, and context before the first step ("About …") stands on its own.
        if (item.ok && current !== null) fold(item);
        else {
          current = null;
          out.push({ type: "note", item });
        }
        break;
      case "drive":
        // Tools arriving after this card belong below it, not folded back above it.
        current = null;
        out.push({ type: "drive", item });
        break;
    }
  });
  placeRuns(items.length);

  // Only the newest question can still be running.
  if (busy) {
    let running: number | null = null;
    for (let i = out.length - 1; i > lastUser; i--) {
      const b = out[i];
      if (b.type === "activity" && b.group.items.some((x) => x.running)) {
        running = i;
        break;
      }
    }
    if (running === null && current !== null && current > lastUser) running = current;
    const b = running !== null ? out[running] : null;
    if (b && b.type === "activity") b.group.running = true;
    else out.push({ type: "thinking", started: turnStart });
  }
  return out;
}

/** An icon per tool, by name prefix. */
export function toolIcon(tool: string): LucideIcon {
  if (tool.includes("__")) return Plug;
  if (/^page_(click|type|press|scroll|select|drag|hover)/.test(tool)) return MousePointerClick;
  if (tool.startsWith("page_")) return Eye;
  if (tool.startsWith("omega_")) return LayoutDashboard;
  if (tool.startsWith("jev_")) return Bot;
  if (/^(sheet|inventory|orders)_/.test(tool)) return Table;
  if (tool.startsWith("canvas_")) return PenLine;
  return Wrench;
}

/** A small ring spinner. */
export const Ring = ({ size = 10 }: { size?: number }) => (
  <span className="ag-ring" style={{ width: size, height: size }} aria-hidden />
);

/** The step in flight, in words; a Jev run under it says its own latest move. */
function currentLine(g: ActivityGroup, status: string, run: (id?: string) => DriverRun | undefined): string {
  const step = [...groupSteps(g)].reverse().find((s) => s.running);
  if (!step) return status || "Thinking…";
  const title = step.title || plainTool(step.tool);
  const r = run(step.run);
  const last = r?.steps[r.steps.length - 1];
  return last ? `${title} · ${stepWords(last)}` : `${title}…`;
}

/** The failed step's reason: its warning, else the "→ …" line of its result. */
export function stepError(item: AgentItem): string {
  if (item.warning) return item.warning;
  if (item.ok) return "";
  const last = item.text.split("\n").pop() ?? "";
  return last.startsWith("→") ? last.slice(1).trim() : "";
}

export function Activity({ group, status }: { group: ActivityGroup; status: string }) {
  const [open, setOpen] = useState(false);
  const drivers = useDrivers();
  const now = useNow(group.running);
  const run = (id?: string) => findRun(drivers, id);
  const failures = groupFailures(group);
  const warnings = groupWarnings(group);
  const trouble = failures > 0 ? ` · ${failures} failed` : warnings > 0 ? ` · ${warnings} with errors` : "";
  const current = group.running ? currentLine(group, status, run) : "";
  const clock = `· ${fmtSpan(since(group.started, now) / 1000)}`;

  return (
    <div className={`ag-activity ${group.running ? "running" : ""}`}>
      <button
        type="button"
        className="ag-activity-head"
        aria-expanded={open}
        aria-label={group.running ? `${current} ${clock}` : workedFor(group) + trouble}
        title={open ? "Hide the steps" : "Show the steps"}
        onClick={() => setOpen((o) => !o)}
      >
        {group.running ? (
          <>
            <Ring />
            <span className="ag-shimmer" data-testid="activity-current">{current}</span>
            <span className="ag-clock">{clock}</span>
          </>
        ) : (
          <>
            {failures > 0 ? <TriangleAlert className="ag-bad" size={12} aria-hidden /> : <CircleCheck size={12} aria-hidden />}
            <span>
              {workedFor(group)}
              {trouble && <span className="ag-bad">{trouble}</span>}
            </span>
          </>
        )}
        <ChevronRight size={11} className={`ag-chev ${open ? "open" : ""}`} aria-hidden />
      </button>
      {open && (
        <ol className="ag-steps" aria-label="Steps">
          {group.items.map((item) =>
            item.kind === "tool" ? (
              <Step key={item.id} item={item} run={run(item.run)} />
            ) : (
              <li key={item.id} className={`ag-aside ${item.kind === "note" && !item.ok ? "ag-bad" : ""}`}>
                {item.text}
              </li>
            ),
          )}
        </ol>
      )}
    </div>
  );
}

function Step({ item, run }: { item: AgentItem; run?: DriverRun }) {
  const failed = !item.ok && !item.running;
  const Icon = toolIcon(item.tool);
  const error = stepError(item);
  const last = run?.steps[run.steps.length - 1];
  return (
    <li className={`ag-step ${failed ? "failed" : ""}`} title={item.text}>
      <div className="ag-step-line">
        <Icon size={13} className="ag-step-icon" aria-hidden />
        <div className="ag-step-words">
          <div className="ag-step-title">
            {item.title || plainTool(item.tool)}
            {run && last && <span className="ag-step-phase"> · {stepWords(last)}</span>}
          </div>
          {error && <div className="ag-step-error">{error}</div>}
        </div>
        {item.running ? <Ring size={9} /> : item.ms > 0 ? <span className="ag-ms">{fmtMs(item.ms)}</span> : null}
      </div>
      {run && <NestedRun run={run} />}
    </li>
  );
}

/** A Jev run this step started: its moves, folded to lines, under it. */
function NestedRun({ run }: { run: DriverRun }) {
  const shown = run.steps.slice(-8);
  const hidden = run.steps.length - shown.length;
  return (
    <div className="ag-nested">
      {hidden > 0 && <div className="ag-faint">{hidden} earlier steps</div>}
      {shown.map((s, i) => (
        <DriverStepRow key={`${s.at}-${i}`} step={s} />
      ))}
      {run.state === "ended" && <div className={runFailed(run) ? "ag-bad" : "ag-faint"}>{statusLine(run, false)}</div>}
    </div>
  );
}

/** Asked, nothing back yet: the status shimmering, with the question's clock. */
export function Thinking({ started, status }: { started: string; status: string }) {
  const now = useNow(true);
  return (
    <div className="ag-activity running">
      <div className="ag-activity-head" role="status">
        <Ring />
        <span className="ag-shimmer" data-testid="activity-current">{status || "Thinking…"}</span>
        <span className="ag-clock">· {fmtSpan(since(started, now) / 1000)}</span>
      </div>
    </div>
  );
}
