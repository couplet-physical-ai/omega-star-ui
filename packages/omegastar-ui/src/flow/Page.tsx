// Page scaffolding so every declutter page has the same rhythm: one scroll container, one width,
// one vertical gap between blocks. Blocks are PageHeader, StageStrip, KpiTiles, Panel, GroupedList.

import { useId, type ReactNode } from "react";
import { cx } from "./util";

/**
 * The page body: scrolls, pads 20 / 28 px, caps width (normal 1120 px; wide 1440 px; full = none).
 * `tool`: a full-height tool (canvas, Orb, CAD, web): no page scroll or padding, the header on a hairline row,
 * and the LAST child fills the rest (it scrolls / draws itself).
 */
export function FlowPage({ children, width = "normal", tool, className, label }: { children: ReactNode; width?: "normal" | "wide" | "full"; tool?: boolean; className?: string; /** Names the main region when the page has no h1. */ label?: string }) {
  return (
    <div className={cx("page f-page", `w-${tool ? "full" : width}`, tool && "is-tool", className)} aria-label={label}>
      <div className="f-page-inner">{children}</div>
    </div>
  );
}

/** A titled block on a Dashboard ("Needs attention", "Go deeper"): a small heading, then content. Not collapsible. */
export function Panel({ title, count, action, children, className, id }: { title: ReactNode; count?: number | null; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  const auto = useId();
  const hid = `${id ?? auto}-h`;
  return (
    <section className={cx("f-panel", className)} aria-labelledby={hid} id={id}>
      <div className="f-panel-head">
        <h2 className="f-panel-title" id={hid}>
          {title}
          {typeof count === "number" && <span className="h-count">{count.toLocaleString("en-US")}</span>}
        </h2>
        {action && <div className="f-panel-action">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** Two columns ≥ 900 px (main 2fr, side 1fr), one column under it. */
export function Columns({ main, side, className }: { main: ReactNode; side?: ReactNode; className?: string }) {
  return (
    <div className={cx("f-cols", !side && "single", className)}>
      <div className="f-cols-main">{main}</div>
      {side && <div className="f-cols-side">{side}</div>}
    </div>
  );
}
