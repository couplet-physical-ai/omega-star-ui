// Small Zip pieces the My Zip page and the procurement pages share: a state as a dot and its word (no box),
// an "Open in Zip" link that leaves Omega Star the way every outside link does, and a quiet error line.

import { ExternalLink, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { errorText } from "../../ui/human/helpers";
import { OutsideLink } from "../sheets/live/OutsideLink";
import type { ZipState } from "./api";
import { stateWord, toneOfState } from "./words";
import "./zip.css";

/** "● Approved": the dot and the word in the state's color. */
export function ZipStatus({ state, label, className }: { state: ZipState; label?: string | null; className?: string }) {
  return (
    <span className={`zp-st${className ? ` ${className}` : ""}`} data-tone={toneOfState(state)}>
      <span className="zp-dot" aria-hidden />
      {stateWord({ state, status_label: label })}
    </span>
  );
}

/** Opens the record in Zip: the default browser on desktop, a new tab on the web. */
export function OpenInZip({ href, children = "Open in Zip", button, className }: { href: string; children?: ReactNode; button?: boolean; className?: string }) {
  return (
    <OutsideLink href={href} className={[button ? "btn zp-open" : "zp-link", className].filter(Boolean).join(" ")}>
      {children} <ExternalLink size={12} aria-label="opens outside Omega Star" />
    </OutsideLink>
  );
}

/** A failed read as one line: a glyph, the words, Retry. No tinted box. */
export function ZipError({ error, what, children, onRetry }: { error?: unknown; what?: string; children?: ReactNode; onRetry?(): void }) {
  const w = error ? errorText(error, { what }) : null;
  return (
    <div className="zp-error" role="alert" title={w?.detail || undefined}>
      <TriangleAlert size={14} aria-hidden className="zp-error-icon" />
      <span>{children ?? w?.title ?? "Couldn't load this"}</span>
      {onRetry && (
        <button type="button" className="btn ghost zp-retry" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}
