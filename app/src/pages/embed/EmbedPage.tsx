// An embedded app or page (kinds app, emu.twin, emu.global): a full-bleed tool page — one header (title,
// Live, Open in its own window ↗, ⋯ for reload and, on the EMU pages, the address) and the app filling the rest.
// `app` is legacy (old sessions, agents): it still renders, but never offers to browse (no address, no app grid).
// On the desktop a remote app is a native webview (signed in like a web tab), so apps that refuse frames
// still show; a local server (the EMU twin) stays in a frame. In a browser, apps known to refuse frames
// get one line and a button instead, and the twin on 127.0.0.1 needs the browser's leave to reach
// this device (Local Network Access). Rules: DESIGN.md §5 (tool pages: emu.twin, emu.global).

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ExternalLink, LoaderCircle, MoreHorizontal, X } from "lucide-react";
import { catalog, isDesktop, omega } from "../../omega";
import { caps, isMobileApp } from "../../omega/platform";
import { openOutside } from "../../shell/external";
import { navLabel } from "../../shell/nav";
import { blurbOf } from "../../shell/pageMeta";
import { writeClipboard } from "../../shell/share/copy";
import { MenuButton, type MenuItemDef } from "../../ui/human";
import { Badge, Empty, ErrorLine, FlowPage, OtherApps, PageHeader } from "../../ui/flow";
import type { CatalogApp } from "../../omega/types";
import type { PageProps } from "../types";
import { useTabApi } from "../../omega/bridge";
import { webtabs } from "../web/webtab";
import { useWebview } from "../web/useWebview";
import { errorDocument, FLEET_OVERVIEW_URL, hostOf, inspectFrame, isEmuFleetService, isLocalUrl, LOCAL_FRAME_ALLOW, lookLocal, normalizeUrl, openInWindow, refusesFraming, resolveTarget } from "./embed";
import "./EmbedPage.css";

type Phase = "probing" | "down" | "blocked" | "loading" | "loaded" | "refused" | "unreachable" | "http";

/** embed_info's documented phases: every "won't show here" state reads as refused. */
const TOOL_PHASE: Record<Phase, string> = { probing: "probing", down: "down", blocked: "down", loading: "loading", loaded: "loaded", refused: "refused", unreachable: "refused", http: "refused" };

/** How long a page may take before we say it isn't answering. */
export const LOAD_TIMEOUT_MS = 15000;
/** When "Taking a while?" appears under the spinner. */
export const SLOW_MS = 4000;
/** A cross-origin frame we can't look into: when to offer the way out, in case it is blank. */
export const UNSURE_MS = 3000;
/** A local server that isn't running is looked for again this often while the tab is shown. */
export const DOWN_RETRY_MS = 10000;

/** What the EMU pages are, in people's words (the catalog blurb says "twin"). */
const TIPS: Record<string, string> = {
  "emu.twin": "A live 3D view of one site. It runs on this computer: start it with emu-server.",
  "emu.global": "Every site in 3D. It runs in the EMU desktop app; the fleet overview shows the same sites in your browser.",
};

const thisComputer = () => (isDesktop && typeof navigator !== "undefined" && /Mac/.test(navigator.userAgent) ? "this Mac" : "this computer");

export default function EmbedPage(props: PageProps) {
  const { kind, params } = props.tab.page;
  const app = kind === "app" && params?.app ? catalog.apps.find((a) => a.id === params.app) : undefined;
  // A built-in app (P3 Transit, P3 Commissioning) is a page of Omega Star itself, not a site to frame.
  if (app?.page && !params?.url && catalog.pages.some((p) => p.kind === app.page)) return <BuiltIn page={props} app={app} kind={app.page} />;
  return <EmbedView {...props} />;
}

