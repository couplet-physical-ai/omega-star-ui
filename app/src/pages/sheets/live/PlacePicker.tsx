// A searchable, name-first location picker (combobox + grouped listbox): "Rack slot A8U" with its code
// muted, grouped by site, recently picked places first. Replaces 200-option code-first <select>s.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, MapPin, X } from "lucide-react";
import type { PlaceOption } from "./places";
import "./PlacePicker.css";

const RECENT_KEY = "omega.places.recent";
const MAX_RECENT = 5;
const MAX_SHOWN = 150;

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function pushRecent(id: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, MAX_RECENT)));
  } catch {
    /* private mode: recents are a nicety */
  }
}

interface Props {
  options: readonly PlaceOption[];
  value: string;
  onChange(id: string): void;
  /** Accessible name ("Location", "Put it at"). */
  label: string;
  /** Shown when nothing is picked; with it, the list offers "All" as its first entry. */
  allLabel?: string;
  className?: string;
}

interface Item {
  opt: PlaceOption | null;
  group: string;
}

function itemsFor(options: readonly PlaceOption[], q: string, allLabel?: string): Item[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = options.filter((o) => words.every((w) => o.text.includes(w)));
  const out: Item[] = [];
  if (allLabel && !words.length) out.push({ opt: null, group: "" });
  if (!words.length) {
    const byId = new Map(options.map((o) => [o.id, o]));
    for (const id of readRecent()) {
      const o = byId.get(id);
      if (o) out.push({ opt: o, group: "Recent" });
    }
  }
  for (const o of hit.slice(0, MAX_SHOWN)) out.push({ opt: o, group: o.group });
  return out;
}

export function PlacePicker({ options, value, onChange, label, allLabel, className }: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const picked = useMemo(() => options.find((o) => o.id === value) ?? null, [options, value]);
  const items = useMemo(() => (open ? itemsFor(options, q, allLabel) : []), [open, options, q, allLabel]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    addEventListener("mousedown", close);
    return () => removeEventListener("mousedown", close);
  }, [open]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const choose = (it: Item | undefined) => {
    if (!it) return;
    if (it.opt) pushRecent(it.opt.id);
    onChange(it.opt?.id ?? "");
    setOpen(false);
    setQ("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setOpen(true);
      setActive((a) => Math.max(0, Math.min(items.length - 1, a + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      choose(items[active]);
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      setOpen(false);
      setQ("");
    }
  };

  const shown = open ? q : picked ? picked.name : "";
  return (
    <div className={"lt-place" + (open ? " open" : "") + (className ? " " + className : "")} ref={root}>
      <MapPin className="lt-place-icon" aria-hidden />
      <input
        className="field"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && items[active] ? `${id}-${active}` : undefined}
        placeholder={picked ? picked.name : allLabel ?? "Find a place…"}
        title={picked ? `${picked.name} · ${picked.code}` : undefined}
        value={shown}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={onKey}
      />
      {picked && allLabel ? (
        <button type="button" className="lt-place-clear" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange("")}>
          <X aria-hidden />
        </button>
      ) : (
        <ChevronDown className="lt-place-chev" aria-hidden />
      )}
      {open && (
        <ul className="lt-place-list" id={`${id}-list`} role="listbox" aria-label={label} ref={list}>
          {items.length === 0 && <li className="lt-place-none">No place matches “{q}”</li>}
          {items.map((it, i) => (
            <PlaceRow key={`${it.group}:${it.opt?.id ?? "all"}`} it={it} i={i} id={id} first={i === 0 || items[i - 1].group !== it.group} on={i === active} sel={(it.opt?.id ?? "") === value} allLabel={allLabel} onPick={() => choose(it)} onHover={() => setActive(i)} />
          ))}
        </ul>
      )}
    </div>
  );
}

interface RowProps {
  it: Item;
  i: number;
  id: string;
  first: boolean;
  on: boolean;
  sel: boolean;
  allLabel?: string;
  onPick(): void;
  onHover(): void;
}

function PlaceRow({ it, i, id, first, on, sel, allLabel, onPick, onHover }: RowProps) {
  return (
    <>
      {first && it.group && (
        <li className="lt-place-group" role="presentation">
          {it.group}
        </li>
      )}
      <li
        id={`${id}-${i}`}
        data-i={i}
        role="option"
        aria-selected={sel}
        className={"lt-place-opt" + (on ? " on" : "")}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onPick}
        onMouseMove={onHover}
      >
        <span className="lt-place-name">{it.opt ? it.opt.name : allLabel}</span>
        {it.opt && <span className="lt-place-code">{it.opt.code}</span>}
      </li>
    </>
  );
}
