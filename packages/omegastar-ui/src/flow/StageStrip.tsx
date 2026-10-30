// The process strip a list page (and every Dashboard) leads with: ordered stages with counts, the
// selected one filters the list. Toggle buttons in one tab stop (arrow keys move), so it reads as one control.

import { ChevronRight, X } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Tip } from "../human/Tip";
import { Badge, type Tone } from "./Badge";
import { cx, fmtCount } from "./util";

export interface Stage {
  key: string;
  /** 1-2 words: "Expected", "Received", "In build". */
  label: string;
  count?: number | null;
  /** A badge on the stage: a number ("3" → "3 late" with attentionLabel) or your own node. */
  attention?: number | ReactNode;
  /** Words after an attention number ("late", "on hold"). */
  attentionLabel?: string;
  /** Tone of the attention badge (default warn). */
  attentionTone?: Tone;
  /** What the stage means, on hover / focus. */
  hint?: ReactNode;
  disabled?: boolean;
}

export interface StageStripProps {
  stages: readonly Stage[];
  /** The selected stage key (filter), or null for none. */
  value?: string | null;
  /** Click a stage → its key; click the selected one again (or Clear) → null. Without it the strip is read-only. */
  onSelect?(key: string | null): void;
  /** Names the control for screen readers: "Lot stages". */
  label: string;
  /** The noun for counts in accessible names: "lot" → "Received, 10 lots". */
  noun?: string;
  /** Hide the "Show all" clear button (e.g. when the page has its own). */
  noClear?: boolean;
  /** The page's one quiet filter row under the strip: search, a Filter menu, a view switch (right-aligned). */
  tools?: ReactNode;
  /** Draw › between stages (default). `false` for a set that isn't a sequence (machines, sites). */
  arrows?: boolean;
  className?: string;
}

const pl = (n: number, noun: string) => `${fmtCount(n)} ${n === 1 ? noun : noun.endsWith("s") ? noun : `${noun}s`}`;

// Columns under 560 px: 4 → 2 × 2, 7 → 4 + 3; never a lone stage on its own line where avoidable.
const NARROW_COLS: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 2, 5: 3, 6: 3, 7: 4 };

/** Accessible name of one stage: "Received, 10 lots, 3 late". */
export function stageName(s: Stage, noun = "item"): string {
  const parts = [s.label];
  if (typeof s.count === "number") parts.push(pl(s.count, noun));
  if (typeof s.attention === "number" && s.attention > 0) parts.push(`${fmtCount(s.attention)}${s.attentionLabel ? ` ${s.attentionLabel}` : " need a look"}`);
  return parts.join(", ");
}

export function StageStrip({ stages, value = null, onSelect, label, noun = "item", noClear, tools, arrows = true, className }: StageStripProps) {
  const list = useRef<HTMLOListElement | null>(null);
  const live = !!onSelect;
  const enabled = stages.map((s, i) => (s.disabled ? -1 : i)).filter((i) => i >= 0);
  const selIdx = stages.findIndex((s) => s.key === value);
  const tabIdx = selIdx >= 0 && !stages[selIdx].disabled ? selIdx : enabled[0] ?? 0;

  const move = (e: KeyboardEvent, i: number) => {
    const at = enabled.indexOf(i);
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = enabled[(at + 1) % enabled.length];
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = enabled[(at - 1 + enabled.length) % enabled.length];
    else if (e.key === "Home") next = enabled[0];
    else if (e.key === "End") next = enabled[enabled.length - 1];
    else if (e.key === "Escape" && value) {
      e.preventDefault();
      onSelect?.(null);
      return;
    }
    if (next >= 0) {
      e.preventDefault();
      list.current?.querySelectorAll<HTMLButtonElement>(".f-strip-item > .f-stage")[next]?.focus();
    }
  };

  const body = (s: Stage, i: number) => {
    const att = s.attention;
    const attNode = typeof att === "number" ? (att > 0 ? <Badge tone={s.attentionTone ?? "warn"} count={att} dot={false} plain>{s.attentionLabel}</Badge> : null) : att;
    return (
      <>
        <span className="f-stage-label">{s.label}</span>
        <span className="f-stage-row">
          <span className="f-stage-count">{typeof s.count === "number" ? fmtCount(s.count) : "—"}</span>
          {attNode && <span className="f-stage-att">{attNode}</span>}
        </span>
        {arrows && i < stages.length - 1 && <ChevronRight className="f-stage-arrow" size={14} aria-hidden />}
      </>
    );
  };

  return (
    <div className={cx("f-strip", live && "live", className)} role="group" aria-label={label}>
      <ol ref={list} className="f-strip-list" style={{ "--n": stages.length, "--nn": NARROW_COLS[stages.length] ?? 3 } as React.CSSProperties}>
        {stages.map((s, i) => {
          const sel = s.key === value;
          const name = stageName(s, noun);
          const el = live ? (
            <button
              type="button"
              className={cx("f-stage", sel && "is-selected")}
              aria-pressed={sel}
              aria-label={name}
              disabled={s.disabled}
              tabIndex={i === tabIdx ? 0 : -1}
              onKeyDown={(e) => move(e, i)}
              onClick={() => onSelect!(sel ? null : s.key)}
            >
              {body(s, i)}
            </button>
          ) : (
            <div className="f-stage" aria-label={name} role="group">
              {body(s, i)}
            </div>
          );
          return <li key={s.key} className="f-strip-item">{s.hint ? <Tip content={s.hint}>{el}</Tip> : el}</li>;
        })}
      </ol>
      {((live && value && !noClear) || tools) && (
        <div className="f-strip-foot">
          {live && value && !noClear && (
            <button type="button" className="btn ghost f-strip-clear" onClick={() => onSelect!(null)}>
              <X size={13} aria-hidden /> Show all
            </button>
          )}
          {tools && <div className="f-strip-tools">{tools}</div>}
        </div>
      )}
    </div>
  );
}

/**
 * The strip's selection kept in the tab's params (`stage=<key>`), so dashboards can deep-link to it and it
 * survives reloads. Absent → `fallback`; "" (cleared) → null (show all).
 *   const [stage, setStage] = stageParam(tab.page.params, setParams, "received");
 */
export function stageParam(
  params: Readonly<Record<string, string>> | undefined,
  setParams: (p: Record<string, string>) => void,
  fallback: string | null = null,
  key = "stage",
): [string | null, (v: string | null) => void] {
  const raw = params?.[key];
  const value = raw === undefined ? fallback : raw || null;
  return [value, (v) => setParams({ [key]: v ?? "" })];
}
