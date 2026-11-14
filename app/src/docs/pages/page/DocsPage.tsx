// docs.page: one doc page. Breadcrumbs (in the stage bar), the title, who owns it and who is here, the always-live
// body, and the right rail. Params: ds (space key; `_` until known), pg (page id), a (an #h-/#b- anchor).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PageProps } from "../../../pages/types";
import { useTabApi } from "../../../omega/bridge";
import { useDocsQuery, useMe, usePage } from "../../data/hooks";
import { docs } from "../../data/store";
import { paths } from "../../data/client";
import type { LiveDoc } from "../../data/liveDoc";
import type { LiveState } from "../../data/live";
import type { Page } from "../../data/types";
import { useDocsView } from "../../shell/view";
import { docsRef, ANCHOR } from "../../shell/nav";
import { docsWebLink } from "../../shell/links";
import { DocsProblem, Skeleton, problemKind } from "../../shell/ui";
import type { CommentSelection, DocEditorApi, DocUser, OutlineItem, SelectionInfo } from "../../shell/editorApi";
import { DocBody } from "./DocBody";
import { PageHeader } from "./PageHeader";
import { RoomLine } from "./RoomLine";
import { ContentLine, mismatchOf, type Mismatch } from "./ContentLine";
import { linkOpener, makeServices } from "./services";
import { userColor } from "./presence";
import { SCHEMA_VERSION } from "../../schema/spec";
import { RequestAccess } from "../../shell/share/RequestAccess";
import { ShareDialog } from "../../shell/share/ShareDialog";
import { MoveCopyDialog, PageActions, type MoveCopyMode } from "./actions";
import { PageRail, useRailState } from "./rail";
import { CommentsPanel, startInlineDraft, useCommentCount, useInlineThreads } from "./comments";
import { atLeast } from "../../data/types";

export const UPDATING = "Docs is updating. Reload Omega Star to keep editing; this page is read-only until then.";
import "./page.css";

export default function DocsPage(props: PageProps) {
  const pg = props.tab.page.params?.pg ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(pg)) return <NoPage {...props} />;
  return <PageView key={pg} {...props} pageId={pg.toLowerCase()} />;
}

const NOT_AVAILABLE = "Page not available";

function NoPage(props: PageProps) {
  useDocsView(props, { title: NOT_AVAILABLE });
  return (
    <div className="page dx-view">
      <DocsProblem kind="no-access" what="This page" />
    </div>
  );
}

function PageView(props: PageProps & { pageId: string }) {
  const { pageId, tab, setParams } = props;
  const q = usePage(pageId);
  const page = q.data;
  const me = useMe().data;
  const ds = tab.page.params?.ds ?? "_";
  // The short link and moves: the address follows the page's real space (replaceState, no history entry).
  useEffect(() => {
    if (page && page.space_key !== ds) setParams({ ds: page.space_key });
  }, [page?.space_key, ds]); // eslint-disable-line react-hooks/exhaustive-deps
  const trail = page
    ? [
        { label: page.space.name, icon: page.space.icon, to: docsRef.space(page.space_key) },
        ...page.ancestors.map((a) => ({ label: a.title || "Untitled", icon: a.icon, to: docsRef.page(a.space_key, a.id) })),
        { label: page.title || "Untitled", icon: page.icon },
      ]
    : null;
  useDocsView(props, { title: page ? page.title || "Untitled" : q.error ? NOT_AVAILABLE : "", trail, space: page?.space_key ?? (ds !== "_" ? ds : null) });

  if (!page && q.error) return <PageProblem error={q.error} pageId={pageId} retry={() => void q.refresh()} />;
  if (!page) {
    return (
      <div className="page dx-view dx-page">
        <div className="dx-page-main">
          <Skeleton rows={6} className="dx-page-loading" />
        </div>
      </div>
    );
  }
  if (page.deleted_at) return <PageProblem kind="gone" pageId={pageId} />;
  const outdated = typeof me?.schema_version === "number" && me.schema_version > SCHEMA_VERSION;
  return <LoadedPage {...props} page={page} me={me?.person ?? null} outdated={outdated} />;
}

