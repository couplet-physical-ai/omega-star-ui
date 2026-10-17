// Keyboard for a list of tab rows (the sidebar's, the top bar's): Tab lands on the tab in front;
// arrows move between rows, Home/End jump, Return or Space shows the row's tab, Delete closes it,
// Shift+F10 or the menu key opens its menu. Rows carry `data-tab-id`; one `onKeyDown` on the list.

import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent } from "react";

export interface RovingHandlers {
  select(id: string): void;
  close(id: string): void;
  /** Opens the row's menu at a point (a fake mouse event at the row's corner). */
  menu(id: string, e: MouseEvent): void;
}

/** A stand-in mouse event at the element's bottom-left, for keyboard-opened menus. */
export function menuEventAt(el: Element): MouseEvent {
  const r = el.getBoundingClientRect();
  return { clientX: r.left + 12, clientY: r.bottom + 2, preventDefault() {}, stopPropagation() {} } as unknown as MouseEvent;
}

export function rovingKeyDown(e: ReactKeyboardEvent<HTMLElement>, h: RovingHandlers, orientation: "vertical" | "horizontal" = "vertical") {
  const target = e.target as HTMLElement;
  const row = target.closest<HTMLElement>("[data-tab-id]");
  // Only the rows themselves (not a rename field or a button inside one).
  if (!row || row !== target) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-tab-id]")];
  const i = rows.indexOf(row);
  const id = row.dataset.tabId!;
  const next = orientation === "vertical" ? "ArrowDown" : "ArrowRight";
  const prev = orientation === "vertical" ? "ArrowUp" : "ArrowLeft";
  const focus = (n: number) => rows[Math.max(0, Math.min(rows.length - 1, n))]?.focus();
  if (e.key === next) focus(i + 1);
  else if (e.key === prev) focus(i - 1);
  else if (e.key === "Home") focus(0);
  else if (e.key === "End") focus(rows.length - 1);
  else if (e.key === "Enter" || e.key === " ") h.select(id);
  else if (e.key === "Delete" || e.key === "Backspace") {
    // Focus stays in the list: on the next row, or the previous one at the end.
    const after = rows[i + 1] ?? rows[i - 1];
    h.close(id);
    if (after) requestAnimationFrame(() => (after.isConnected ? after : null)?.focus());
  } else if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") h.menu(id, menuEventAt(row));
  else return;
  e.preventDefault();
  e.stopPropagation();
}
