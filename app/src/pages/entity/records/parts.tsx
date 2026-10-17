// Small pieces the record modules share: number tiles that jump to their section, a row of "Open in …"
// links (the frame's next step has one button; the rest of where-the-action-lives goes here).

import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import type { PageRef } from "../../../omega";
import { useEntityNav } from "../parts";
import { revealInPage } from "../frame/scroll";
import "./records.css";

export interface Tile {
  key: string;
  value: ReactNode;
  /** "of 12" after the number. */
  of?: ReactNode;
  label: string;
  /** Amber when it needs attention (open faults above 0). */
  warn?: boolean;
  /** The section id this tile jumps to (its `data-section`, the `id` given to Section). */
  section?: string;
}

/** Scroll a section of this page into view and flash it (same as a `section` deep link). */
function jump(from: HTMLElement, id: string) {
  const root = from.closest(".ent-pad") ?? document;
  const el = root.querySelector<HTMLElement>(`[data-section="${CSS.escape(id)}"]`);
  if (!el) return;
  revealInPage(el, "top", true);
  el.classList.add("is-target");
  window.setTimeout(() => el.classList.remove("is-target"), 2400);
}

/** One row of numbers; a tile with a section is a button that scrolls there. */
export function Tiles({ tiles, label }: { tiles: readonly (Tile | null | false)[]; label: string }) {
  const shown = tiles.filter((t): t is Tile => !!t);
  if (!shown.length) return null;
  return (
    <div className="rec-tiles" role="group" aria-label={label}>
      {shown.map((t) => {
        const body = (
          <>
            <span className="rec-tile-v">{t.value}{t.of != null && <small> of {t.of}</small>}</span>
            <span className="rec-tile-k">{t.label}</span>
          </>
        );
        const cls = `rec-tile${t.warn ? " warn" : ""}`;
        return t.section ? (
          <button key={t.key} type="button" className={cls} onClick={(e) => jump(e.currentTarget, t.section!)}>{body}</button>
        ) : (
          <div key={t.key} className={cls}>{body}</div>
        );
      })}
    </div>
  );
}

export interface PageLink {
  label: string;
  page: PageRef;
}

/** "Open in ChangeWatch ↗ · Open in Wiring & cables ↗": quiet links to where more about this record lives. */
export function OpenIn({ links }: { links: readonly (PageLink | null | false)[] }) {
  const nav = useEntityNav();
  const shown = links.filter((l): l is PageLink => !!l);
  if (!shown.length || !nav.openPage) return null;
  return (
    <nav className="rec-links" aria-label="Open elsewhere">
      {shown.map((l) => (
        <button key={l.label} type="button" className="rec-link" onClick={() => nav.openPage?.(l.page)}>
          {l.label}
          <ArrowUpRight aria-hidden />
        </button>
      ))}
    </nav>
  );
}

/** Planned · Pulled · Connected · Tested, with the current stage marked. */
export function Stages({ stages, at }: { stages: readonly string[]; at: number }) {
  return (
    <ol className="rec-stages" aria-label="Progress">
      {stages.map((s, i) => (
        <li key={s} className={`rec-stage${i < at ? " done" : i === at ? " now done" : ""}`} aria-current={i === at ? "step" : undefined}>
          <i aria-hidden />
          {s}
        </li>
      ))}
    </ol>
  );
}
