// Docs' place in the stage bar: Docs › space › parent pages › page, with Docs' own Back/Forward (./docsTrail.ts).
// Loaded with Docs (Stage.tsx imports it lazily), so none of it is in the Apps first load.
import { useEffect } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Session, Space, Tab } from "../omega";
import { keys as shortcut } from "../ui/human";
import { openNav } from "./nav";
import type { Actions } from "./actions";
import { noteDocsView, takeDocsStep, useDocsHistory, useDocsTrail, type DocsCrumb } from "./docsTrail";

export default function DocsCrumbs({ session, space, tab, actions }: { session: Session; space: Space; tab: Tab; actions: Actions }) {
  const crumbs = useDocsTrail(tab.id);
  const nav = useDocsHistory(space.id);
  useEffect(() => noteDocsView(space.id, tab.page), [space.id, tab.page]);
  const step = (dir: -1 | 1) => {
    const ref = takeDocsStep(space.id, dir);
    if (ref) void openNav(session, actions.call, ref.kind, space.id, ref.params ?? {});
  };
  const trail: DocsCrumb[] = [{ label: "Docs", to: tab.page.kind === "docs.home" ? undefined : { kind: "docs.home" } }, ...(crumbs ?? [])];
  const last = trail.length - 1;
  return (
    <nav className="crumbs" aria-label="You are here">
      {(nav.back || nav.forward) && (
        <span className="docs-steps">
          <button className="side-icon-btn" aria-label="Back" title={`Back (${shortcut("mod+[")})`} disabled={!nav.back} onClick={() => step(-1)}>
            <ChevronLeft size={15} />
          </button>
          <button className="side-icon-btn" aria-label="Forward" title={`Forward (${shortcut("mod+]")})`} disabled={!nav.forward} onClick={() => step(1)}>
            <ChevronRight size={15} />
          </button>
        </span>
      )}
      {trail.map((c, i) => (
        <span key={`${i}:${c.label}`} className="crumb-step">
          {i > 0 && <ChevronRight size={12} className="crumb-sep" aria-hidden />}
          {c.to && i < last ? (
            <button className="crumb" onClick={() => void openNav(session, actions.call, c.to!.kind, space.id, c.to!.params ?? {})}>
              {c.icon && c.icon !== "lock" && <span className="crumb-icon" aria-hidden>{c.icon}</span>}
              <span className="crumb-tt">{c.label || "Untitled"}</span>
            </button>
          ) : (
            <span className="crumb here" aria-current={i === last ? "page" : undefined}>
              {c.icon && c.icon !== "lock" && <span className="crumb-icon" aria-hidden>{c.icon}</span>}
              <span className="crumb-tt">{c.label || "Untitled"}</span>
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}
