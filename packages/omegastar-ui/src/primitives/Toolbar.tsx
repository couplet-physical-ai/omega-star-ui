// Toolbar (a labelled row of controls; ←/→ move between its buttons) and SearchInput (a labelled
// type="search" box that reports after a short pause, and clears on Escape).
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Glyph } from "./Button";
import { cx } from "./util";

export function Toolbar({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.key !== "ArrowRight" && e.key !== "ArrowLeft") || !(e.target instanceof HTMLButtonElement)) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
    const i = buttons.indexOf(e.target);
    const next = buttons[(i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
    e.preventDefault();
    next?.focus();
  };
  return (
    <div role="toolbar" aria-label={label} className={cx("osui-toolbar", className)} onKeyDown={onKey}>
      {children}
    </div>
  );
}

/** Pushes what follows it to the toolbar's end. */
export const ToolbarSpacer = () => <span className="osui-toolbar-spacer" aria-hidden />;

export interface SearchInputProps {
  value: string;
  /** Called after `debounceMs` of no typing (0: on every keystroke), and at once on Escape / Enter. */
  onChange(q: string): void;
  label?: string;
  placeholder?: string;
  debounceMs?: number;
  className?: string;
}

export function SearchInput({ value, onChange, label = "Search", placeholder = "Search…", debounceMs = 250, className }: SearchInputProps) {
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const report = useRef(onChange);
  report.current = onChange;
  useEffect(() => setText(value), [value]);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const flush = (q: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    report.current(q);
  };
  const type = (q: string) => {
    setText(q);
    if (debounceMs <= 0) return flush(q);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(q), debounceMs);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && text) {
      e.stopPropagation();
      setText("");
      flush("");
    } else if (e.key === "Enter") flush(text);
  };
  return (
    <span className={cx("osui-search", className)}>
      <Glyph name="search" />
      <input type="search" className="osui-input" aria-label={label} placeholder={placeholder} value={text} onChange={(e) => type(e.target.value)} onKeyDown={onKey} />
    </span>
  );
}
