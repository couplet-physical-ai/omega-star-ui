// One-line states: Empty ("No lots on hold") and ErrorLine ("Couldn't reach Omega Star · Retry").

import { CircleCheck, Inbox, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { errorText } from "../human/helpers";
import { cx } from "./util";

/** One short muted line. `good` uses a check ("Nothing needs a look"), for all-clear attention lists. */
export function Empty({ children, action, icon, good, className }: { children: ReactNode; action?: ReactNode; icon?: LucideIcon; good?: boolean; className?: string }) {
  const Icon = icon ?? (good ? CircleCheck : Inbox);
  return (
    <div className={cx("f-empty", good && "good", className)} role="status">
      <Icon size={14} aria-hidden className="f-empty-icon" />
      <span className="f-empty-text">{children}</span>
      {action}
    </div>
  );
}

/**
 * One line for a failed load: the error in people's words (errorText), the raw detail on hover, and Retry.
 * Pass `children` to word it yourself. Nothing for no error.
 */
export function ErrorLine({ error, children, what, onRetry, className }: { error?: unknown; children?: ReactNode; what?: string; onRetry?(): void; className?: string }) {
  const none = (error === null || error === undefined || error === false) && !children;
  if (none) return null;
  const w = error !== undefined && error !== null && error !== false ? errorText(error, { what }) : null;
  const text = children ?? w?.title ?? "Couldn't load this";
  return (
    <div className={cx("f-error", className)} role="alert" title={w?.detail || undefined}>
      <TriangleAlert size={14} aria-hidden className="f-error-icon" />
      <span className="f-error-text">{text}</span>
      {onRetry && (
        <button type="button" className="btn f-error-retry" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}
