// A web page opened inside Omega Star (kind "web", params.url): agents and older sessions still open
// these, so they keep rendering, but nothing here invites browsing — no address field, no "type an
// address" state. On the desktop the page is a native child webview Rust positions over this
// component's body (./useWebview.ts); the header is ours: the site's name and a ⋯ menu (back,
// forward, reload, Open in browser ↗). The tab's title, url and favicon follow the page (Rust writes
// them into the session). In a browser (the web app, the dev server) most sites refuse to be framed,
// so the body is one line that opens the site in the browser instead.

import { useRef, useState } from "react";
import { ExternalLink, Globe, MoreHorizontal } from "lucide-react";
import { caps, isMobileApp } from "../../omega/platform";
import type { PageProps } from "../types";
import { openOutside } from "../../shell/external";
import { SiteIcon } from "../../shell/Favicon";
import { Menu, type MenuEntry } from "../../shell/Menus";
import { Empty } from "../../ui/flow";
import { useWebview } from "./useWebview";
import { searchOf, siteHost, siteName } from "./site";
import "./web.css";

export default function WebPage({ tab, visible }: PageProps) {
  const url = tab.page.params?.url ?? "";
  const host = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const wv = useWebview(tab.id, url, caps.childWebviews, visible, host);
  const search = searchOf(url);
  const name = search ? `Google search: “${search}”` : siteName(tab.title, url);
  const here = wv.pageUrl ?? url;
  const openOut = () => here && openOutside(here);

  const items: MenuEntry[] = [
    ...(caps.childWebviews && url
      ? ([
          { label: "Back", run: () => wv.nav("back") },
          { label: "Forward", run: () => wv.nav("forward") },
          { label: wv.loading ? "Stop" : "Reload", run: () => wv.nav(wv.loading ? "stop" : "reload") },
          "sep",
        ] as MenuEntry[])
      : []),
    { label: "Open in browser ↗", disabled: !url, run: openOut },
  ];
  const toggleMenu = () => {
    if (menuAt) return setMenuAt(null);
    const r = more.current?.getBoundingClientRect();
    if (r) setMenuAt({ x: Math.max(8, r.right - 200), y: r.bottom + 4 });
  };

  return (
    <div className="web-page" data-kind="web">
      <header className="web-bar">
        {url ? <SiteIcon url={url} hint={tab.page.params?.favicon} label={tab.title} size={16} className="web-site" /> : <Globe size={16} className="web-site" aria-hidden />}
        <h1 className="web-name" title={here ? siteHost(here) : undefined}>
          {url ? name : "Web page"}
        </h1>
        <span className="spacer" />
        <button ref={more} type="button" className="btn ghost icon" aria-label={`More for ${url ? name : "this page"}`} title="More" aria-haspopup="menu" aria-expanded={!!menuAt} onClick={toggleMenu}>
          <MoreHorizontal size={15} aria-hidden />
        </button>
        {menuAt && <Menu x={menuAt.x} y={menuAt.y} items={items} onClose={() => setMenuAt(null)} label="Page options" />}
      </header>
      <div className="web-body" ref={host} aria-label={tab.title} data-url={url}>
        {!url && (
          <div className="web-center">
            <Empty icon={Globe}>Nothing to show here.</Empty>
          </div>
        )}
        {url && !caps.childWebviews && (
          <div className="web-center">
            <Empty
              icon={ExternalLink}
              action={
                <button type="button" className="btn" onClick={openOut}>
                  Open in browser <ExternalLink size={13} aria-hidden />
                </button>
              }
            >
              {isMobileApp ? "Opens in your browser" : search ? "This search opens in your browser." : `${name} opens in your browser.`}
            </Empty>
          </div>
        )}
        {url && caps.childWebviews && wv.loading && (
          <div className="web-under muted" aria-hidden>
            Opening {name}…
          </div>
        )}
      </div>
    </div>
  );
}
