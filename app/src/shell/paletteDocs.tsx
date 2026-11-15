// The palette's Docs group, loaded once someone types in the palette while Docs is shown (never on the first load).
import { FileText } from "lucide-react";
import { omega, type Session } from "../omega";
import { docs } from "../docs/data/store";
import type { QuickHit } from "../docs/data/types";
import { openNav } from "./nav";
import type { Command } from "./Palette";

/** Docs pages whose titles match `q` (GET /docs/quick). */
export async function docsHits(q: string, limit: number): Promise<QuickHit[]> {
  return (await docs().quick(q, undefined, limit)).items.slice(0, limit);
}

/** The Docs group: each page ("Space · Parent"), then "Search docs for “q”" (the full search view). */
export function docsCommands(hits: QuickHit[], q: string, session: Session): Command[] {
  const go = (kind: string, params: Record<string, string>) => void openNav(session, omega.call, kind, session.activeSpace, params);
  const pages = hits.map(
    (h): Command => ({
      id: `docs:page:${h.id}`, title: h.title.trim() || "Untitled", hint: [h.space_name || h.space_key, h.parent_title].filter(Boolean).join(" · "), icon: "book-open",
      iconNode: h.icon ? <span aria-hidden>{h.icon}</span> : <FileText size={15} strokeWidth={1.75} aria-hidden />, group: "Docs",
      run: () => go("docs.page", { ds: h.space_key, pg: h.id }),
    }),
  );
  return [...pages, { id: "docs:search", title: `Search docs for “${q}”`, icon: "search", group: "Docs", run: () => go("docs.search", { q }) }];
}
