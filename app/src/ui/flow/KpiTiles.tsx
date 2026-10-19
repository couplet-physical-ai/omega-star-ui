// KPI tiles: at most four big numbers with ≤3-word labels. No sub-sentence; the explanation is the tooltip.

import type { ReactNode } from "react";
import { Tip } from "../human/Tip";
import type { Tone } from "./Badge";
import { cx, fmtValue } from "./util";

export const MAX_KPIS = 4;

export interface Kpi {
  key?: string;
  /** ≤ 3 words: "Late", "In build", "Ready to ship". */
  label: string;
  value: number | string | null | undefined;
  /** Colours the number (warn / bad only when it matters: pass neutral for a zero). */
  tone?: Tone;
  /** What it counts and where it comes from, on hover / focus. */
  hint?: ReactNode;
  /** Makes the tile a button (go to the filtered list). */
  onClick?(): void;
  /** A unit after the number ("%", "h"). */
  unit?: string;
}

/** Up to 4 tiles in one row (2 × 2 under 560 px). Extra items are dropped. */
export function KpiTiles({ items, label = "Key numbers", className }: { items: readonly (Kpi | null | false | undefined)[]; label?: string; className?: string }) {
  const shown = items.filter((k): k is Kpi => !!k).slice(0, MAX_KPIS);
  if (!shown.length) return null;
  return (
    <ul className={cx("f-kpis", className)} aria-label={label} style={{ "--n": shown.length } as React.CSSProperties}>
      {shown.map(({ key, ...k }, i) => (
        <li key={key ?? k.label ?? i} className="f-kpi-cell">
          <KpiTile {...k} />
        </li>
      ))}
    </ul>
  );
}

function KpiTile({ label, value, tone = "neutral", hint, onClick, unit }: Omit<Kpi, "key">) {
  const v = fmtValue(value);
  const body = (
    <>
      <span className="f-kpi-value" data-tone={tone}>
        {v}
        {unit && v !== "—" && <span className="f-kpi-unit">{unit}</span>}
      </span>
      <span className="f-kpi-label">{label}</span>
    </>
  );
  const el = onClick ? (
    <button type="button" className="f-kpi is-link" onClick={onClick} aria-label={`${label}: ${v}${unit ?? ""}`}>
      {body}
    </button>
  ) : (
    <div className="f-kpi" tabIndex={hint ? 0 : undefined}>
      {body}
    </div>
  );
  return hint ? <Tip content={hint}>{el}</Tip> : el;
}