/** An app tab (from an old session or a raw `omega.open`) for a page that is built in: one press opens it. */
function BuiltIn({ page, app, kind }: { page: PageProps; app: CatalogApp; kind: string }) {
  const def = catalog.pages.find((p) => p.kind === kind);
  const go = async () => {
    await page.open({ kind });
    await omega.call("tab_close", { id: page.tab.id }).catch(() => {});
  };
  return (
    <FlowPage tool className="embed-page">
      <PageHeader title={app.title} />
      <div className="embed-body">
        <Cover>
          <Empty action={<button type="button" className="btn primary" onClick={() => void go()}>Open {def?.title ?? app.title}</button>}>
            {app.title} is built into Omega Star
          </Empty>
        </Cover>
      </div>
    </FlowPage>
  );
}

function EmbedView({ tab, space, visible, setParams, setTitle }: PageProps) {
  const target = useMemo(() => resolveTarget(tab.page.kind, tab.page.params, catalog), [tab.page.kind, tab.page.params]);
  const { url, title, defaultUrl, app } = target;
  const kind = tab.page.kind;
  const local = isLocalUrl(url);
  const isEmuTwin = kind === "emu.twin";
  // EMU Global's usual address is the fleet service the EMU app reads, not a page: say so.
  // On a phone the site twin's local emu-server can't run either: both EMU pages point to the EMU app.
  const emuApp = (kind === "emu.global" && isEmuFleetService(url)) || (isMobileApp && isEmuTwin && local);
  const mode: "native" | "card" | "frame" = !url ? "frame" : emuApp || (!caps.childWebviews && refusesFraming(url)) ? "card" : caps.childWebviews && !local ? "native" : "frame";
  const name = isEmuTwin ? "the site twin" : title;
  // People read the catalog's short blurb ("Company file storage", "The site in 3D"); the long
  // description is for agents. An address someone typed shows its host.
  const own = kind === "app" ? app : catalog.pages.find((p) => p.kind === kind);
  const custom = !!url && url !== defaultUrl;
  const subtitle = (custom ? hostOf(url) : (TIPS[kind] ?? blurbOf(own))) || (kind === "app" && !app ? hostOf(url) : "");
  // Only the EMU pages have an address to change (a twin on another port); an app tab never browses.
  const canEdit = kind !== "app";
  // The EMU pages take the sidebar's words ("Site in 3D"); an app keeps its own name.
  const heading = kind === "app" ? title : navLabel(kind, space.id) || title;

  const [nonce, setNonce] = useState(0);
  const [phase, setPhase] = useState<Phase>(mode === "card" ? "refused" : local ? "probing" : "loading");
  const [httpCode, setHttpCode] = useState(0);
  const [slow, setSlow] = useState(false);
  const [asking, setAsking] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const [editing, setEditing] = useState(canEdit && !url);
  const [draft, setDraft] = useState(url);
  const [badUrl, setBadUrl] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => setDraft(url), [url]);
  useEffect(() => setEditing(canEdit && !url), [url, canEdit]);

  // An app tab opened from the catalog takes the app's name.
  useEffect(() => {
    if (kind === "app" && app && (tab.title === "Internal app" || !tab.title)) setTitle(app.title);
  }, [kind, tab.title, app, setTitle]);

  const covered = phase === "unreachable" || phase === "http";
  const wv = useWebview(tab.id, url, mode === "native", visible && !covered, host);

  // Each (re)load: a local server is looked for first; then the page gets a deadline.
  useEffect(() => {
    setSlow(false);
    setUnsure(false);
    if (!url) return;
    if (mode === "card") return setPhase("refused");
    let dead = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const start = () => {
      setPhase("loading");
      timers.push(setTimeout(() => !dead && setSlow(true), SLOW_MS));
      if (mode === "frame") timers.push(setTimeout(() => !dead && setPhase((p) => (p === "loading" ? "unreachable" : p)), LOAD_TIMEOUT_MS));
    };
    if (local) {
      setPhase("probing");
      setAsking(false);
      lookLocal(url, !caps.childWebviews, () => !dead && setAsking(true)).then((seen) => {
        if (dead) return;
        setAsking(false);
        if (seen === "up") start();
        else setPhase(seen);
      });
    } else start();
    return () => {
      dead = true;
      timers.forEach(clearTimeout);
    };
  }, [url, local, mode, nonce]);

  // Native: once a load finishes, a bare error document ({"error":"not_found"}, "502 Bad Gateway")
  // gets a card instead; a load that never finishes and left no page is "isn't answering".
  const look = useCallback(async () => {
    const text = (await webtabs.op(tab.id, "text", {}).catch(() => null)) as string | null;
    const code = typeof text === "string" ? errorDocument(text) : null;
    if (code !== null) {
      setHttpCode(code);
      setPhase("http");
    } else if (typeof text === "string" && text.trim()) setPhase((p) => (p === "loading" ? "loaded" : p));
    return text;
  }, [tab.id]);
  useEffect(() => {
    if (mode !== "native" || !wv.loads) return;
    setPhase((p) => (p === "loading" ? "loaded" : p));
    void look();
  }, [mode, wv.loads, look]);
  useEffect(() => {
    if (mode !== "native" || phase !== "loading") return;
    const t = setTimeout(() => {
      void look().then((text) => {
        if (typeof text !== "string" || !text.trim()) setPhase((p) => (p === "loading" ? "unreachable" : p));
      });
    }, LOAD_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [mode, phase, nonce, look]);

  // A local server that isn't running: look again now and then while the tab is on screen.
  useEffect(() => {
    if ((phase !== "down" && phase !== "blocked") || !visible) return;
    const t = setInterval(() => setNonce((n) => n + 1), DOWN_RETRY_MS);
    return () => clearInterval(t);
  }, [phase, visible]);

  // A cross-origin frame can't be looked into: if it stays up, offer the way out in case it is blank.
  useEffect(() => {
    if (phase !== "loaded" || mode !== "frame" || local) return;
    const f = frame.current;
    let t: ReturnType<typeof setTimeout> | undefined;
    if (f && inspectFrame(f) === "cross-origin") t = setTimeout(() => setUnsure(true), UNSURE_MS);
    return () => clearTimeout(t);
  }, [phase, mode, local]);

  const onLoad = useCallback(() => {
    const f = frame.current;
    if (!f) return;
    setPhase(inspectFrame(f) === "blank" ? "refused" : "loaded");
  }, []);

  const reload = () => {
    setPhase(mode === "card" ? "refused" : local ? "probing" : "loading");
    if (mode === "native") wv.nav("reload");
    setNonce((n) => n + 1);
  };
  const popOut = () => void openInWindow(url, title, caps.childWebviews);
  const editAddress = () => {
    setEditing(true);
    setTimeout(() => field.current?.focus(), 0);
  };
  // For embed_info / embed_navigate (./tools.ts).
  useTabApi(tab.id, "embed_state", () => ({ url, phase: TOOL_PHASE[phase] }));
  useTabApi(tab.id, "embed_reload", () => (reload(), { reloaded: true }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = normalizeUrl(draft);
    if (!next) return setBadUrl(true);
    setBadUrl(false);
    if (url) setEditing(false);
    if (next === url) reload();
    else setParams({ url: next });
  };
  const cancelEdit = () => {
    setDraft(url);
    setBadUrl(false);
    if (url) setEditing(false);
  };

  const showFrame = !!url && mode === "frame" && (phase === "loading" || phase === "loaded");
  // A local server that isn't up yet has nothing to open in a window.
  const canPop = !local || phase === "loading" || phase === "loaded";
  const reset = defaultUrl && url !== defaultUrl;

  // Down / not answering is said once, by the line over the tool area.
  const live = phase === "loaded" ? <Badge tone="good">Live</Badge> : null;
  const menu: MenuItemDef[] = [
    ...(url && mode !== "card" ? [{ key: "reload", label: "Reload", onSelect: reload }] : []),
    ...(url && canEdit ? [{ key: "edit", label: "Edit address…", onSelect: editAddress }] : []),
    ...(url && reset ? [{ key: "reset", label: "Use the usual address", onSelect: () => setParams({ url: defaultUrl }) }] : []),
    ...(url && caps.childWebviews && canPop ? [{ key: "browser", label: "Open in browser ↗", separator: true, onSelect: () => openOutside(url) }] : []),
  ];

  return (
    <FlowPage tool className="embed-page" label={heading}>
      <PageHeader
        title={heading}
        tip={subtitle || undefined}
        badges={live}
        actions={
          <>
            {url && mode !== "card" && canPop && (
              <button type="button" className="btn embed-pop" onClick={popOut} title={isMobileApp ? "Open in browser" : "Open in its own window"} aria-label={isMobileApp ? "Open in browser" : "Open in its own window"}>
                <ExternalLink aria-hidden /> <span className="embed-pop-label">{isMobileApp ? "Open in browser" : "Open in its own window"}</span>
              </button>
            )}
            {menu.length > 0 && <MenuButton label="More actions" menuLabel={heading} align="end" buttonClass="btn ghost icon" button={<MoreHorizontal size={16} aria-hidden />} items={menu} />}
          </>
        }
      />
      {editing && (
        <form className="embed-addr" onSubmit={submit} aria-label={`${heading} address`}>
          <input
            ref={field}
            className={`field embed-url${badUrl ? " bad" : ""}`}
            value={draft}
            spellCheck={false}
            autoComplete="off"
            autoFocus={!!url}
            aria-label="Address"
            aria-invalid={badUrl || undefined}
            aria-describedby={badUrl ? `embed-err-${tab.id}` : undefined}
            placeholder={defaultUrl || "Type the address"}
            onChange={(e) => {
              setDraft(e.target.value);
              setBadUrl(false);
            }}
            onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), cancelEdit())}
          />
          <button type="submit" className="btn">Open</button>
          {url && (
            <button type="button" className="btn ghost icon" aria-label="Stop editing the address" title="Cancel (Esc)" onClick={cancelEdit}>
              <X />
            </button>
          )}
          {badUrl && (
            <span className="embed-error" id={`embed-err-${tab.id}`} role="alert">
              That isn't a web address. Try something like {hostOf(defaultUrl) || "127.0.0.1:8810"}.
            </span>
          )}
        </form>
      )}

      <div className="embed-body">
        {!url && !canEdit && (
          <Cover>
            <Empty>Nothing open here</Empty>
            <OtherApps apps={otherApps(space.id)} />
          </Cover>
        )}
        {mode === "native" && <div ref={host} className="embed-host" aria-label={title} data-url={url} />}
        {showFrame && (
          <iframe
            key={`${url}#${nonce}`}
            ref={frame}
            className="embed-frame"
            src={url}
            title={title}
            onLoad={onLoad}
            allow={`clipboard-read; clipboard-write; fullscreen; xr-spatial-tracking${local && !caps.childWebviews ? `; ${LOCAL_FRAME_ALLOW}` : ""}`}
          />
        )}
        {url && (phase === "probing" || (phase === "loading" && mode === "frame")) && (
          <div className="embed-status" role="status" aria-live="polite">
            <LoaderCircle className="embed-spin" aria-hidden />
            <span>{phase === "probing" ? `Looking for ${name}…` : `Opening ${name}…`}</span>
            {asking && phase === "probing" && <span className="embed-slow">Your browser may ask to let Omega Star reach apps on this device. Choose Allow.</span>}
            {slow && phase === "loading" && (
              <span className="embed-slow">
                Taking a while?{" "}
                <button type="button" className="embed-link" onClick={popOut}>
                  {isMobileApp ? "Open in browser" : "Open in its own window"}
                </button>
              </span>
            )}
          </div>
        )}
        {unsure && phase === "loaded" && (
          <div className="embed-hint" role="note">
            <span>Blank? {title} may not show inside Omega Star.</span>
            <button type="button" className="btn" onClick={popOut}>
              <ExternalLink aria-hidden /> Open in its own window
            </button>
            <button type="button" className="btn ghost icon" aria-label="Dismiss" title="Dismiss" onClick={() => setUnsure(false)}>
              <X />
            </button>
          </div>
        )}
        {url && phase === "down" && (
          <Cover>
            <ErrorLine onRetry={reload}>
              {downLine(isEmuTwin, url)}
              {isEmuTwin && <Command text="emu-server" what={`Start it on ${thisComputer()} with this command, then Retry.`} />}
            </ErrorLine>
            {!caps.childWebviews && <p className="embed-note">When your browser asks to let Omega Star reach apps on this device, choose Allow.</p>}
          </Cover>
        )}
        {url && phase === "blocked" && (
          <Cover>
            <ErrorLine onRetry={reload}>This browser doesn't let Omega Star reach apps on this device</ErrorLine>
            <p className="embed-note">Allow local network access for this site (the icon left of the address), then Retry.</p>
          </Cover>
        )}
        {url && phase === "refused" && emuApp && (
          <Cover>
            <Empty
              action={
                <>
                  {!isMobileApp && <Command text="emu-desktop" what={`Starts EMU on ${thisComputer()}.`} />}
                  <button type="button" className="btn" onClick={() => void openInWindow(FLEET_OVERVIEW_URL, "Fleet overview", caps.childWebviews)} title="The same fleet in Cloud EMS, in your browser">
                    {isMobileApp ? "Open in browser" : "Open the fleet overview"} <ExternalLink size={13} aria-hidden />
                  </button>
                </>
              }
            >
              {isMobileApp ? `${heading} is available in the EMU app; the fleet overview opens in your browser.` : `${heading} runs in the EMU app`}
            </Empty>
          </Cover>
        )}
        {url && phase === "refused" && !emuApp && (
          <Cover>
            <Empty
              action={
                <button type="button" className="btn primary" onClick={popOut}>
                  {isMobileApp ? "Open in browser" : `Open ${title}`} <ExternalLink size={13} aria-hidden />
                </button>
              }
            >
              {isMobileApp ? "Opens in your browser" : `${title} can't show inside Omega Star`}
            </Empty>
          </Cover>
        )}
        {url && phase === "unreachable" && (
          <Cover>
            <ErrorLine onRetry={reload}>
              {title} isn't answering. {/\.exowatt\.com$/i.test(hostOf(url).replace(/:\d+$/, "")) ? "Check you're on the Exowatt network." : "Check your connection."}
            </ErrorLine>
          </Cover>
        )}
        {url && phase === "http" && (
          <Cover title={[httpCode ? `HTTP ${httpCode}` : "An error page", wv.pageUrl || url].join(" · ")}>
            <ErrorLine onRetry={reload}>
              {httpTitle(title, httpCode)}. {httpLine(httpCode)}
            </ErrorLine>
          </Cover>
        )}
      </div>
    </FlowPage>
  );
}

