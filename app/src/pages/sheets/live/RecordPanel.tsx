// The side panel of a sheet row (a part, a lot), drawn like a record page (DESIGN §1.7): a head line
// (Back / Open › / ×), the title with ≤ 2 badges and its code on hover, one "Now" line, then Sections.

import type { ReactNode } from "react";
import { ArrowLeft, ChevronRight, X } from "lucide-react";
import { When } from "../../../ui/human";
import "./RecordPanel.css";

interface HeadProps {
  /** Below ~900 px the panel is a full sheet: Back instead of ×. */
  sheet?: boolean;
  onClose(): void;
  /** "Open part": opens the record's own page (inside Omega Star, so a chevron, never ↗). */
  openLabel: string;
  openTip?: string;
  onOpen(): void;
}

export function PanelHead({ sheet, onClose, openLabel, openTip, onOpen }: HeadProps) {
  return (
    <div className="lt-panel-head rp-head">
      {sheet && (
        <button type="button" className="btn ghost" onClick={onClose}>
          <ArrowLeft aria-hidden /> Back
        </button>
      )}
      <span className="spacer" />
      <button type="button" className="btn ghost rp-open" title={openTip} onClick={onOpen}>
        {openLabel} <ChevronRight aria-hidden />
      </button>
      {!sheet && (
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
          <X aria-hidden />
        </button>
      )}
    </div>
  );
}

/** The record's name (its code on hover) and ≤ 2 badges. */
export function PanelTitle({ title, hint, badges }: { title: ReactNode; hint?: string; badges?: ReactNode }) {
  return (
    <div className="rp-title">
      <h2 title={hint}>{title}</h2>
      {badges && <span className="rp-badges">{badges}</span>}
    </div>
  );
}

interface NowProps {
  children: ReactNode;
  /** The longer explanation, on hover. */
  tip?: string;
  /** A state the title's badge doesn't already say. */
  badge?: ReactNode;
  at?: string | null;
  /** One button that acts on what the line says ("Count Test lab"). */
  action?: ReactNode;
}

/** "Now  12 on hand at 2 places": one line of where the record stands. */
export function PanelNow({ children, tip, badge, at, action }: NowProps) {
  return (
    <div className="rp-now">
      <p className="rp-now-line" aria-label="Now">
        <span className="rp-now-k" aria-hidden>
          Now
        </span>
        {badge}
        <span className="rp-now-text" title={tip}>
          {children}
        </span>
        {at && <When ts={at} className="rp-now-when" />}
      </p>
      {action && <span className="rp-now-action">{action}</span>}
    </div>
  );
}
