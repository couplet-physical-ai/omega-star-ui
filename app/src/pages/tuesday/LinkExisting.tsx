// "Link existing": search Tuesday as you (starting from the record's title) and link a task to
// this record with a relation; each hit has its own Link button.

import { useEffect, useMemo, useState } from "react";
import { useTuesdaySearch, type TuesdayActions, type TuesdayRelation, type TuesdaySearch, type TuesdaySearchHit } from "../../omega/tuesday";
import { errorText } from "../../ui/human";
import { relationChoice } from "./words";

const LINKABLE_KINDS = new Set(["item", "subitem", "task", "node"]);
const RELATIONS: TuesdayRelation[] = ["related", "tracks", "blocks", "caused_by"];

/** Hits that can be linked (items, subitems, tasks), flattened from the grouped answer. */
export function linkableHits(s: TuesdaySearch | undefined): TuesdaySearchHit[] {
  return (s?.groups ?? []).flatMap((g) => g.items.map((h) => ({ ...h, kind: h.kind ?? g.kind }))).filter((h) => LINKABLE_KINDS.has(h.kind));
}

/** `value` once it has stopped changing for `ms`. */
export function useDebounced(value: string, ms = 250) {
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
  /** The record's kind, for "Tracks this fault". */
  kind?: string;
  initialQuery?: string;
  onDone(): void;
}

const keyOf = (h: TuesdaySearchHit) => `${h.kind === "task" ? "task" : "node"}:${h.id}`;

export function LinkExisting({ actions, linkedIds, kind = "record", initialQuery = "", onDone }: Props) {
  const [text, setText] = useState(initialQuery);
  const [relation, setRelation] = useState<TuesdayRelation>("related");
  const [error, setError] = useState<string | null>(null);
  const q = useDebounced(text);
  const search = useTuesdaySearch(q);
  const hits = useMemo(() => linkableHits(search.data), [search.data]);
  const link = (h: TuesdaySearchHit) => {
    setError(null);
    const object_type = h.kind === "task" ? "task" : "node";
    actions.linkItem({ object_type, object_id: h.id, title: h.title, url: h.url }, relation).then(onDone, (err: unknown) => {
      actions.clearError();
      const w = errorText(err, { writing: true });
      setError(`Couldn't link “${h.title}”: ${w.title.toLowerCase()}. ${w.fix}`);
    });
  };
  return (
    <div className="tu-form" role="search" aria-label="Link a Tuesday task">
      <label className="tu-row"><span>Find</span><input className="field" type="search" placeholder="Search Tuesday…" value={text} onChange={(e) => setText(e.target.value)} autoFocus /></label>
      <label className="tu-row">
        <span>Link as</span>
        <select className="field" value={relation} onChange={(e) => setRelation(e.target.value as TuesdayRelation)}>
          {RELATIONS.map((r) => <option key={r} value={r}>{relationChoice(r, kind)}</option>)}
        </select>
      </label>
      <ul className="tu-hits" aria-busy={search.loading} aria-label="Matching tasks">
        {hits.map((h) => <Hit key={`${h.kind}:${h.id}`} hit={h} linked={linkedIds.has(keyOf(h))} busy={actions.pending} onLink={() => link(h)} />)}
        {q.trim().length >= 2 && search.data && !hits.length && <li className="tu-note">No tasks match “{q.trim()}”. Try fewer words.</li>}
        {search.error && <li className="tu-note bad">Couldn't search Tuesday: {errorText(search.error).title.toLowerCase()}.</li>}
      </ul>
      {error && <p className="tu-note bad" role="alert">{error}</p>}
      <div className="tu-form-actions">
        <button type="button" className="btn ghost" onClick={onDone}>Close</button>
      </div>
    </div>
  );
}

function Hit({ hit, linked, busy, onLink }: { hit: TuesdaySearchHit; linked: boolean; busy: boolean; onLink(): void }) {
  return (
    <li className="tu-hit">
      <span className="tu-hit-text">
        <span className="tu-hit-title">{hit.title}</span>
        {hit.subtitle && <span className="tu-hit-sub">{hit.subtitle.replace(/\[[^\]]*\]\s*/g, "")}</span>}
      </span>
      {linked ? <span className="tu-hit-linked">Linked</span> : <button type="button" className="btn" disabled={busy} aria-label={`Link “${hit.title}”`} onClick={onLink}>Link</button>}
    </li>
  );
}
