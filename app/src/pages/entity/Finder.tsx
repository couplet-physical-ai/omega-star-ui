// A Record tab opened without {type, id} (from the catalog): find one; this tab becomes it. The query
// and the kind filter live in the tab params (`q`, `kind`), so a restored or shared tab finds again.

import { Search } from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { PageHeader } from "../../ui/flow";
import { ErrorNote, statusWord } from "../../ui/human";
import { docTitle } from "./history";
import { describe, ENTITIES, type EntityType } from "./kinds";
import { chipCode, KindIcon } from "./parts";
import { useRecent } from "./recent";
import { useRecordSearch, type RecordHit } from "./search";
import { useEntity } from "./useEntity";

/** The kind filter's chips (serials are "Units" to people). */
const KINDS: { key: string; label: string; types: EntityType[] }[] = [
  { key: "", label: "All", types: [] },
  { key: "serial", label: "Units", types: ["serial"] },
  { key: "lot", label: "Lots", types: ["lot"] },
  { key: "part", label: "Parts", types: ["part", "part_revision"] },
  { key: "location", label: "Locations", types: ["location"] },
  { key: "site", label: "Sites", types: ["site"] },
  { key: "ncr", label: "NCRs", types: ["ncr"] },
];

/** The code with the typed text in bold ("X04R1-E280-6894-**0058**-00A4"), middle-cut when long. */
export function Marked({ code, q }: { code: string; q: string }): ReactNode {
  const word = q.trim().split(/\s+/).find((w) => w.length >= 2 && code.toLowerCase().includes(w.toLowerCase()));
  if (!word) return chipCode(code, 32);
  const at = code.toLowerCase().indexOf(word.toLowerCase());
  return (
    <>
      {code.slice(0, at)}
      <mark className="ent-find-mark">{code.slice(at, at + word.length)}</mark>
      {code.slice(at + word.length)}
    </>
  );
}

/** Words typed (2+ characters) the title doesn't hold but the code does: then the code shows, marked. */
export function codeMatched(title: string, code: string, q: string): boolean {
  const words = q.trim().toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
  const t = title.toLowerCase();
  return words.some((w) => !t.includes(w) && code.toLowerCase().includes(w));
}

/** A hit's title in words: a document by its own name, not its run code or "(simulated)". */
const hitTitle = (h: RecordHit) => (h.type === "document" && (h.title || h.code) ? docTitle(h.title || h.code) : h.title);

/** The exact hit's kind · status: a unit isn't mirrored, so its status comes from one cached GET. */
function ExactKind({ h }: { h: RecordHit }) {
  const { row } = useEntity(h.type, h.status ? null : h.id);
  return <>{kindLine(h.status ? h : { ...h, status: describe(h.type, row).status })}</>;
}

const kindName = (t: EntityType) => (t === "serial" ? "Unit" : ENTITIES[t].label);
/** "Unit · Installed · Alpine"; under its kind's group heading the kind word is dropped. */
const kindLine = (h: RecordHit, withKind = true) => {
  const st = h.status ? statusWord(h.type, h.status).label : "";
  return [withKind && kindName(h.type), st, h.context].filter(Boolean).join(" · ");
};

