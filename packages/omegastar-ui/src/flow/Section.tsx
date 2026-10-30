// A collapsible titled section (record pages: Details, History, Inside, Links). Closed sections don't
// render their content, so heavy history tables cost nothing until opened.

import { ChevronRight } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Badge } from "./Badge";
import { cx, useOpenMap } from "./util";

export interface SectionProps {
  title: ReactNode;
  count?: number | null;
  /** ≤ 2 small badges after the count ("2 open"). */
  badges?: ReactNode;
  /** Buttons / links on the right; always visible, outside the toggle. */
  action?: ReactNode;
  /** Default true. False = a plain titled block (no chevron). */
  collapsible?: boolean;
  /** Uncontrolled start (default true). Use false for Details / History / Inside. */
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  /** Remember the open state: "<page kind>.<section>" (e.g. "serial.history"). */
  persistKey?: string;
  id?: string;
  children?: ReactNode;
  level?: 2 | 3;
  className?: string;
}

export function Section({ title, count, badges, action, collapsible = true, defaultOpen = true, open, onOpenChange, persistKey, id, children, level = 2, className }: SectionProps) {
  const auto = useId();
  const bid = `${id ?? auto}-b`;
  const store = useOpenMap(persistKey ? "section" : undefined, () => defaultOpen);
  const [own, setOwn] = useState(defaultOpen);
  const isOpen = !collapsible || (open ?? (persistKey ? store.isOpen(persistKey) : own));
  const set = (v: boolean) => {
    if (open === undefined) {
      if (persistKey) store.set(persistKey, v);
      else setOwn(v);
    }
    onOpenChange?.(v);
  };
  const H = level === 2 ? "h2" : "h3";
  const head = (
    <>
      {collapsible && <ChevronRight className="f-sec-chev" size={14} aria-hidden />}
      <span className="f-sec-title">{title}</span>
      {typeof count === "number" && <Badge count={count} />}
      {badges && <span className="f-sec-badges">{badges}</span>}
    </>
  );
  return (
    <section className={cx("f-sec", isOpen && "is-open", !collapsible && "static", className)} id={id} aria-labelledby={`${bid}-h`}>
      <div className="f-sec-headrow">
        <H className="f-sec-h" id={`${bid}-h`}>
          {collapsible ? (
            <button type="button" className="f-sec-head" aria-expanded={isOpen} aria-controls={bid} onClick={() => set(!isOpen)}>
              {head}
            </button>
          ) : (
            <span className="f-sec-head">{head}</span>
          )}
        </H>
        {action && <div className="f-sec-action">{action}</div>}
      </div>
      {isOpen && (
        <div id={bid} className="f-sec-body">
          {children}
        </div>
      )}
    </section>
  );
}
