// A web tab: a live website in a real browser view (kind "web", params.url). On the desktop the
// page is a native child webview Rust positions over this component's body (see ./webtab.ts); the
// toolbar here is ours (back, forward, reload, the address, open in the browser). The tab's
// title, url and favicon follow the page (Rust writes them into the session). In a plain browser
// (the dev server) the site is shown in an iframe instead, as the embed page does, so the shell
// can be seen and screenshotted; many sites refuse that.

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw, X } from "lucide-react";
import { isDesktop } from "../../omega";
import type { PageProps } from "../types";
import { normalizeUrl, openInWindow } from "../embed/embed";
import { startCoverWatch, webtabs, type Bounds } from "./webtab";
import { SiteIcon } from "../../shell/Favicon";
import "./web.css";

/** How often the pane's place is checked while shown, beyond resize events (a sidebar drag, a split). */
const WATCH_MS = 500;

const boundsOf = (el: HTMLElement): Bounds => {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
};
const sameBounds = (a: Bounds | null, b: Bounds) => !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

export default function WebPage({ tab, visible, setParams }: PageProps) {
  const url = tab.page.params?.url ?? "";
  const [draft, setDraft] = useState(url);
  const [loading, setLoading] = useState(false);
  const [bad, setBad] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const last = useRef<Bounds | null>(null);
  // The url the webview was placed with: Rust never navigates on place, so a changed param
  // (the address bar, a tool's tab_update) is sent as a navigation.
  const placedUrl = useRef<string | null>(null);

  useEffect(() => setDraft(url), [url]);

  // Desktop: keep the native webview where the body is while shown; hide it when not; close on unmount.
  useEffect(() => {
    if (!isDesktop || !url) return;
    startCoverWatch();
    const id = tab.id;
    if (!visible) {
      last.current = null;
      void webtabs.hide(id).catch(() => {});
      return;
    }
    let dead = false;
    const sync = () => {
      const el = host.current;
      if (dead || !el) return;
      const b = boundsOf(el);
      if (sameBounds(last.current, b)) return;
      last.current = b;
      void webtabs
        .place(id, placedUrl.current ?? url, b)
        .then(() => {
          if (placedUrl.current === null) placedUrl.current = url;
        })
        .catch((e) => console.warn("[webtab] place", e));
    };
    sync();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    if (host.current) ro?.observe(host.current);
    window.addEventListener("resize", sync);
    const timer = setInterval(sync, WATCH_MS);
    return () => {
      dead = true;
      ro?.disconnect();
      window.removeEventListener("resize", sync);
      clearInterval(timer);
    };
  }, [tab.id, visible, url]);

  // A new url in the params (typed here, or set by a tool) navigates the live webview.
  useEffect(() => {
    if (!isDesktop || !url || placedUrl.current === null || placedUrl.current === url) return;
    placedUrl.current = url;
    void webtabs.nav(tab.id, "url", url).catch((e) => console.warn("[webtab] navigate", e));
  }, [tab.id, url]);

  useEffect(() => {
    if (!isDesktop) return;
    const id = tab.id;
    return () => void webtabs.close(id).catch(() => {});
  }, [tab.id]);

  // Loading state and the page's own url (after a link or redirect) for the toolbar.
  useEffect(
    () =>
      webtabs.listen((e) => {
        if (e.id !== tab.id) return;
        setLoading(e.loading);
        if (e.url) {
          placedUrl.current = e.url;
          setDraft((d) => (document.activeElement?.id === `web-url-${tab.id}` ? d : e.url!));
        }
      }),
    [tab.id],
  );

  const nav = useCallback((action: "back" | "forward" | "reload" | "stop") => void webtabs.nav(tab.id, action).catch(() => {}), [tab.id]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = normalizeUrl(draft);
    if (!next) return setBad(true);
    setBad(false);
    if (next === url) nav("reload");
    else setParams({ url: next });
  };

  return (
    <div className="web-page" data-kind="web">
      <form className="toolbar web-bar" onSubmit={submit} aria-label="Web tab toolbar">
        <button type="button" className="btn icon" title="Back" aria-label="Back" onClick={() => nav("back")} disabled={!isDesktop}>
          <ArrowLeft size={15} />
        </button>
        <button type="button" className="btn icon" title="Forward" aria-label="Forward" onClick={() => nav("forward")} disabled={!isDesktop}>
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          className="btn icon"
          title={loading ? "Stop" : "Reload"}
          aria-label={loading ? "Stop" : "Reload"}
          onClick={() => (loading ? nav("stop") : isDesktop ? nav("reload") : setParams({ url }))}
        >
          {loading ? <X size={15} /> : <RotateCw size={15} />}
        </button>
        {url && <SiteIcon url={url} hint={tab.page.params?.favicon} label={tab.title} size={16} className="web-site" />}
        <input
          id={`web-url-${tab.id}`}
          className={`field web-url${bad ? " bad" : ""}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          spellCheck={false}
          autoComplete="off"
          aria-label="Address"
          placeholder="Address"
        />
        <button type="button" className="btn icon" title="Open in your browser" aria-label="Open in your browser" onClick={() => void openInWindow(url, tab.title, false)}>
          <ExternalLink size={15} />
        </button>
      </form>
      <div className="web-body" ref={host} aria-label={tab.title} data-url={url}>
        {!isDesktop && url && <iframe className="web-frame" title={tab.title} src={url} />}
        {isDesktop && (
          <div className="web-under muted" aria-hidden>
            {loading ? "Loading…" : url ? "" : "No address"}
          </div>
        )}
      </div>
    </div>
  );
}
