// A web tab: a live website in a real browser view (kind "web", params.url). On the desktop the
// page is a native child webview Rust positions over this component's body (./useWebview.ts); the
// toolbar here is ours (back, forward, reload, the address, open in the browser). The tab's title,
// url and favicon follow the page (Rust writes them into the session). In a browser (the web app,
// the dev server) most sites refuse to be framed, so the tab is a card that opens the site in a
// browser tab instead.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw, X } from "lucide-react";
import { isDesktop } from "../../omega";
import type { PageProps } from "../types";
import { openInWindow } from "../embed/embed";
import { SiteIcon } from "../../shell/Favicon";
import { useWebview } from "./useWebview";
import { addressOrSearch, addressProblem, searchOf, siteHost, siteName } from "./site";
import "./web.css";

export default function WebPage({ tab, visible, setParams }: PageProps) {
  const url = tab.page.params?.url ?? "";
  const [draft, setDraft] = useState(url);
  const [problem, setProblem] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const wv = useWebview(tab.id, url, true, visible, host);
  const search = searchOf(url);
  const name = search ? `Google search: “${search}”` : siteName(tab.title, url);

  useEffect(() => setDraft(url), [url]);
  // The page's own url (after a link or redirect) shows in the field unless someone is typing there.
  useEffect(() => {
    if (wv.pageUrl && document.activeElement !== field.current) setDraft(wv.pageUrl);
  }, [wv.pageUrl]);
  // An empty tab is for typing: the field takes the focus.
  useEffect(() => {
    if (!url && visible) field.current?.focus();
  }, [url, visible]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const bad = addressProblem(draft);
    setProblem(bad);
    if (bad) return field.current?.focus();
    const next = addressOrSearch(draft);
    if (!next) return;
    if (next === url) wv.nav("reload");
    else setParams({ url: next });
  };
  const openOutside = () => url && void openInWindow(url, tab.title, false);

  return (
    <div className="web-page" data-kind="web">
      <form className="toolbar web-bar" onSubmit={submit} aria-label="Web tab toolbar">
        {isDesktop && (
          <>
            <button type="button" className="btn icon" title="Back" aria-label="Back" onClick={() => wv.nav("back")} disabled={!url}>
              <ArrowLeft size={15} />
            </button>
            <button type="button" className="btn icon" title="Forward" aria-label="Forward" onClick={() => wv.nav("forward")} disabled={!url}>
              <ArrowRight size={15} />
            </button>
            <button
              type="button"
              className="btn icon"
              title={wv.loading ? "Stop" : "Reload"}
              aria-label={wv.loading ? "Stop" : "Reload"}
              disabled={!url}
              onClick={() => wv.nav(wv.loading ? "stop" : "reload")}
            >
              {wv.loading ? <X size={15} /> : <RotateCw size={15} />}
            </button>
          </>
        )}
        {url && <SiteIcon url={url} hint={tab.page.params?.favicon} label={tab.title} size={16} className="web-site" />}
        <input
          ref={field}
          id={`web-url-${tab.id}`}
          className="field web-url"
          value={draft}
          onChange={(e) => (setDraft(e.target.value), setProblem(null))}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => e.key === "Escape" && (setDraft(wv.pageUrl ?? url), e.currentTarget.blur())}
          spellCheck={false}
          autoComplete="off"
          aria-label="Address"
          aria-invalid={!!problem || undefined}
          aria-describedby={problem ? `web-err-${tab.id}` : undefined}
          placeholder="Type an address or search"
        />
        <button type="button" className="btn icon" title="Open in your browser" aria-label="Open in your browser" onClick={openOutside} disabled={!url}>
          <ExternalLink size={15} />
        </button>
      </form>
      {problem && (
        <div className="web-error" id={`web-err-${tab.id}`} role="alert">
          {problem}
        </div>
      )}
      <div className="web-body" ref={host} aria-label={tab.title} data-url={url}>
        {!url && (
          <div className="web-empty">
            <h2>Type an address or search</h2>
            <p className="muted">Press Enter to open it here.</p>
          </div>
        )}
        {url && !isDesktop && (
          <div className="web-card-wrap">
            <div className="card web-card">
              <SiteIcon url={url} hint={tab.page.params?.favicon} label={name} size={32} className="web-card-icon" />
              <h2>{name}</h2>
              {!search && siteHost(url) !== name ? <p className="web-card-host mono">{siteHost(url)}</p> : <span className="web-card-gap" />}
              <button type="button" className="btn primary" onClick={openOutside}>
                {search ? "Search in a new tab" : `Open ${name} in a new tab`} <ExternalLink />
              </button>
              <p className="muted web-card-note">Websites open in your browser here. In the desktop app they open inside Omega Star.</p>
            </div>
          </div>
        )}
        {url && isDesktop && wv.loading && (
          <div className="web-under muted" aria-hidden>
            Opening {name}…
          </div>
        )}
      </div>
    </div>
  );
}
