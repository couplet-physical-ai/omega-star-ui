// Commissioning in words: a checklist (✓ + the check's own title, the note as prose, codes and
// hashes in the tooltip) and a unit's runs, newest first: the current run with its checks, earlier
// runs (a soak test repeats it dozens of times) folded into one line that opens a table.

import { useMemo } from "react";
import { Check, ChevronRight, Circle, Minus, X } from "lucide-react";
import type { ChecklistItem, Commissioning } from "../../../omega/data";
import { Badge, type Tone } from "../../../ui/flow";
import { checkName, describeActor } from "../../../ui/human";
import { whoOf } from "../history";
import { EntityChip, Section } from "../parts";
import { actorOf, between, checkNote, checkTitle, clock, moment, utcTip } from "./words";
import "./serial.css";

const MARK = { pass: Check, fail: X, na: Minus } as const;

function byOf(c: ChecklistItem) {
  const b = (c.by ?? null) as { agent_id?: string; person_id?: string } | string | null;
  if (!b) return null;
  if (typeof b === "string") return { kind: "person", name: b };
  return actorOf({ personId: b.person_id ?? null, agentId: b.agent_id ?? null });
}

/**
 * One run's checks, in order, one line each (DESIGN §1.4): ✓ + the check's own words, the time. The ✓ already
 * says "passed" (the section badge says "4 of 4 passed"); the note, who did it and the code sit in the hover. A
 * failed check keeps its note on the line: that is what someone needs to read. A person is named when they change.
 */
export function Checklist({ items, showWho = true }: { items: readonly ChecklistItem[]; showWho?: boolean }) {
  if (!items.length) return <p className="ent-empty">No checks recorded yet.</p>;
  let prev: string | null = null;
  return (
    <ul className="es-checks" aria-label="Checks">
      {items.map((c) => {
        const Icon = MARK[c.status as keyof typeof MARK] ?? Circle;
        const note = checkNote(c);
        const actor = byOf(c);
        const person = showWho ? whoOf(actor) : null;
        const who = person && person !== prev ? person : null;
        prev = person;
        const word = c.status === "pass" ? "passed" : c.status === "fail" ? "failed" : c.status === "na" ? "not applicable" : "not done yet";
        const tip = [note?.tip ?? note?.text, actor && describeActor(actor).title, c.code].filter(Boolean).join("\n");
        return (
          <li key={c.code} className="es-check" data-status={c.status}>
            <span className="es-check-mark" aria-hidden><Icon size={14} strokeWidth={c.status === "pass" || c.status === "fail" ? 3 : 2} /></span>
            <span className="es-check-line">
              <span className="es-check-title" title={tip || undefined}>{checkTitle(c) || checkName(c.code)}</span>
              <span className="sr-only">: {word}</span>
              {c.status === "fail" && note && <span className="es-check-note" title={note.tip}>{note.text}</span>}
              {who && <span className="es-check-who">{who}</span>}
            </span>
            {c.at && <time className="es-check-when" dateTime={c.at} title={utcTip(c.at)}>{clock(c.at)}</time>}
          </li>
        );
      })}
    </ul>
  );
}

export interface Run {
  c: Commissioning;
  /** 1 = the oldest. */
  n: number;
  of: number;
}

/** A unit's runs, newest first, numbered from the oldest. */
export function runsOf(cxs: readonly Commissioning[]): Run[] {
  const asc = [...cxs].sort((a, b) => (a.created_at ?? a.id).localeCompare(b.created_at ?? b.id));
  return asc.map((c, i) => ({ c, n: i + 1, of: asc.length })).reverse();
}

const passed = (c: Commissioning) => c.checklist.filter((i) => i.status === "pass").length;

/** "Passed Oct 15, 12:40 (31 s)" / "Failed …" / "In progress · 2 of 4 checks". */
export function runOutcome(c: Commissioning): string {
  if (c.status === "open") return `In progress · ${passed(c)} of ${c.checklist.length} checks`;
  const took = between(c.created_at, c.completed_at);
  const at = c.completed_at ? ` ${moment(c.completed_at)}` : "";
  return `${c.status === "failed" ? "Failed" : "Passed"}${at}${took ? ` (${took})` : ""}`;
}

/** "Run 35 of 35 · current" ("Commissioning" when there is only one). */
export const runLabel = (r: Run, current: boolean) => (r.of > 1 ? `Run ${r.n} of ${r.of}${current ? " · current" : ""}` : current ? "Current run" : "Commissioning");

export function EarlierRuns({ runs, label }: { runs: Run[]; label?: string }) {
  const soak = runs.length >= 4;
  return (
    <details className="es-runs-fold">
      <summary><ChevronRight size={14} aria-hidden /> {label ?? `${runs.length} earlier ${soak ? "soak " : ""}run${runs.length === 1 ? "" : "s"}`}</summary>
      <div className="es-table-wrap">
        <table className="es-table es-stack">
          <thead><tr><th>Run</th><th>Opened</th><th>Finished</th><th className="num">Checks</th><th><span className="sr-only">Record</span></th></tr></thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.c.id}>
                <td>Run {r.n}</td>
                <td className="es-num" data-label="Opened" title={utcTip(r.c.created_at)}>{moment(r.c.created_at)}</td>
                <td className="es-num" data-label="Finished">{r.c.status === "open" ? "Still open" : <>{r.c.status === "failed" ? <span className="es-bad">Failed </span> : null}{r.c.completed_at ? clock(r.c.completed_at) : ""}</>}</td>
                <td className="num" data-label="Checks">{passed(r.c)} of {r.c.checklist.length}</td>
                <td className="num es-stack-act"><EntityChip type="commissioning" id={r.c.id} label="Open" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** "4 of 4 passed" / "1 failed" / "2 of 4 done": the run's result as one badge. */
export function runBadge(c: Commissioning): { label: string; tone: Tone } {
  const n = c.checklist.length;
  const failed = c.checklist.filter((i) => i.status === "fail").length;
  if (c.status === "failed" || failed) return { label: `${failed || 1} failed`, tone: "bad" };
  if (c.status === "open") return { label: `${passed(c)} of ${n} done`, tone: "info" };
  return { label: n ? `${passed(c)} of ${n} passed` : "Passed", tone: "good" };
}

/**
 * The unit's commissioning checks (DESIGN §5 serial "Checks"): the current run's checklist, earlier runs folded.
 * Collapsed, with the result as its badge; it opens itself when a check failed.
 */
export function CommissioningRuns({ cxs, title = "Checks", showChecks = true }: { cxs: readonly Commissioning[]; title?: string; showChecks?: boolean }) {
  const runs = useMemo(() => runsOf(cxs), [cxs]);
  if (!runs.length) return null;
  const cur = runs.find((r) => r.c.status === "open") ?? runs[0];
  const earlier = runs.filter((r) => r !== cur);
  const badge = runBadge(cur.c);
  return (
    <Section
      title={title} id="checks" className="es-sec" defaultOpen={badge.tone === "bad"}
      badges={<Badge tone={badge.tone} plain tip={runOutcome(cur.c)}>{badge.label}</Badge>}
    >
      <p className="es-run-head">
        <span className="es-muted es-num">{runs.length > 1 ? `${runLabel(cur, true)} · ` : ""}{runOutcome(cur.c)}</span>
        <EntityChip type="commissioning" id={cur.c.id} label="Open run" />
      </p>
      {showChecks && <Checklist items={cur.c.checklist} showWho={false} />}
      {earlier.length > 0 && <EarlierRuns runs={earlier} />}
    </Section>
  );
}
