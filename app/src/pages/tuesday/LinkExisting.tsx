// "Link an item": search Tuesday as you and link a hit to this entity with a relation.

import { useEffect, useMemo, useState } from "react";
import { RELATION_LABEL, useTuesdaySearch, type TuesdayActions, type TuesdayRelation, type TuesdaySearch, type TuesdaySearchHit } from "../../omega/tuesday";

const LINKABLE_KINDS = new Set(["item", "subitem", "task", "node"]);

/** Hits that can be linked (items, subitems, tasks), flattened from the grouped answer. */
export function linkableHits(s: TuesdaySearch | undefined): TuesdaySearchHit[] {
  return (s?.groups ?? []).flatMap((g) => g.items.map((h) => ({ ...h, kind: h.kind ?? g.kind }))).filter((h) => LINKABLE_KINDS.has(h.kind));
}

function useDebounced(value: string, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

interface Props {
  actions: TuesdayActions;
  linkedIds: Set<string>;
  initialQuery?: string;
  onDone(): void;
}

export function LinkExisting({ actions, linkedIds, initialQuery = "", onDone }: Props) {
  const [text, setText] = useState(initialQuery);
  const [relation, setRelation] = useState<TuesdayRelation>("related");
  const q = useDebounced(text);
  const search = useTuesdaySearch(q);
  const hits = useMemo(() => linkableHits(search.data), [search.data]);
  const link = (h: TuesdaySearchHit) => {
    const object_type = h.kind === "task" ? "task" : "node";
    actions.linkItem({ object_type, object_id: h.id, title: h.title, url: h.url }, relation).then(onDone, () => {});
  };
  return (
    <div className="tu-form" role="search" aria-label="Link a Tuesday item">
      <div className="tu-row">
        <input className="field" type="search" placeholder="Search Tuesday…" aria-label="Search Tuesday" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        <select className="field tu-rel" aria-label="Relation" value={relation} onChange={(e) => setRelation(e.target.value as TuesdayRelation)}>
          {Object.entries(RELATION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <ul className="tu-hits" aria-busy={search.loading}>
        {hits.map((h) => {
          const linked = linkedIds.has(`${h.kind === "task" ? "task" : "node"}:${h.id}`);
          return (
            <li key={`${h.kind}:${h.id}`}>
              <button type="button" className="tu-hit" disabled={linked || actions.pending} onClick={() => link(h)}>
                <span className="tu-hit-title">{h.title}</span>
                <span className="tu-hit-sub">{linked ? "Already linked" : [h.kind, h.subtitle].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          );
        })}
        {q.trim().length >= 2 && search.data && !hits.length && <li className="tu-note">No items match “{q.trim()}”.</li>}
        {search.error && <li className="tu-note bad">Search failed: {search.error.message}</li>}
      </ul>
      <div className="tu-form-actions">
        <button type="button" className="btn ghost" onClick={onDone}>Done</button>
      </div>
    </div>
  );
}
