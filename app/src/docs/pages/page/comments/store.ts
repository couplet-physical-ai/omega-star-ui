// Per-page comment UI state shared by the panel, the inline-comment button and the editor's decorations: the new
// inline thread being written (its anchor and client id) and whether resolved threads are shown.

import { useSyncExternalStore } from "react";
import { uuidv7 } from "../../../../omega/data/backend";
import type { Anchor } from "../../../data/types";
import type { DocEditorApi } from "../../../shell/editorApi";
import type { MentionPick } from "./body";

export interface InlineDraft {
  /** The thread's id from the first frame: the optimistic comment and the editor's highlight share it. */
  id: string;
  anchor: Anchor;
  /** Put back after a failed send, so nothing typed is lost. */
  text?: string;
  mentions?: MentionPick[];
  error?: string;
}

export interface PageCommentsUi {
  draft: InlineDraft | null;
  showResolved: boolean;
}

const EMPTY: PageCommentsUi = { draft: null, showResolved: false };
const state = new Map<string, PageCommentsUi>();
const subs = new Set<() => void>();

export const pageUi = (pageId: string): PageCommentsUi => state.get(pageId) ?? EMPTY;

export function setPageUi(pageId: string, patch: Partial<PageCommentsUi>) {
  state.set(pageId, { ...pageUi(pageId), ...patch });
  for (const fn of [...subs]) fn();
}

function subscribe(fn: () => void) {
  subs.add(fn);
  return () => void subs.delete(fn);
}

export function usePageUi(pageId: string): PageCommentsUi {
  return useSyncExternalStore(subscribe, () => pageUi(pageId));
}

/** Anchor the editor's selection and open a new-thread composer for it; the new thread's id, or null. */
export function startInlineComment(api: DocEditorApi | null | undefined, pageId: string): string | null {
  const anchor = api?.addInlineCommentAnchor();
  if (!anchor || !anchor.quote.trim()) return null;
  const id = uuidv7();
  setPageUi(pageId, { draft: { id, anchor: { start: anchor.start, end: anchor.end, quote: anchor.quote.slice(0, 2000) } } });
  return id;
}

export const cancelInlineDraft = (pageId: string) => setPageUi(pageId, { draft: null });

/** Mod-Alt-M (⌥⌘M / Ctrl+Alt+M): `code`, because Option+M types "µ" on a Mac. */
export function isInlineCommentShortcut(e: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "code" | "key">): boolean {
  return (e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && (e.code === "KeyM" || e.key.toLowerCase() === "m");
}

/** Tests: forget every page's state. */
export function resetCommentsUi() {
  state.clear();
  for (const fn of [...subs]) fn();
}
