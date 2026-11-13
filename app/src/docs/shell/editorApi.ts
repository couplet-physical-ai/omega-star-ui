// The editor as Docs' shell uses it (threads/docs-app-editor-interface.md + the editor amendments, CONTRACT A2).
// docs-editor owns the implementation in docs/editor; loadEditor() is the one place that imports it, lazily.

import type { ComponentType } from "react";
import type * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";

export type Width = "narrow" | "wide" | "full";

export interface DocUser {
  id: string;
  name: string;
  email: string;
  color: string;
  avatar?: string;
}

export interface OutlineItem {
  id: string;
  level: number;
  text: string;
}

export interface SelectionInfo {
  text: string;
  empty: boolean;
  blockIds: string[];
  from: number;
  to: number;
}

export interface InlineThread {
  id: string;
  anchor: { start: unknown; end: unknown; quote?: string };
  resolved: boolean;
}

export interface FileRef {
  attachmentId?: string | null;
  blobId?: string | null;
  src?: string | null;
}

export interface DocServices {
  upload(file: File, onProgress?: (fraction: number) => void): Promise<{ attachmentId: string; blobId: string; url: string; name: string; size: number; mime: string; width?: number | null; height?: number | null }>;
  unfurl(url: string): Promise<{ title?: string; description?: string; image?: string; site?: string; favicon?: string; imageWidth?: number; imageHeight?: number; url?: string } | null>;
  searchPages(q: string): Promise<{ id: string; title: string; space: string; icon?: string | null }[]>;
  searchPeople(q: string): Promise<{ id: string; email: string; name: string; avatar?: string }[]>;
  resolvePage(id: string): Promise<{ title: string; space: string; icon?: string | null } | { noAccess: true }>;
  openPage(id: string, anchor?: string, opts?: { newTab?: boolean }): void;
  openLink(url: string): void;
  linkToBlock(blockId: string): string;
  fileUrl?(ref: FileRef, opts?: { download?: boolean }): string | null;
  requestAccess?(pageId: string): void;
  getPage?(pageId: string, blockId?: string): Promise<{ title: string; doc: unknown } | { noAccess: true } | null>;
  childPages?(pageId: string, depth: number): Promise<{ id: string; title: string; icon?: string | null; children?: unknown[] }[]>;
  searchEntities?(q: string): Promise<{ kind: string; id: string; title: string; subtitle?: string }[]>;
  resolveEntity?(kind: string, id: string): Promise<{ title: string; subtitle?: string } | null>;
  openEntity?(kind: string, id: string): void;
}

export interface DocEditorApi {
  getOutline(): OutlineItem[];
  scrollToBlock(id: string, opts?: { heading?: boolean; flash?: boolean }): boolean;
  addInlineCommentAnchor(): { start: unknown; end: unknown; quote: string } | null;
  insertContent(content: string | object, opts?: { format?: "markdown" | "json" | "text"; at?: "cursor" | "end" }): boolean;
  getSelection(): SelectionInfo | null;
  focus(): void;
  blockIdAt(pos?: number): string | null;
  openFind?(): void;
  openShortcuts?(): void;
  wordCount?(): { words: number; characters: number };
}

export interface DocEditorProps {
  ydoc: Y.Doc;
  awareness: Awareness;
  field?: string;
  readOnly: boolean;
  user: DocUser;
  width: Width;
  initial?: unknown;
  services: DocServices;
  comments?: InlineThread[];
  activeThread?: string | null;
  visible: boolean;
  synced: boolean;
  pageId: string;
  onReady?(api: DocEditorApi): void;
  onSelection?(s: SelectionInfo | null): void;
  onCommentClick?(threadId: string): void;
  onOutline?(items: OutlineItem[]): void;
}

export interface DocStaticProps {
  doc: unknown;
  width: Width;
  services?: Partial<DocServices>;
}

export interface DocDiffProps {
  before: unknown;
  after: unknown;
  width: Width;
  services?: Partial<DocServices>;
}

export interface EditorModule {
  DocEditor: ComponentType<DocEditorProps>;
  DocStatic: ComponentType<DocStaticProps>;
  DocDiff?: ComponentType<DocDiffProps>;
}

let loading: Promise<EditorModule> | null = null;

/** The editor's code (its own chunk), loaded on first use and kept. */
export function loadEditor(): Promise<EditorModule> {
  loading ??= import("./editorStub").then((m) => m as unknown as EditorModule);
  loading.catch(() => (loading = null));
  return loading;
}
