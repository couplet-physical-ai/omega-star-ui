// Ways out of a Dashboard: "Go deeper" links to this space's pages, and the quiet "Other Exowatt apps ↗"
// row, whose links open OUTSIDE Omega Star (so nobody mistakes them for Omega Star pages).

import { ArrowUpRight, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Badge, type Tone } from "./Badge";
import { cx } from "./util";

const openInBrowser = (url: string) => {
  if (/^https?:\/\//i.test(url.trim())) void window.open(url, "_blank", "noopener,noreferrer");
};

export interface DeeperLink {
  key: string;
  /** The page's name as the sidebar shows it: "Inventory", "Work orders". */
  label: string;
  /** ≤ 4 words, muted: "Stock by part and place". */
  blurb?: string;
  count?: number | null;
  /** A badge instead of / after the count ("2 late"). */
  badge?: ReactNode;
  tone?: Tone;
  onOpen(): void;
}

/** A short list of the space's pages with one number each: the "where do I click next" block. */
export function DeeperLinks({ links, label = "Go deeper", className }: { links: readonly DeeperLink[]; label?: string; className?: string }) {
  if (!links.length) return null;
  return (
    <nav className={cx("f-deeper", className)} aria-label={label}>
      <ul>
        {links.map((l) => (
          <li key={l.key}>
            <button type="button" className="f-deeper-link" onClick={l.onOpen}>
              <span className="f-deeper-text">
                <span className="f-deeper-label">{l.label}</span>
                {l.blurb && <span className="f-deeper-blurb">{l.blurb}</span>}
              </span>
              {typeof l.count === "number" && <Badge count={l.count} tone={l.tone} plain />}
              {l.badge}
              <ChevronRight size={14} aria-hidden className="f-deeper-chev" />
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export interface OtherApp {
  id: string;
  title: string;
  url: string;
  /** ≤ 6 words, shown on hover. */
  blurb?: string;
}

/**
 * The quiet foot row of a Dashboard: other Exowatt apps for this space, each with ↗, opened outside
 * the host: default opens a new browser tab; a desktop host can override `onOpen` for its system browser.
 */
export function OtherApps({ apps, onOpen, label = "Other Exowatt apps", className }: { apps: readonly OtherApp[]; onOpen?(url: string): void; label?: string; className?: string }) {
  if (!apps.length) return null;
  const open = (e: React.MouseEvent, url: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    (onOpen ?? openInBrowser)(url);
  };
  return (
    <nav className={cx("f-apps", className)} aria-label={label}>
      <span className="f-apps-label">{label}</span>
      <ul>
        {apps.map((a) => (
          <li key={a.id}>
            <a className="f-apps-link" href={a.url} target="_blank" rel="noreferrer noopener" title={a.blurb ? `${a.blurb} · opens outside Omega Star` : "Opens outside Omega Star"} onClick={(e) => open(e, a.url)}>
              {a.title}
              <ArrowUpRight size={12} aria-hidden />
              <span className="sr-only"> (opens outside Omega Star)</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
