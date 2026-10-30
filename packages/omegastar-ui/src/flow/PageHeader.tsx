// The one slim page header: title, ≤2 badges, ≤2 actions, an (i) tip instead of a lede. The breadcrumb
// above it is the shell's. Extra badges / actions are dropped (and warned about in dev) so pages can't regrow clutter.

import { Info } from "lucide-react";
import { Children, type ReactNode } from "react";
import { Tip } from "../human/Tip";
import { Sim } from "./Badge";
import { cx } from "./util";

export const MAX_BADGES = 2;
export const MAX_ACTIONS = 2;

/** The (i) button: the explanation that used to be a lede paragraph, on hover / focus. */
export function InfoTip({ children, label = "About this page", className }: { children: ReactNode; label?: string; className?: string }) {
  if (!children) return null;
  return (
    <Tip content={children}>
      <button type="button" className={cx("f-info", className)} aria-label={label}>
        <Info size={14} aria-hidden />
      </button>
    </Tip>
  );
}

export interface PageHeaderProps {
  title: ReactNode;
  /** Up to 2 badges (Badge, StatusBadge, LivePill…). `sim` counts as one. */
  badges?: ReactNode;
  /** Shows the Sim badge first (true, or the scenario id for its tooltip). */
  sim?: boolean | string | null;
  /** Up to 2 buttons. One primary at most. */
  actions?: ReactNode;
  /** What this page is / how to read it: behind the (i), never a paragraph. */
  tip?: ReactNode;
  /** A small leading icon (the page kind's icon). */
  icon?: ReactNode;
  /** h1 by default; h2 inside a split / embedded pane. */
  level?: 1 | 2;
  className?: string;
}

const kids = (n: ReactNode) => Children.toArray(n).filter((c) => c !== "");

function capped(items: ReactNode[], max: number, what: string): ReactNode[] {
  if (items.length > max && (import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV) console.warn(`PageHeader: ${items.length} ${what}, showing ${max} (DESIGN.md §1).`);
  return items.slice(0, max);
}

/** Title + badges + (i) on the left, actions on the right; one line at ≥ 640 px, wraps under that. */
export function PageHeader({ title, badges, sim, actions, tip, icon, level = 1, className }: PageHeaderProps) {
  const H = level === 1 ? "h1" : "h2";
  const all = [...(sim ? [<Sim key="sim" scenario={typeof sim === "string" ? sim : null} />] : []), ...kids(badges)];
  const b = capped(all, MAX_BADGES, "badges");
  const a = capped(kids(actions), MAX_ACTIONS, "actions");
  return (
    <header className={cx("f-head", className)}>
      <div className="f-head-main">
        {icon && <span className="f-head-icon" aria-hidden>{icon}</span>}
        <H className="f-head-title">{title}</H>
        {tip && <InfoTip>{tip}</InfoTip>}
        {b.length > 0 && <span className="f-head-badges">{b}</span>}
      </div>
      {a.length > 0 && <div className="f-head-actions">{a}</div>}
    </header>
  );
}
