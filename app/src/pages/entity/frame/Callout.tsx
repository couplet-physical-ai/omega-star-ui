// A callout under the Record page header: something in the record's own data disagrees with itself
// (a used-up lot still on hand, stock below zero). Warn tone with an icon, never colour alone.

import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

/** `compact`: title and body on one line (a short note, not a panel). */
export function Callout({ title, children, action, compact }: { title: ReactNode; children?: ReactNode; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={compact ? "ent-callout is-compact" : "ent-callout"} role="note">
      <TriangleAlert className="ent-callout-icon" size={16} aria-hidden />
      <div className="ent-callout-main">
        <div className="ent-callout-title">{title}</div>
        {children && <div className="ent-callout-body">{children}</div>}
      </div>
      {action && <div className="ent-callout-action">{action}</div>}
    </div>
  );
}
