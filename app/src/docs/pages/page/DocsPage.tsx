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
import type { DocEditorApi, DocUser, OutlineItem, SelectionInfo } from "../../shell/editorApi";
import { DocBody } from "./DocBody";
import { PageHeader } from "./PageHeader";
import { makeServices } from "./services";
import { userColor } from "./presence";
import { SCHEMA_VERSION } from "../../schema/spec";

export const UPDATING = "Docs is updating. Reload Omega Star to keep editing; this page is read-only until then.";
import "./page.css";

export default function DocsPage(props: PageProps) {
  const pg = props.tab.page.params?.pg ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(pg)) {
    return (
      <div className="page dx-view">
        <DocsProblem kind="no-access" what="This page" />
      </div>
    );
  }
  return <PageView key={pg} {...props} pageId={pg.toLowerCase()} />;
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
  useDocsView(props, { title: page ? page.title || "Untitled" : "", trail, space: page?.space_key ?? (ds !== "_" ? ds : null) });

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
  const [asked, setAsked] = useState(false);
  const k = kind ?? problemKind(error);
  const request = k === "no-access" && !asked ? () => void docs().requestAccess(pageId, { level: "view" }).then(() => setAsked(true), () => setAsked(true)) : undefined;
  return (
    <div className="page dx-view">
      <DocsProblem kind={k} error={error} onRetry={retry} onRequestAccess={request} onSignIn={() => location.reload()} />
      {asked && <p className="dx-asked">Asked. The page's owners will get your request.</p>}
    </div>
  );
}

function LoadedPage(props: PageProps & { page: Page; me: { id: string; name: string; email: string; avatar_url?: string | null } | null; outdated: boolean }) {
  const { page, me, visible, open, tab } = props;
  const [mismatch, setMismatch] = useState(false);
  const notice = props.outdated || mismatch ? UPDATING : null;
  const api = useRef<DocEditorApi | null>(null);
  const [outline, setOutline] = useState<OutlineItem[]>(() => page.outline.map((h) => ({ id: h.block_id, level: h.level, text: h.text })));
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
  const services = useMemo(
    () =>
      makeServices(page.id, page.space_key, {
        openPage,
        openLink: (url) => window.open(url, "_blank", "noopener,noreferrer"),
        requestAccess: (id) => void docs().requestAccess(id, { level: "view" }).catch(() => {}),
      }, page.images),
    [page.id, page.space_key, page.images, openPage],
  );
  const anchor = tab.page.params?.a;
  const scrolled = useRef<string | null>(null);
  const onReady = useCallback((x: DocEditorApi) => {
    api.current = x;
    setOutline(x.getOutline());
  }, []);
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
        <PageHeader page={page} live={live.doc} state={live.state} me={user} />
        <DocBody
          page={page}
          user={user}
          services={services}
          visible={visible}
          onReady={onReady}
          onOutline={setOutline}
          onSelection={setSelection}
          onLive={(doc, state) => setLive({ doc, state })}
          readOnlyNotice={notice}
          onSchemaMismatch={() => setMismatch(true)}
        />
      </div>
    </div>
  );
}

/** Refetch the page now (after a level change, an access change). */
export const refreshPage = (id: string) => docs().page(id).then(() => undefined);
export const pageKey = paths.page;
export { useDocsQuery };
