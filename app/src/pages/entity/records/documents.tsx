// A site's documents, grouped by kind (site prep, survey, plans, simulation runs, shipping papers…), newest
// first: a cleaned title, when it was added and by whom. Each row opens the document.

import { FileText } from "lucide-react";
import { useMemo } from "react";
import type { Site } from "../../../omega/data";
import { Capped, describeActor } from "../../../ui/human";
import { actorOf } from "../Activity";
import { Section, useEntityNav } from "../parts";
import { DOC_GROUPS, docGroup, docTitle, shortDay, siteTitle, type DocGroup } from "./text";

export interface DocListRow {
  id: string;
  title?: string | null;
  kind?: string | null;
  schema?: string | null;
  created_at?: string;
  person_id?: string | null;
  agent_id?: string | null;
}

/** A group's own prefix goes in the row: "Site prep Before: NAIP 2022…" under Site prep reads "Before: NAIP 2022…". */
const PREFIX: Partial<Record<DocGroup, RegExp>> = { "Site prep": /^Site prep\s+/i };

export function rowTitle(d: DocListRow, group: DocGroup, about: string): string {
  const t = docTitle(d.title, about);
  const p = PREFIX[group];
  const out = p ? t.replace(p, "") : t;
  return out ? out.charAt(0).toUpperCase() + out.slice(1) : "Untitled document";
}

/** Documents by group in DOC_GROUPS order, newest first inside each. */
export function groupDocs<T extends DocListRow>(docs: readonly T[]): { group: DocGroup; docs: T[] }[] {
  const by = new Map<DocGroup, T[]>();
  for (const d of docs) {
    const g = docGroup(d);
    by.set(g, [...(by.get(g) ?? []), d]);
  }
  return DOC_GROUPS.filter((g) => by.has(g)).map((g) => ({ group: g, docs: by.get(g)!.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "")) }));
}

function DocLine({ d, group, about }: { d: DocListRow; group: DocGroup; about: string }) {
  const nav = useEntityNav();
  const actor = actorOf(d.person_id, d.agent_id);
  const who = describeActor(actor).primary;
  // A person who added it shows; a simulation or the system is the hover's (the page's Sim badge says it once).
  const shown = actor && actor.kind !== "sim" && actor.kind !== "system" && who && who !== "System" ? who : "";
  const meta = [d.created_at ? shortDay(d.created_at) : "", shown].filter(Boolean).join(" · ");
  return (
    <li>
      <button type="button" className="rec-doc" onClick={() => nav.open("document", d.id)} title={who && !shown ? `Added by ${who}` : undefined}>
        <FileText aria-hidden />
        <span className="rec-doc-t">{rowTitle(d, group, about)}</span>
        {meta && <span className="rec-doc-m">{meta}</span>}
      </button>
    </li>
  );
}

export function SiteDocuments({ site, docs }: { site: Site; docs: { data?: { items: DocListRow[] } | null; loading?: boolean } }) {
  const items = docs.data?.items;
  const groups = useMemo(() => groupDocs(items ?? []), [items]);
  const about = siteTitle(site.name);
  if (!items?.length) return null;
  return (
    <Section title="Documents" id="documents" count={items.length}>
      <div className="rec-docs">
        {groups.map((g) => (
          <div key={g.group} className="rec-doc-group">
            <h3>{g.group} <span>{g.docs.length}</span></h3>
            <Capped items={g.docs} cap={5} noun="document" render={(shown) => <ul className="rec-doc-list">{shown.map((d) => <DocLine key={d.id} d={d} group={g.group} about={about} />)}</ul>} />
          </div>
        ))}
      </div>
    </Section>
  );
}
