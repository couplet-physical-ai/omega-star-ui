// Small pieces every Customize surface shares: an icon button with a name, the "Hidden" pill, rename in place,
// Alt+↑/↓ moves, and focus that follows a moved row (React may re-insert the focused node).
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import type { Dir } from "./ops";

export function IconBtn({ icon: Icon, label, onClick, disabled, act, pressed }: { icon: LucideIcon; label: string; onClick(): void; disabled?: boolean; act: string; pressed?: boolean }) {
  return (
    <button type="button" className="btn ghost icon cz-icon" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} data-act={act} onClick={onClick}>
      <Icon size={14} aria-hidden />
    </button>
  );
}

export function HiddenPill(): ReactNode {
  return <span className="cz-pill">Hidden</span>;
}

/** An input over a name: Enter or leaving saves, Escape keeps the old name (and doesn't leave Customize). */
export function RenameField({ initial, label, onDone }: { initial: string; label: string; onDone(text: string | null): void }) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const end = (text: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(text === null || text.trim() === initial ? null : text);
  };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      end(value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      end(null);
    }
  };
  return (
    <input
      className="field cz-rename"
      aria-label={label}
      value={value}
      maxLength={80}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={keys}
      onBlur={() => end(value)}
    />
  );
}

/** Alt+↑ / Alt+↓ anywhere in a row; with `bare`, plain ↑ / ↓ too (on a drag handle). */
export function moveKeys(move: (dir: Dir) => void, bare = false) {
  return (e: KeyboardEvent) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (!e.altKey && !(bare && !e.shiftKey && !e.metaKey && !e.ctrlKey)) return;
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    e.preventDefault();
    e.stopPropagation();
    move(e.key === "ArrowUp" ? -1 : 1);
  };
}

let wanted: { selector: string; at: number } | null = null;

/** After the next render, focus the element matching `selector` (a moved row's same control). */
export function refocus(selector: string): void {
  wanted = { selector, at: Date.now() };
}

export function useRefocus(root: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    if (wanted && Date.now() - wanted.at > 2000) wanted = null;
    if (!wanted || !root.current) return;
    const hit = root.current.querySelector<HTMLElement>(wanted.selector);
    if (!hit) return;
    wanted = null;
    // A move to the top disables "Move up": focus the row's next control that still works.
    const el = (hit as HTMLButtonElement).disabled ? hit.closest("[data-cz-id]")?.querySelector<HTMLElement>("[data-act]:not([disabled])") : hit;
    if (el && document.activeElement !== el) el.focus();
  });
}

/** The control that had focus in a row (its `data-act`), so a keyboard move keeps it there. */
export const focusedAct = (fallback: string): string => (document.activeElement as HTMLElement | null)?.dataset?.act ?? fallback;

/** The selector for control `act` on the row of node `id`. */
export const rowControl = (id: string, act: string) => `[data-cz-id="${id}"] [data-act="${act}"]`;
