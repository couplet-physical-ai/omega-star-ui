// STUB (worker D replaces this file): page and inline comments.
import type { ReactNode } from "react";
import type { Page } from "../../../data/types";
import type { DocEditorApi, InlineThread, SelectionInfo } from "../../../shell/editorApi";

export interface CommentsPanelProps {
  page: Page;
  api: DocEditorApi | null;
  selection: SelectionInfo | null;
  activeThread: string | null;
  onActiveThread(id: string | null): void;
}

export function CommentsPanel(_props: CommentsPanelProps): ReactNode {
  return null;
}

/** Inline threads to decorate in the editor. */
export function useInlineThreads(_pageId: string): InlineThread[] {
  return [];
}