/** The kind in the plural for a group heading ("Units", "Lots", "NCRs"). */
const plural = (t: EntityType) => {
  const w = kindName(t);
  return /[A-Z]{2,}$/.test(w) ? `${w}s` : /s$/.test(w) ? w : /y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`;
};

interface HitGroup {
  key: string;
  label: string | null;
  items: { h: RecordHit; i: number }[];
}

/** The exact match first (no heading), then one group per kind in the order they first rank. Indexes stay flat. */
function groupHits(hits: readonly RecordHit[]): { flat: RecordHit[]; groups: HitGroup[] } {
  const exact = hits.filter((h) => h.source === "exact");
  const rest = hits.filter((h) => h.source !== "exact");
  const order: EntityType[] = [];
  for (const h of rest) if (!order.includes(h.type)) order.push(h.type);
  const flat = [...exact, ...order.flatMap((t) => rest.filter((h) => h.type === t))];
  let i = 0;
  const groups: HitGroup[] = [];
  if (exact.length) groups.push({ key: "exact", label: null, items: exact.map((h) => ({ h, i: i++ })) });
  for (const t of order) groups.push({ key: t, label: order.length > 1 || exact.length ? plural(t) : null, items: rest.filter((h) => h.type === t).map((h) => ({ h, i: i++ })) });
  return { flat, groups };
}

export interface FinderProps {
  pick(type: EntityType, id: string): void;
  /** The tab's `q` / `kind` params (kept across restore); absent → local state only. */
  q?: string;
  kind?: string;
  setFind?(p: { q?: string; kind?: string }): void;
  /** A link named a record type that doesn't exist ("bogus"): say so above the search. */
  badType?: string;
}

export function Finder({ pick, q: q0 = "", kind: kind0 = "", setFind, badType }: FinderProps) {
  const [q, setQ] = useState(q0);
  const [kind, setKind] = useState(kind0);
  const [sel, setSel] = useState(0);
  const { hits: all, searching } = useRecordSearch(q, 30);
  const recent = useRecent();
  const types = KINDS.find((k) => k.key === kind)?.types ?? [];
  const { flat: hits, groups } = useMemo(() => groupHits((types.length ? all.filter((h) => types.includes(h.type)) : all).slice(0, 20)), [all, types]);
  // The query reaches the tab params after a pause (typing doesn't rewrite the tab on every key).
  useEffect(() => {
    if (!setFind || (q === q0 && kind === kind0)) return;
    const t = setTimeout(() => setFind({ q: q.trim() || undefined, kind: kind || undefined }), 400);
    return () => clearTimeout(t);
  }, [q, kind, q0, kind0, setFind]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") setSel((s) => Math.min(hits.length - 1, s + 1));
    else if (e.key === "ArrowUp") setSel((s) => Math.max(0, s - 1));
    else if (e.key === "Enter" && hits[sel]) pick(hits[sel].type, hits[sel].id);
    else return;
    e.preventDefault();
  };
  const typed = q.trim().length >= 2;
  return (
    <div className="page-pad ent-pad ent-finder">
      {badType && (
        <ErrorNote title={`There's no record type called “${badType}”`}>The link may be old or mistyped. Search for the record below.</ErrorNote>
      )}
      <PageHeader title="Find a record" icon={<Search size={18} />} tip="Every record Omega Star keeps: units, lots, parts, places, sites, quality reports and more. Type a code, its last few characters, or words from its title." />
      <label className="ent-find-field">
        <Search size={16} aria-hidden />
        <input
          className="field"
          type="search"
          aria-label="Find a record"
          placeholder="Unit, lot, part, place or site — or scan a code"
          autoFocus
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={onKey}
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls="ent-find-list"
          aria-activedescendant={hits.length ? `ent-find-${sel}` : undefined}
        />
      </label>
      <div className="ent-find-kinds" role="group" aria-label="Kind of record">
        {KINDS.map((k) => (
          <button key={k.key} type="button" className={`ent-find-kindchip${kind === k.key ? " on" : ""}`} aria-pressed={kind === k.key} onClick={() => (setKind(k.key), setSel(0))}>
            {k.label}
          </button>
        ))}
      </div>
      {!typed && recent.length > 0 && (
        <section className="ent-find-recent" aria-labelledby="ent-find-recent-h">
          <h2 id="ent-find-recent-h">Recently opened</h2>
          <ul>
            {recent.filter((r) => !types.length || types.includes(r.type)).map((r) => (
              <li key={`${r.type}:${r.id}`}>
                <button type="button" className="ent-find-recent-item" onClick={() => pick(r.type, r.id)} title={r.code && r.code !== r.title ? r.code : undefined}>
                  <KindIcon type={r.type} size={14} />
                  <span className="ent-find-title">{r.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ul className="ent-find-list" id="ent-find-list" role="listbox" aria-label="Matching records" aria-busy={searching}>
        {groups.map((g) => {
          const rows = g.items.map(({ h, i }) => {
            const title = hitTitle(h);
            return (
            <li
              key={`${h.type}:${h.id}`}
              id={`ent-find-${i}`}
              role="option"
              aria-selected={i === sel}
              className={i === sel ? "on" : undefined}
              onMouseMove={() => setSel(i)}
              onClick={() => pick(h.type, h.id)}
              title={title && h.code ? h.code : undefined}
            >
              <KindIcon type={h.type} size={15} />
              <span className="ent-find-name">
                <span className="ent-find-title">{title || h.code}</span>
                {title && codeMatched(title, h.code, q) && <span className="ent-find-code mono"><Marked code={h.code} q={q} /></span>}
              </span>
              <span className="ent-find-kind">
                {h.source === "exact" ? <><span className="ent-find-exact">Exact match</span><ExactKind h={h} /></> : kindLine(h, !g.label)}
              </span>
            </li>
            );
          });
          if (!g.label) return rows;
          return (
            <li key={g.key} role="presentation" className="ent-find-group">
              <ul role="group" aria-labelledby={`ent-find-g-${g.key}`}>
                <li role="presentation" id={`ent-find-g-${g.key}`} className="ent-find-group-h">{g.label} <span className="ent-find-group-n">{g.items.length}</span></li>
                {rows}
              </ul>
            </li>
          );
        })}
        {typed && !searching && !hits.length && (
          <li className="ent-find-none">Nothing matches “{q.trim()}”{kind ? ` in ${KINDS.find((k) => k.key === kind)?.label.toLowerCase()}` : ""}. Try the last 4 characters of a lot or serial.</li>
        )}
      </ul>
    </div>
  );
}
