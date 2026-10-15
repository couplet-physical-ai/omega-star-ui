// A Record tab opened without {type, id} (from the catalog): find one; this tab becomes it.

import { useState, type KeyboardEvent } from "react";
import { Search } from "lucide-react";
import { ENTITIES, words, type EntityType } from "./kinds";
import { KindIcon } from "./parts";
import { useRecordSearch } from "./search";

export function Finder({ pick }: { pick(type: EntityType, id: string): void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const { hits, searching } = useRecordSearch(q, 20);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") setSel((s) => Math.min(hits.length - 1, s + 1));
    else if (e.key === "ArrowUp") setSel((s) => Math.max(0, s - 1));
    else if (e.key === "Enter" && hits[sel]) pick(hits[sel].type, hits[sel].id);
    else return;
    e.preventDefault();
  };
  return (
    <div className="page-pad ent-pad ent-finder">
      <h1>Find a record</h1>
      <p className="muted">A part number, serial, lot, site, NCR, fault or work order — or scan a barcode.</p>
      <label className="ent-find-field">
        <Search size={16} aria-hidden />
        <input
          className="field"
          type="search"
          aria-label="Find a record"
          placeholder="P3-000123, LOT-2026-0917, SITE-ALPINE…"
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
      <ul className="ent-find-list" id="ent-find-list" role="listbox" aria-busy={searching}>
        {hits.map((h, i) => (
          <li
            key={`${h.type}:${h.id}`}
            id={`ent-find-${i}`}
            role="option"
            aria-selected={i === sel}
            className={i === sel ? "on" : undefined}
            onMouseMove={() => setSel(i)}
            onClick={() => pick(h.type, h.id)}
          >
            <KindIcon type={h.type} size={15} />
            <span className="ent-find-code">{h.code}</span>
            <span className="ent-find-title">{h.title}</span>
            <span className="ent-find-kind">{h.source === "exact" ? "Exact match" : ENTITIES[h.type].label}{h.status ? ` · ${words(h.status)}` : ""}</span>
          </li>
        ))}
        {q.trim().length >= 2 && !searching && !hits.length && <li className="ent-find-none">No record matches “{q.trim()}”.</li>}
      </ul>
    </div>
  );
}