/** A local server that didn't answer; in a browser the browser may also have kept us from asking. */
function downLine(isEmuTwin: boolean, url: string): string {
  const what = isEmuTwin ? "The site twin isn't running" : `Nothing is answering at ${hostOf(url)}`;
  return caps.childWebviews ? what : `${what}, or this browser didn't let Omega Star reach it`;
}

function httpTitle(title: string, code: number): string {
  if (code === 404 || code === 410 || code === 0) return `${title} isn't at this address any more`;
  if (code === 401 || code === 403) return `${title} didn't let you in`;
  if (code >= 500) return `${title} has a problem right now`;
  return `${title} answered with an error`;
}

function httpLine(code: number): string {
  if (code === 404 || code === 410 || code === 0) return "It may have moved. Check the address, or ask the app's owner where it went.";
  if (code === 401 || code === 403) return "Sign in to it in its own window, then try again.";
  return "Try again in a moment.";
}

/** A state over the tool area: one line (and its buttons), near the top, centred. */
function Cover({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <div className="embed-cover" title={title}>
      <div className="embed-cover-inner">{children}</div>
    </div>
  );
}

/** A command to run, with Copy; what it does on hover. */
function Command({ text, what }: { text: string; what: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <span className="embed-cmd" title={what}>
      <code className="mono">{text}</code>
      <button type="button" className="btn ghost embed-copy" onClick={() => void writeClipboard(text).then((ok) => ok && setCopied(true))}>
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

/** Other Exowatt apps for this space (all of them when it has none); they open outside Omega Star. */
export function otherApps(space: string): CatalogApp[] {
  const outside = catalog.apps.filter((a) => !a.page);
  const mine = outside.filter((a) => a.spaces.includes(space));
  return mine.length ? mine : outside;
}