function PageProblem({ error, kind, pageId, retry }: { error?: unknown; kind?: "gone"; pageId: string; retry?(): void }) {
  const k = kind ?? problemKind(error);
  return (
    <div className="page dx-view">
      <DocsProblem kind={k} error={error} onRetry={retry} onSignIn={() => location.reload()} />
      {k === "no-access" && <RequestAccess pageId={pageId} className="dx-request" autoFocus />}
    </div>
  );
}

function LoadedPage(props: PageProps & { page: Page; me: { id: string; name: string; email: string; avatar_url?: string | null } | null; outdated: boolean }) {
  const { page, me, visible, open, tab } = props;
  const [mismatch, setMismatch] = useState<Mismatch | null>(null);
  const [editorFailed, setEditorFailed] = useState(false);
  const notice = props.outdated ? UPDATING : null;
  const api = useRef<DocEditorApi | null>(null);
  const [outline, setOutlineState] = useState<OutlineItem[]>(() => page.outline.map((h) => ({ id: h.block_id, level: h.level, text: h.text })));
  // Live readers report the outline on every redraw: an unchanged one keeps its array, so the page doesn't re-render.
  const setOutline = useCallback((next: OutlineItem[]) => setOutlineState((prev) => (sameOutline(prev, next) ? prev : next)), []);
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  const [live, setLive] = useState<{ doc: LiveDoc | null; state: LiveState | null }>({ doc: null, state: null });
  const user: DocUser = useMemo(
    () => ({ id: me?.id ?? "anonymous", name: me?.name || me?.email || "Someone", email: me?.email ?? "", color: userColor(me?.id ?? ""), ...(me?.avatar_url ? { avatar: me.avatar_url } : {}) }),
    [me?.id, me?.name, me?.email, me?.avatar_url],
  );
  const openPage = useCallback(
    (id: string, anchor?: string) => {
      const a = anchor && ANCHOR.test(anchor) ? anchor : undefined;
      open(docsRef.page("_", id, a));
    },
    [open],
  );
  // A link to this page while on it: the address may not change, so show its thread or anchor directly.
  const again = useRef<(p: Record<string, string>) => void>(() => {});
  const services = useMemo(
    () =>
      makeServices(page.id, page.space_key, {
        openPage,
        openLink: linkOpener(open, { space: page.space_key, pageId: page.id, again: (p) => again.current(p) }),
        requestAccess: (id) => void docs().requestAccess(id, { level: "view" }).catch(() => {}),
      }, page.images),
    [page.id, page.space_key, page.images, openPage, open],
  );
  const chrome = usePageChrome(page, me?.id ?? null, tab.page.params?.t ?? null);
  again.current = (p) => {
    if (p.t) chrome.showThread(p.t);
    if (p.a && ANCHOR.test(p.a)) api.current?.scrollToBlock(p.a.slice(2), { heading: p.a[0] === "h", flash: true });
  };
  const anchor = tab.page.params?.a;
  const scrolled = useRef<string | null>(null);
  const [ready, setReady] = useState<DocEditorApi | null>(null);
  const onReady = useCallback((x: DocEditorApi) => {
    api.current = x;
    setReady(x);
    setOutline(x.getOutline());
  }, []);
  // The editor's selection menu (and ⌥⌘M, which the editor owns) start an inline thread; only for commenters.
  const onCommentSelection = useMemo(
    () => (atLeast(page.my_level, "comment") ? (sel: CommentSelection) => { const id = startInlineDraft(page.id, sel.anchor); if (id) chrome.showThread(id); } : undefined),
    [page.my_level, page.id, chrome.showThread],
  );
  // Cold start on a link: land on its heading or block once the editor can find it.
  useEffect(() => {
    if (!anchor || !ANCHOR.test(anchor) || scrolled.current === anchor || !api.current) return;
    if (api.current.scrollToBlock(anchor.slice(2), { heading: anchor[0] === "h", flash: true })) scrolled.current = anchor;
  }, [anchor, outline, live.state?.synced]);

  useTabApi(tab.id, "docs.read", () => ({
    page_id: page.id, space_key: page.space_key, title: page.title, link: docsWebLink(page.space_key, page.id), level: page.my_level,
    live: live.state?.status ?? "connecting", outline: api.current?.getOutline() ?? outline, selection: api.current?.getSelection() ?? selection,
  }));
  useTabApi(tab.id, "docs.insert", (a) => {
    const x = (a ?? {}) as { content?: unknown; format?: "markdown" | "json" | "text"; at?: "cursor" | "end" };
    if (!api.current) throw new Error("The page is still loading. Try again in a moment.");
    if (live.state?.readOnly || page.my_level === "view" || page.my_level === "comment") throw new Error("You can't edit this page (view or comment access).");
    const ok = api.current.insertContent((x.content ?? "") as string | object, { format: x.format ?? "markdown", at: x.at ?? "cursor" });
    if (!ok) throw new Error("The editor didn't take that content.");
    return { inserted: true };
  });

  return (
    <div className={`page dx-view dx-page w-${page.width}`}>
      <div className="dx-page-main">
        <PageActions page={page} me={me} rail={chrome.rail} setRail={chrome.setRail} onShare={chrome.share} open={open} commentCount={chrome.count} onMoveCopy={chrome.setMoveCopy} />
        <PageHeader page={page} live={live.doc} state={live.state} me={user} notice={notice ?? undefined} toolbarSlotRef={chrome.setToolbarSlot} editorFailed={editorFailed} locked={!!mismatch} roomLine={
            <>
              {mismatch && <ContentLine mismatch={mismatch} page={page} />}
              <RoomLine live={live.doc} state={live.state} level={page.my_level} />
            </>
          }
        />
        <DocBody
          page={page}
          user={user}
          services={services}
          visible={visible}
          comments={chrome.threads}
          activeThread={chrome.active}
          toolbarSlot={chrome.toolbarSlot}
          onReady={onReady}
          onOutline={setOutline}
          onSelection={setSelection}
          onCommentClick={chrome.showThread}
          onCommentSelection={onCommentSelection}
          onLive={(doc, state) => setLive({ doc, state })}
          readOnlyNotice={notice}
          onSchemaMismatch={(e: unknown) => setMismatch(mismatchOf(e, page))}
          onEditorFailed={() => setEditorFailed(true)}
        />
      </div>
      <PageRail
        page={page}
        api={ready}
        outline={outline}
        rail={chrome.rail}
        setRail={chrome.setRail}
        commentCount={chrome.count}
        onShare={chrome.share}
        open={open}
        services={services}
        comments={<CommentsPanel page={page} api={ready} selection={selection} activeThread={chrome.active} onActiveThread={chrome.setActive} openPage={(id) => openPage(id)} />}
      />
      {chrome.moveCopy && <MoveCopyDialog page={page} mode={chrome.moveCopy} onClose={() => chrome.setMoveCopy(null)} onDone={(ref) => (chrome.setMoveCopy(null), open(ref))} onShare={() => (chrome.setMoveCopy(null), chrome.share())} />}
      {chrome.sharing && <ShareDialog target={{ kind: "page", page }} onClose={() => chrome.setSharing(false)} />}
    </div>
  );
}

