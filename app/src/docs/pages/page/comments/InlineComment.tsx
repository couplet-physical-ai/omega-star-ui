// Starting an inline comment: a button for when text is selected, and the ⌥⌘M / Ctrl+Alt+M shortcut. Both anchor
// the selection through the editor (works read-only for commenters) and open the new-thread box in the panel.

import { useEffect, useRef } from "react";
import { MessageSquarePlus } from "lucide-react";
import { keys } from "../../../../ui/human";
import { atLeast, type Level } from "../../../data/types";
import type { DocEditorApi, SelectionInfo } from "../../../shell/editorApi";
import { cx } from "./ctx";
import { isInlineCommentShortcut, startInlineComment } from "./store";

export const INLINE_COMMENT_KEYS = "mod+alt+m";

export interface InlineCommentButtonProps {
  api: DocEditorApi | null;
  page: { id: string; my_level: Level };
  selection: SelectionInfo | null;
  /** The new thread's id: open the comments rail here. */
  onStart?(threadId: string): void;
  label?: string;
  className?: string;
}

/** Shown while text is selected and you can comment; nothing otherwise. */
export function InlineCommentButton({ api, page, selection, onStart, label = "Comment", className }: InlineCommentButtonProps) {
  if (!api || !selection || selection.empty || !atLeast(page.my_level, "comment")) return null;
  const start = () => {
    const id = startInlineComment(api, page.id);
    if (id) onStart?.(id);
  };
  return (
    <button
      type="button"
      className={cx("btn cm-inline-btn", className)}
      title={`Comment on the selected text (${keys(INLINE_COMMENT_KEYS)})`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={start}
    >
      <MessageSquarePlus size={15} aria-hidden />
      {label}
    </button>
  );
}

export interface InlineShortcutOptions {
  api: DocEditorApi | null;
  page: { id: string; my_level: Level };
  /** Only the tab on screen listens. */
  enabled?: boolean;
  onStart?(threadId: string): void;
}

const inField = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select");

/** ⌥⌘M / Ctrl+Alt+M with text selected: comment on it. With a bare caret the key goes on to the editor. */
export function useInlineCommentShortcut(o: InlineShortcutOptions) {
  const live = useRef(o);
  live.current = o;
  const on = o.enabled !== false && atLeast(o.page.my_level, "comment");
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (!isInlineCommentShortcut(e) || inField(e.target)) return;
      const { api, page, onStart } = live.current;
      const sel = api?.getSelection();
      if (!api || !sel || sel.empty) return;
      const id = startInlineComment(api, page.id);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      onStart?.(id);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [on]);
}
