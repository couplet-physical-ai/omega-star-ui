// The lifecycle stepper at the top of record pages: where this thing is in its life, with a date under
// each step it reached. P3 units use P3_LIFE; other records pass their own stages.

import { Check, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { day } from "../human/format";
import { Tip } from "../human/Tip";
import { cx } from "./util";

export type LifeState = "done" | "current" | "upcoming" | "skipped" | "problem";

export interface LifeStage {
  key: string;
  /** 1-2 words. */
  label: string;
  /** Derived from `current` when omitted. */
  state?: LifeState;
  /** When it reached this stage (shown as "Oct 16"); a string is shown as given. */
  date?: string | number | Date | null;
  /** Shown instead of the date ("2 of 9", "ETA Oct 21"). */
  note?: ReactNode;
  hint?: ReactNode;
}

/** A P3 unit's life: Parts → Build → Ship → Install → Commission → Operate. Keys = entity/lifecycle's StageId. */
export const P3_LIFE: readonly LifeStage[] = [
  { key: "procure", label: "Parts" },
  { key: "build", label: "Build" },
  { key: "ship", label: "Ship" },
  { key: "deploy", label: "Install" },
  { key: "commission", label: "Commission" },
  { key: "operate", label: "Operate" },
];

/** Fill in states from the current key: before it done, it current, after it upcoming. Explicit states win. */
export function lifeStates(stages: readonly LifeStage[], current?: string | null): (LifeStage & { state: LifeState })[] {
  const at = current ? stages.findIndex((s) => s.key === current) : -1;
  return stages.map((s, i) => ({ ...s, state: s.state ?? (at < 0 ? "upcoming" : i < at ? "done" : i === at ? "current" : "upcoming") }));
}

const WORD: Record<LifeState, string> = { done: "done", current: "now", upcoming: "not yet", skipped: "skipped", problem: "needs a look" };

/** "Oct 16" this year, "Oct 16, 2025" otherwise; non-date strings pass through ("ETA soon"). */
const thisYear = (s: string) => s.replace(new RegExp(`, ${new Date().getFullYear()}$`), "");
const dateText = (d: LifeStage["date"]) => {
  if (d === null || d === undefined || d === "") return "";
  if (typeof d === "number" || d instanceof Date) return thisYear(day(d));
  return /^\d{4}-\d{2}-\d{2}/.test(d) && Number.isFinite(Date.parse(d)) ? thisYear(day(d)) : d;
};

export interface LifetimeProps {
  stages: readonly LifeStage[];
  /** The stage the record is in now. */
  current?: string | null;
  /** Names the stepper: "Life of P3 #0006". */
  label?: string;
  className?: string;
}

/** A horizontal stepper: ✓ done, ● now, ○ not yet, ! problem; the date (or note) under each. */
export function Lifetime({ stages, current, label = "Lifetime", className }: LifetimeProps) {
  const rows = lifeStates(stages, current);
  if (!rows.length) return null;
  return (
    <ol className={cx("f-life", className)} aria-label={label} style={{ "--n": rows.length } as React.CSSProperties}>
      {rows.map((s) => {
        const sub = s.note ?? dateText(s.date);
        const step = (
          <span className="f-life-step" tabIndex={s.hint ? 0 : undefined}>
            <span className="f-life-dot" aria-hidden>
              {s.state === "done" && <Check size={11} strokeWidth={3} />}
              {s.state === "problem" && <TriangleAlert size={11} strokeWidth={2.5} />}
            </span>
            <span className="f-life-label">{s.label}</span>
            <span className="f-life-sub">{sub || "\u00a0"}</span>
            <span className="sr-only">, {WORD[s.state]}</span>
          </span>
        );
        return (
          <li key={s.key} className={cx("f-life-item", `is-${s.state}`)} aria-current={s.state === "current" ? "step" : undefined}>
            {s.hint ? <Tip content={s.hint}>{step}</Tip> : step}
          </li>
        );
      })}
    </ol>
  );
}