/** The page's chrome state: rail tab, dialogs, toolbar slot, and the comment thread in focus (a link's `t` too). */
function usePageChrome(page: Page, person: string | null, linkThread: string | null) {
  const [rail, setRail] = useRailState(person);
  const [sharing, setSharing] = useState(false);
  const [moveCopy, setMoveCopy] = useState<MoveCopyMode | null>(null);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
  const [active, setActive] = useState<string | null>(linkThread);
  const threads = useInlineThreads(page.id);
  const count = useCommentCount(page.id);
  const showThread = useCallback(
    (id: string) => {
      setActive(id);
      setRail("comments");
    },
    [setRail],
  );
  // A notification or link naming a thread opens it, also when the page is already open.
  useEffect(() => {
    if (linkThread) showThread(linkThread);
  }, [linkThread, showThread]);
  const share = useCallback(() => setSharing(true), []);
  return { rail, setRail, sharing, setSharing, share, moveCopy, setMoveCopy, toolbarSlot, setToolbarSlot, active, setActive, threads, count, showThread };
}

/** Refetch the page now (after a level change, an access change). */
export const refreshPage = (id: string) => docs().page(id).then(() => undefined);
export const pageKey = paths.page;
export { useDocsQuery };

const sameOutline = (a: OutlineItem[], b: OutlineItem[]) =>
  a.length === b.length && a.every((x, i) => x.id === b[i].id && x.level === b[i].level && x.text === b[i].text);
