// The filters under the search field: space, label, author (a person), updated within, and where the words are.
// Each one is a tab param, so a search reopens (and links) exactly as it was left.

import { Segmented } from "../../../ui/human";
import { paths } from "../../data/client";
import { useDocsQuery } from "../../data/hooks";
import { docs } from "../../data/store";
import { gatherLabels } from "../../data/labels";
import { labelCount, type DocSpace, type Label, type Principal } from "../../data/types";
import { Avatar } from "../../shell/ui";
import { SpaceSelect, Typeahead, type Choice } from "../home/kit";
import { hasFilters, type SearchParams, type Updated, type Where } from "./searchModel";

const UPDATED_WORDS: { value: Updated; label: string }[] = [
  { value: "", label: "Updated any time" },
  { value: "7d", label: "Past week" },
  { value: "30d", label: "Past month" },
  { value: "1y", label: "Past year" },
];
const WHERE: { value: Where | "all"; label: string }[] = [
  { value: "all", label: "Everything" },
  { value: "title", label: "Titles" },
  { value: "body", label: "Text" },
];

const emailOf = (p: Principal) => p.value ?? p.principal.replace(/^person:/, "");

const personChoice = (p: Principal): Choice => ({
  id: emailOf(p), label: p.label, sub: p.sublabel, icon: <Avatar person={{ name: p.label, email: emailOf(p), avatar_url: p.avatar_url }} size={18} />,
});

const labelChoice = (l: Label): Choice => ({ id: l.name, label: l.name, sub: `${labelCount(l)} ${l.count === 1 && !l.count_capped ? "page" : "pages"}` });

/** Labels by name prefix (paged by name, no fuzzy match), with how many pages carry each; "Show more labels" while
 *  the server may hold more (a short or empty page with a cursor is not the end). */
async function findLabels(q: string, from: string | null = null): Promise<Choice[]> {
  const r = await gatherLabels(q.toLowerCase(), 8, from);
  const more: Choice[] = r.cursor ? [{ id: `more:${r.cursor}`, label: "Show more labels", more: () => findLabels(q, r.cursor) }] : [];
  return [...r.items.map(labelChoice), ...more];
}

async function findPeople(q: string): Promise<Choice[]> {
  const r = await docs().principals(q, "person");
  return r.items.filter((p) => p.kind === "person").map(personChoice);
}

export function Filters({ p, set, spaces }: { p: SearchParams; set(patch: Partial<Record<keyof SearchParams, string>>): void; spaces: DocSpace[] }) {
  // The chosen author by name: looked up by email when the tab reopens.
  const who = useDocsQuery<{ items: Principal[] }>(p.author ? paths.principals(p.author, "person") : null);
  const author = p.author ? { id: p.author, label: who.data?.items.find((x) => emailOf(x) === p.author)?.label ?? p.author } : null;
  return (
    <div className="dv-filters" role="group" aria-label="Filters">
      <SpaceSelect value={p.ds} onChange={(ds) => set({ ds })} spaces={spaces} any="All spaces" label="Space" className="dv-f-space" />
      <Typeahead label="Label" placeholder="Any label" search={findLabels} value={p.label ? { id: p.label, label: p.label } : null} onPick={(c) => set({ label: c?.id ?? "" })} className="dv-f-label" />
      <Typeahead label="Author" placeholder="Any author" search={findPeople} value={author} onPick={(c) => set({ author: c?.id ?? "" })} className="dv-f-author" />
      <select className="field" aria-label="Updated" value={p.after} onChange={(e) => set({ after: e.target.value })}>
        {UPDATED_WORDS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
      </select>
      {hasFilters(p) && (
        <button type="button" className="btn ghost dv-clear" onClick={() => set({ label: "", author: "", after: "", in: "" })}>
          Clear filters
        </button>
      )}
      <Segmented size="sm" label="Search in" options={WHERE} value={p.in || "all"} onChange={(v) => set({ in: v === "all" ? "" : v })} />
    </div>
  );
}
