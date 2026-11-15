// The switcher's list: a find field, Starred spaces, then team and personal spaces (name and a quiet key), then
// Your personal space and Create a space. Arrows move through all of it, Return picks, Escape closes.

import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, Plus, Search } from "lucide-react";
import type { DocSpace } from "../../data/types";
import { docsHref, docsRef, isPlainClick } from "../nav";
import { prefetchTree } from "./here";
import { SpaceMark } from "./Rows";

type Item = { kind: "space"; space: DocSpace } | { kind: "personal" } | { kind: "create" };

interface Group {
  title: string | null;
  /** Each item with its place in the whole list (what the arrows move through). */
  items: { item: Item; n: number }[];
}

export interface SpacePickerProps {
  /** Every space, already in switcher order (sortSpaces). */
  spaces: DocSpace[];
  current: string | null;
  /** Making your personal space right now. */
  busy: boolean;
  /** Why the last action failed, in words. */
  problem: string | null;
  onPick(key: string): void;
  onPersonal(): void;
  onCreate(): void;
}

const matches = (s: DocSpace, q: string) => !q || s.name.toLowerCase().includes(q) || s.key.toLowerCase().includes(q);

function groupsFor(spaces: DocSpace[], q: string): Group[] {
  const hits = spaces.filter((s) => matches(s, q));
  const of = (f: (s: DocSpace) => boolean) => hits.filter(f).map((space): Item => ({ kind: "space", space }));
  const raw: { title: string | null; items: Item[] }[] = [
    { title: "Starred", items: of((s) => s.starred) },
    { title: "Team spaces", items: of((s) => !s.starred && s.kind !== "personal") },
    { title: "Personal spaces", items: of((s) => !s.starred && s.kind === "personal") },
    { title: null, items: [{ kind: "personal" }, { kind: "create" }] },
  ];
  let n = 0;
  return raw.filter((g) => g.items.length > 0).map((g) => ({ title: g.title, items: g.items.map((item) => ({ item, n: n++ })) }));
}

const itemKey = (it: Item) => (it.kind === "space" ? it.space.key : it.kind);

function Option({ id, item, active, current, busy, onHover, onChoose }: { id: string; item: Item; active: boolean; current: boolean; busy: boolean; onHover(): void; onChoose(): void }) {
  const cls = `docs-opt${active ? " active" : ""}`;
  if (item.kind !== "space") {
    const label = item.kind === "create" ? "Create a space" : busy ? "Making your personal space…" : "Your personal space";
    return (
      <div id={id} role="option" aria-selected={false} aria-disabled={busy || undefined} className={cls} onMouseMove={onHover} onClick={onChoose}>
        {item.kind === "create" ? <span className="docs-mark" style={{ width: 18, height: 18 }} aria-hidden><Plus size={12} /></span> : <SpaceMark name="" personal />}
        <span className="docs-opt-name">{label}</span>
      </div>
    );
  }
  const s = item.space;
  return (
    <a
      id={id}
      role="option"
      aria-selected={current}
      tabIndex={-1}
      href={docsHref(docsRef.space(s.key))}
      data-own-click
      className={cls}
      onMouseMove={onHover}
      onPointerEnter={() => prefetchTree(s.key)}
      onClick={(e) => {
        if (!isPlainClick(e)) return;
        e.preventDefault();
        onChoose();
      }}
    >
      <SpaceMark icon={s.icon} name={s.name} personal={s.kind === "personal"} />
      <span className="docs-opt-name">{s.name || "Untitled space"}</span>
      <span className="docs-opt-key">{s.key}</span>
      <span className="docs-opt-check" aria-hidden>{current && <Check size={13} />}</span>
    </a>
  );
}

export function SpacePicker({ spaces, current, busy, problem, onPick, onPersonal, onCreate }: SpacePickerProps) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const groups = useMemo(() => groupsFor(spaces, needle), [spaces, needle]);
  const flat = useMemo(() => groups.flatMap((g) => g.items.map((x) => x.item)), [groups]);
  const start = Math.max(0, flat.findIndex((it) => it.kind === "space" && it.space.key === current));
  const [active, setActive] = useState(start);
  const at = Math.min(active, flat.length - 1);
  const base = useId();
  const optId = (i: number) => `${base}-o${i}`;
  useEffect(() => {
    document.getElementById(optId(at))?.scrollIntoView?.({ block: "nearest" });
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (it: Item | undefined) => {
    if (!it) return;
    if (it.kind === "space") onPick(it.space.key);
    else if (it.kind === "create") onCreate();
    else if (!busy) onPersonal();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = flat.length;
    if (e.key === "ArrowDown") setActive((at + 1) % n);
    else if (e.key === "ArrowUp") setActive((at - 1 + n) % n);
    else if (e.key === "Enter") choose(flat[at]);
    else return;
    e.preventDefault();
  };
  const spacesShown = flat.some((it) => it.kind === "space");
  const option = ({ item: it, n }: { item: Item; n: number }): ReactNode => (
    <Option key={itemKey(it)} id={optId(n)} item={it} active={n === at} current={it.kind === "space" && it.space.key === current} busy={busy} onHover={() => setActive(n)} onChoose={() => choose(it)} />
  );
  return (
    <div className="docs-picker">
      <label className="docs-picker-find">
        <Search size={14} aria-hidden />
        <input
          data-autofocus
          role="combobox"
          aria-label="Find a space"
          aria-expanded="true"
          aria-controls={`${base}-list`}
          aria-activedescendant={flat.length ? optId(at) : undefined}
          aria-autocomplete="list"
          placeholder="Find a space"
          spellCheck={false}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
        />
      </label>
      <div className="docs-picker-list" role="listbox" id={`${base}-list`} aria-label="Spaces">
        {!spacesShown && <p className="docs-picker-none">{needle ? `No space matches "${q.trim()}".` : "No spaces yet. Create the first one."}</p>}
        {groups.map((g) => (
          <div key={g.title ?? "more"} role="group" aria-label={g.title ?? "More"} className={g.title ? "docs-picker-group" : "docs-picker-group more"}>
            {g.title && <div className="docs-picker-label" aria-hidden>{g.title}</div>}
            {g.items.map(option)}
          </div>
        ))}
      </div>
      {problem && <p className="docs-picker-problem" role="alert">{problem}</p>}
    </div>
  );
}
