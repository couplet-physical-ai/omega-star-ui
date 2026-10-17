// A short "done, undo?" note at the bottom of the window, for shell actions that are easy to take
// back (Close all tabs, Close other tabs): no confirm dialog first, an Undo for a few seconds after.

import { useEffect, useSyncExternalStore } from "react";

export const UNDO_MS = 6000;

interface Undo {
  id: number;
  text: string;
  undo(): void;
}

let current: Undo | null = null;
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** Show `text` with an Undo button that runs `undo` (replaces any note already showing). */
export function showUndo(text: string, undo: () => void) {
  current = { id: ++seq, text, undo };
  emit();
}

export function dismissUndo() {
  current = null;
  emit();
}

export function UndoToast() {
  const u = useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => current,
    () => null,
  );
  useEffect(() => {
    if (!u) return;
    const t = setTimeout(() => current?.id === u.id && dismissUndo(), UNDO_MS);
    return () => clearTimeout(t);
  }, [u]);
  if (!u) return null;
  return (
    <div className="toast undo-toast" role="status">
      <span className="toast-text">{u.text}</span>
      <button
        onClick={() => {
          dismissUndo();
          u.undo();
        }}
      >
        Undo
      </button>
    </div>
  );
}
