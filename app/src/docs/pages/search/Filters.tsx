// The filters under the search field: space, label, author (a person), updated within, and where the words are.
// Each one is a tab param, so a search reopens (and links) exactly as it was left.

import { useMemo } from "react";
import { Segmented } from "../../../ui/human";
import { paths } from "../../data/client";
import { useDocsQuery } from "../../data/hooks";
import { docs } from "../../data/store";
import type { DocSpace, Label, ListOut, Principal } from "../../data/types";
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

async function findPeople(q: string): Promise<Choice[]> {
  const r = await docs().principals(q, "person");
  return r.items.filter((p) => p.kind === "person").map(personChoice);
}

export function Filters({ p, set, spaces }: { p: SearchParams; set(patch: Partial<Record<keyof SearchParams, string>>): void; spaces: DocSpace[] }) {
  const labels = useDocsQuery<ListOut<Label>>(paths.labels());
  const names = useMemo(() => {
    const all = (labels.data?.items ?? []).map((l) => l.name);
    return p.label && !all.includes(p.label) ? [p.label, ...all] : all;
  }, [labels.data, p.label]);
  // The chosen author by name: looked up by email when the tab reopens.
  const who = useDocsQuery<{ items: Principal[] }>(p.author ? paths.principals(p.author, "person") : null);
  const author = p.author ? { id: p.author, label: who.data?.items.find((x) => emailOf(x) === p.author)?.label ?? p.author } : null;
  return (
    <div className="dv-filters" role="group" aria-label="Filters">
      <SpaceSelect value={p.ds} onChange={(ds) => set({ ds })} spaces={spaces} any="All spaces" label="Space" className="dv-f-space" />
      <select className="field dv-f-label" aria-label="Label" value={p.label} onChange={(e) => set({ label: e.target.value })}>
        <option value="">Any label</option>
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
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
