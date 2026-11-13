// The page's body: the cached content painted at once (DocStatic), then the live editor on the page's Y.Doc (local
// copy + room) taking over once the doc holds the page. Read-only below edit; presence comes from the room.

import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { docsTransport, cache } from "../../data/store";
import { acquireLiveDoc, nudgeLiveDocs, type LiveDoc } from "../../data/liveDoc";
import { paths } from "../../data/client";
import type { LiveState } from "../../data/live";
import { atLeast, type Page } from "../../data/types";
import { loadEditor, type DocEditorApi, type DocServices, type DocUser, type EditorModule, type OutlineItem, type SelectionInfo } from "../../shell/editorApi";

export interface BodyProps {
  page: Page;
  user: DocUser;
  services: DocServices;
  visible: boolean;
  onReady?(api: DocEditorApi): void;
  onOutline?(items: OutlineItem[]): void;
  onSelection?(s: SelectionInfo | null): void;
  onLive?(live: LiveDoc | null, state: LiveState | null): void;
}

let editorMod: EditorModule | null = null;

function useEditorModule(): EditorModule | null {
  const [m, setM] = useState<EditorModule | null>(editorMod);
  useEffect(() => {
    if (m) return;
    let on = true;
    void loadEditor().then((x) => on && setM((editorMod = x)), () => {});
    return () => void (on = false);
  }, [m]);
  return m;
}

let online = false;
function listenOnline() {
  if (online || typeof window === "undefined") return;
  online = true;
  window.addEventListener("online", () => nudgeLiveDocs());
}

/** Holds the page's live doc while mounted; `synced` turns true when the doc holds the page. */
function useLiveDoc(page: Page, user: DocUser, visible: boolean) {
  const [live, setLive] = useState<LiveDoc | null>(null);
  const [state, setState] = useState<LiveState | null>(null);
  const readOnly = !atLeast(page.my_level, "edit");
  useEffect(() => {
    listenOnline();
    const l = acquireLiveDoc(page.id, {
      connect: docsTransport().socket,
      readOnly,
      owner: user.id,
      onLevelChanged: () => cache.invalidate(paths.page(page.id)),
    });
    setLive(l);
    setState(l.provider.current);
    const off = l.onChange((s) => setState({ ...s }));
    return () => {
      off();
      l.release();
      setLive(null);
    };
  }, [page.id, user.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => live?.provider.setReadOnly(readOnly), [live, readOnly]);
  useEffect(() => live?.provider.setVisible(visible), [live, visible]);
  useEffect(() => {
    if (!live) return;
    live.provider.awareness.setLocalStateField("user", { id: user.id, name: user.name, email: user.email, color: user.color, ...(user.avatar ? { avatar: user.avatar } : {}) });
  }, [live, user]);
  return { live, state, synced: !!live && (state?.synced || live.synced()), readOnly: readOnly || !!state?.readOnly || !!state?.resyncing };
}

export function DocBody({ page, user, services, visible, onReady, onOutline, onSelection, onLive }: BodyProps) {
  const mod = useEditorModule();
  const { live, state, synced, readOnly } = useLiveDoc(page, user, visible);
  const report = useRef(onLive);
  report.current = onLive;
  useEffect(() => report.current?.(live, state), [live, state]);
  const initial = useMemo(() => page.content, [page.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mod) return <StaticFirstPaint doc={initial} width={page.width} />;
  if (!live) {
    const Static = mod.DocStatic as ComponentType<{ doc: unknown; width: Page["width"]; services?: Partial<DocServices> }>;
    return <Static doc={initial} width={page.width} services={services} />;
  }
  const Editor = mod.DocEditor;
  return (
    <Editor
      key={page.id}
      ydoc={live.doc}
      awareness={live.provider.awareness}
      readOnly={readOnly}
      user={user}
      width={page.width}
      initial={initial}
      services={services}
      visible={visible}
      synced={synced}
      pageId={page.id}
      onReady={onReady}
      onOutline={onOutline}
      onSelection={onSelection}
    />
  );
}

/** Before the editor's code is in: the page's text as plain blocks (no layout shift when the editor paints). */
function StaticFirstPaint({ doc, width }: { doc: unknown; width: Page["width"] }) {
  const blocks = useMemo(() => plainBlocks(doc), [doc]);
  return (
    <div className={`dx-doc dx-doc-static w-${width}`} aria-busy="true">
      {blocks.map((b, i) => (b.h ? <div key={i} className={`dx-plain-h h${b.h}`}>{b.text}</div> : <p key={i}>{b.text || "\u00a0"}</p>))}
    </div>
  );
}

interface PlainBlock {
  h: number;
  text: string;
}

function textOf(n: { text?: string; content?: unknown[] }): string {
  if (typeof n.text === "string") return n.text;
  return (n.content ?? []).map((c) => textOf(c as { text?: string; content?: unknown[] })).join("");
}

export function plainBlocks(doc: unknown): PlainBlock[] {
  const root = doc as { content?: { type: string; attrs?: { level?: number }; content?: unknown[] }[] } | null;
  return (root?.content ?? []).slice(0, 400).map((n) => ({ h: n.type === "heading" ? Math.min(3, Number(n.attrs?.level ?? 1)) : 0, text: textOf(n as never) }));
}
