// A vertical list of choices with groups, icons, hints and an active row. Used by the slash menu, suggestions
// (the editor keeps focus; `active` is controlled) and focusable menus (block menu, pickers: `focusable`).
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { step, type MenuEntry } from "./menuStep";

export { step, type MenuEntry };

export interface MenuListProps {
  items: MenuEntry[];
  active: number;
  onActive(i: number): void;
  onPick(item: MenuEntry, i: number): void;
  label: string;
  /** Focus moves into the list (arrow keys handled here); otherwise the editor drives `active`. */
  focusable?: boolean;
  empty?: ReactNode;
  className?: string;
  id?: string;
}

export function MenuList({ items, active, onActive, onPick, label, focusable, empty, className, id }: MenuListProps) {
  const list = useRef<HTMLDivElement>(null);
  const uid = useId();
  const base = id ?? `os-menu-${uid}`;
  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView({ block: "nearest" });
    if (focusable) el?.focus({ preventScroll: true });
  }, [active, focusable, items]);
  const onKey = (e: KeyboardEvent) => {
    if (!focusable) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      onActive(step(items, active, e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      onActive(e.key === "Home" ? step(items, -1, 1) : step(items, items.length, -1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const it = items[active];
      if (it && !it.disabled) onPick(it, active);
    }
  };
  let lastGroup: string | undefined;
  return (
    <div
      ref={list}
      id={base}
      role={items.length ? (focusable ? "menu" : "listbox") : undefined}
      aria-label={items.length ? label : undefined}
      aria-activedescendant={!focusable && items[active] ? `${base}-${active}` : undefined}
      className={`os-menu${className ? ` ${className}` : ""}`}
      onKeyDown={onKey}
    >
      {items.length === 0 ? <div className="os-menu-empty" role="status">{empty ?? "No matches"}</div> : null}
      {items.map((it, i) => {
        const head = it.group && it.group !== lastGroup ? it.group : null;
        lastGroup = it.group;
        return (
          <div key={it.key} role="presentation">
            {head ? <div className="os-menu-group" role="presentation">{head}</div> : null}
            <div
              id={`${base}-${i}`}
              data-index={i}
              role={focusable ? (it.checked === undefined ? "menuitem" : "menuitemradio") : "option"}
              aria-selected={!focusable ? i === active : undefined}
              aria-checked={it.checked}
              aria-disabled={it.disabled || undefined}
              tabIndex={focusable ? (i === active ? 0 : -1) : undefined}
              className={`os-menu-item${i === active ? " is-active" : ""}${it.danger ? " is-danger" : ""}`}
              onMouseMove={() => i !== active && !it.disabled && onActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => !it.disabled && onPick(it, i)}
            >
              {it.icon ? <span className="os-menu-icon" aria-hidden="true">{it.icon}</span> : null}
              <span className="os-menu-text">
                <span className="os-menu-label">{it.label}</span>
                {it.detail ? <span className="os-menu-detail">{it.detail}</span> : null}
              </span>
              {it.hint ? <span className="os-menu-hint">{it.hint}</span> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
