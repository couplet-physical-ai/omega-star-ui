// Badges: the declutter pass's replacement for status sentences ("3 late", "Needs check", "Sim").
// Same pill as ui/human's Status (.pill + tone class), so a page mixing both reads as one system.

import { FlaskConical, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { scenarioName } from "../human/format";
import { Tip } from "../human/Tip";
import { statusWord, type Tone as HumanTone } from "../human/vocab";
import { cx, fmtCount } from "./util";

/** good = done / healthy, info = moving, warn = needs a look, bad = broken / blocked, sim = made-up data. */
export type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "sim";

const PILL: Record<Tone, string> = { neutral: "", good: "ok", warn: "warn", bad: "bad", info: "info", sim: "" };

/** ui/human's tones (ok / info / warn / bad / neutral) as flow tones. */
export const toneOf = (t: HumanTone | string | null | undefined): Tone => (t === "ok" ? "good" : t === "warn" || t === "bad" || t === "info" ? t : "neutral");

export interface BadgeProps {
  tone?: Tone;
  /** A number shown first and bold: `<Badge count={3} tone="warn">late</Badge>` → "3 late". Alone → a tiny count chip. */
  count?: number | null;
  children?: ReactNode;
  /** What it means, on hover / focus. Keep the badge itself to 1-2 words. */
  tip?: ReactNode;
  icon?: LucideIcon;
  /** A leading status dot (default: on for tone badges with text, off for counts). */
  dot?: boolean;
  /** Inside a button / row: no focusable tooltip, a native title instead (string tips only). */
  plain?: boolean;
  /** "sm": 18 px, for a count inside a segmented filter / tab. */
  size?: "sm";
  className?: string;
}

/** A small pill: count and/or 1-2 words, in a tone. Tooltips carry the explanation, never the badge. */
export function Badge({ tone = "neutral", count, children, tip, icon: Icon, dot, plain, size, className }: BadgeProps) {
  const hasCount = typeof count === "number" && Number.isFinite(count);
  const hasText = children !== undefined && children !== null && children !== false && children !== "";
  // sim tone = the dashed Sim mark; its words can be the run's own ("Demo", "Rehearsal")
  if (tone === "sim") return <Sim label={hasText ? children : undefined} tip={typeof tip === "string" ? tip : undefined} plain={plain} className={className} />;
  if (!hasCount && !hasText) return null;
  const countOnly = hasCount && !hasText;
  const showDot = dot ?? (!countOnly && !Icon && tone !== "neutral");
  const pill = (
    <span className={cx("pill f-badge", PILL[tone], countOnly && "f-badge-n", size === "sm" && "f-badge-sm", className)} tabIndex={tip && !plain ? 0 : undefined} title={plain && typeof tip === "string" ? tip : undefined} data-tone={tone}>
      {showDot && <span className="h-dot" aria-hidden />}
      {Icon && <Icon size={12} aria-hidden />}
      {hasCount && <b className="f-badge-num">{fmtCount(count!)}</b>}
      {hasText && <span className="f-badge-text">{children}</span>}
    </span>
  );
  return tip && !plain ? <Tip content={tip}>{pill}</Tip> : pill;
}

/** The one simulated-data mark: a dashed "Sim" badge, the simulation's name on hover. `compact` = flask only (rows). */
export function Sim({ scenario, compact, tip, plain, label, className }: {
  scenario?: string | null;
  compact?: boolean;
  tip?: string;
  /** Inside a button / row: native title, not focusable. */
  plain?: boolean;
  /** The words instead of "Sim" (≤ 2: "Demo", "Rehearsal"); still the sim look. */
  label?: ReactNode;
  className?: string;
}) {
  const name = scenario ? scenarioName(scenario) : "";
  const text = tip ?? `Made-up data${name ? ` from the ${name}` : " from a simulation"}. Not real hardware.`;
  const words = label ?? "Sim";
  const spoken = typeof label === "string" ? `${label}, simulated` : "Simulated";
  if (plain) {
    return (
      <span className={cx("h-sim f-sim", compact && "compact", className)} title={text} data-tone="sim">
        <FlaskConical size={12} aria-hidden />
        <span className={compact ? "sr-only" : undefined}>{words}</span>
      </span>
    );
  }
  return (
    <Tip content={text}>
      <span className={cx("h-sim f-sim", compact && "compact", className)} tabIndex={0} role="img" aria-label={`${spoken}. ${text}`} data-tone="sim">
        <FlaskConical size={12} aria-hidden />
        {!compact && <span aria-hidden>{words}</span>}
      </span>
    </Tip>
  );
}

/** A record's status enum as a Badge: sentence-case words and tone from the glossary, its meaning on hover. */
export function StatusBadge({ entity, value, field, label, plain, className }: { entity?: string | null; value: string | null | undefined; field?: string; /** Override the words (keep the tone). */ label?: ReactNode; /** Inside a Row / button. */ plain?: boolean; className?: string }) {
  if (!value) return null;
  const w = statusWord(entity, value, field);
  return <Badge tone={toneOf(w.tone)} tip={w.meaning || undefined} plain={plain} className={className}>{label ?? w.label}</Badge>;
}

/** Status-mix badges for a group header: only non-zero entries, at most `max` (default 3), worst first. */
export interface Mix {
  label: ReactNode;
  count: number;
  tone?: Tone;
  tip?: ReactNode;
}

const SEVERITY: Record<Tone, number> = { bad: 0, warn: 1, info: 2, sim: 3, good: 4, neutral: 5 };

/** The mix badges shown: zeros hidden, worst first, at most `max`. */
export const shownMix = (mix: readonly Mix[] | null | undefined, max = 3): Mix[] =>
  (mix ?? []).filter((m) => m.count > 0).sort((a, b) => SEVERITY[a.tone ?? "neutral"] - SEVERITY[b.tone ?? "neutral"]).slice(0, max);

export function MixBadges({ mix, max = 3, plain = true }: { mix: readonly Mix[] | null | undefined; max?: number; /** Default true: mix badges sit inside group-header buttons. */ plain?: boolean }) {
  const shown = shownMix(mix, max);
  if (!shown.length) return null;
  return (
    <span className="f-mix">
      {shown.map((m, i) => (
        <Badge key={i} tone={m.tone} count={m.count} tip={m.tip} dot={false} plain={plain}>{m.label}</Badge>
      ))}
    </span>
  );
}
