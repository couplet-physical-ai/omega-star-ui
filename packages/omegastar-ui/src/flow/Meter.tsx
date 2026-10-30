// A small inline progress meter for a row fact or group header: "6 of 9 stations", "0 of 13 pulled",
// "72% · 440 km". The words always come with it (never the bar alone).

import type { Tone } from "./Badge";
import { cx, fmtCount } from "./util";

export interface MeterProps {
  value: number;
  max: number;
  /** The words beside the bar; default "6 of 9". Keep it ≤ 4 words. */
  label?: string;
  /** neutral (default) · good · warn · bad. Info / sim read as neutral. */
  tone?: Tone;
  /** Bar width in px (default 48). */
  width?: number;
  className?: string;
}

/** `role="meter"` with the value spelled out; the bar is decoration. */
export function Meter({ value, max, label, tone = "neutral", width = 48, className }: MeterProps) {
  const safeMax = max > 0 ? max : 1;
  const v = Math.max(0, Math.min(value, safeMax));
  const pct = Math.round((v / safeMax) * 100);
  const words = label ?? `${fmtCount(value)} of ${fmtCount(max)}`;
  return (
    <span
      className={cx("f-meter", tone === "good" || tone === "warn" || tone === "bad" ? tone : null, className)}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={v}
      aria-valuetext={words}
      aria-label={words}
    >
      <span className="f-meter-bar" style={{ width }} aria-hidden>
        <span className="f-meter-fill" style={{ width: `${pct}%` }} />
      </span>
      <span className="f-meter-text" aria-hidden>{words}</span>
    </span>
  );
}
