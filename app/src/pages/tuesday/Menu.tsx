// A small menu button (the kit has none yet): opens a list of choices, arrow keys move, Escape or a
// click outside closes and returns focus to the button. Choosing commits; nothing writes on focus.

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export interface MenuItem {
  key: string;
  label: ReactNode;
  onSelect(): void;
  /** Set for a single-choice list (menuitemradio). */
  checked?: boolean;
  danger?: boolean;
}

interface Props {
  /** The button's accessible name, e.g. "Status: In progress" or "More actions". */
  label: string;
  button: ReactNode;
  items: MenuItem[];
  buttonClass?: string;
  disabled?: boolean;
  align?: "start" | "end";
}

function useOutside(open: boolean, wrap: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => wrap.current && !wrap.current.contains(e.target as Node) && close();
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [open, wrap, close]);
}

export function Menu({ label, button, items, buttonClass = "", disabled, align = "start" }: Props) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement | null>(null);
  const btn = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLUListElement | null>(null);
  const close = useRef(() => setOpen(false)).current;
  useOutside(open, wrap, close);
  useEffect(() => {
    if (!open) return;
    const all = [...(list.current?.querySelectorAll<HTMLButtonElement>("[role^=menuitem]") ?? [])];
    (all.find((b) => b.getAttribute("aria-checked") === "true") ?? all[0])?.focus();
  }, [open]);
  const shut = () => (setOpen(false), btn.current?.focus());
  const onKey = (e: KeyboardEvent) => {
    const all = [...(list.current?.querySelectorAll<HTMLButtonElement>("[role^=menuitem]") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") (e.preventDefault(), shut());
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), all[(at + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus());
    else if (e.key === "Tab") setOpen(false);
  };
  return (
    <span className="tu-menu" ref={wrap} onKeyDown={open ? onKey : undefined}>
      <button ref={btn} type="button" className={buttonClass} aria-label={label} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        {button}
      </button>
      {open && (
        <ul ref={list} className={`tu-menu-list ${align}`} role="menu" aria-label={label}>
          {items.map((it) => (
            <li key={it.key} role="none">
              <button
                type="button" role={it.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={it.checked} tabIndex={-1}
                className={`tu-menu-item${it.danger ? " danger" : ""}`} onClick={() => (shut(), it.onSelect())}
              >
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
