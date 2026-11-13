// The page's labels as chips. Edit access adds one with a combobox that suggests labels already in use (GET
// /labels?q=) and removes one with its ×; both show at once and come back if the server says no.

import { memo, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { useDocsQuery } from "../../../data/hooks";
import { paths } from "../../../data/client";
import { asConnectError } from "../../../../omega/connect";
import { atLeast, type Label, type ListOut, type Page } from "../../../data/types";
import { addLabel, LABEL_RE, normLabel, removeLabel } from "./writes";

const MAX_SUGGESTIONS = 6;
/** The highlighted suggestion after an arrow key: -1 is the typed text, then 0..n-1, wrapping. */
const step = (a: number, d: number, n: number) => ((a + 1 + d + n + 1) % (n + 1)) - 1;

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

export function Labels({ page }: { page: Page }) {
  const canEdit = atLeast(page.my_level, "edit");
  const [error, setError] = useState<string | null>(null);
  const fail = (verb: string) => (e: unknown) => setError(`Couldn't ${verb}. ${asConnectError(e).hint || "Try again."}`);
  const add = (name: string) => {
    setError(null);
    void addLabel(page.id, name).catch(fail(`add “${normLabel(name)}”`));
  };
  const remove = (name: string) => {
    setError(null);
    void removeLabel(page.id, name).catch(fail(`remove “${name}”`));
  };
  return (
    <div className="dx-labels-box">
      {page.labels.length > 0 ? (
        <ul className="dx-labels" aria-label="Labels">
          {page.labels.map((l) => <Chip key={l} name={l} onRemove={canEdit ? remove : undefined} />)}
        </ul>
      ) : (
        !canEdit && <p className="dx-rail-empty">No labels.</p>
      )}
      {canEdit && <AddLabel have={page.labels} onAdd={add} onInvalid={setError} />}
      {error && <p className="dx-rail-note dx-bad" role="alert">{error}</p>}
    </div>
  );
}

const Chip = memo(function Chip({ name, onRemove }: { name: string; onRemove?(name: string): void }) {
  return (
    <li className="dx-label">
      <span>{name}</span>
      {onRemove && (
        <button type="button" className="dx-label-x" aria-label={`Remove label ${name}`} onClick={() => onRemove(name)}>
          <X size={12} aria-hidden />
        </button>
      )}
    </li>
  );
});

function AddLabel({ have, onAdd, onInvalid }: { have: string[]; onAdd(name: string): void; onInvalid(msg: string | null): void }) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const q = useDebounced(normLabel(draft), 150);
  const sugg = useDocsQuery<ListOut<Label>>(focused ? paths.labels(q) : null);
  // The last answer stays up while the next query loads, so the list updates in place instead of blinking.
  const last = useRef<ListOut<Label> | undefined>(undefined);
  if (sugg.data) last.current = sugg.data;
  const options = (focused ? (sugg.data ?? last.current)?.items ?? [] : []).filter((l) => !have.includes(l.name)).slice(0, MAX_SUGGESTIONS);
  const open = focused && options.length > 0;
  useEffect(() => setActive(-1), [q]);
  const commit = (raw: string) => {
    const name = normLabel(raw);
    if (!name) return;
    if (!LABEL_RE.test(name)) return onInvalid("A label is one word (no spaces or commas), up to 64 characters.");
    onInvalid(null);
    if (!have.includes(name)) onAdd(name);
    setDraft("");
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    const moves: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
    if (e.key in moves && options.length) {
      e.preventDefault();
      setActive((a) => step(a, moves[e.key], options.length));
    } else if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commit(active >= 0 && options[active] ? options[active].name : draft);
    } else if (e.key === "Escape" && (draft || open)) {
      e.preventDefault();
      e.stopPropagation();
      setDraft("");
      setFocused(false);
    }
  };
  return (
    <div className="dx-label-add">
      <input
        className="field" value={draft} placeholder="Add a label" aria-label="Add a label" role="combobox" aria-autocomplete="list"
        aria-expanded={open} aria-controls={`${id}-list`} aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        onChange={(e) => setDraft(e.target.value)} onKeyDown={key} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      />
      {open && (
        <ul className="dx-label-list" id={`${id}-list`} role="listbox" aria-label="Labels in use">
          {options.map((l, i) => (
            <li
              key={l.name} id={`${id}-${i}`} role="option" aria-selected={i === active} className="dx-label-opt"
              onMouseDown={(e) => e.preventDefault()} onClick={() => commit(l.name)}
            >
              <span>{l.name}</span>
              <span className="dx-label-n">{l.count.toLocaleString("en-US")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
