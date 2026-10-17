// An embedded app or page (kinds app, emu.twin, emu.global). On the desktop a remote app is a
// native webview (signed in like a web tab), so apps that refuse frames still show; a local
// server (the EMU twin) stays in a frame. In a browser, apps known to refuse frames get a card.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ExternalLink, LoaderCircle, Pencil, RotateCw, X } from "lucide-react";
import { catalog, isDesktop, omega } from "../../omega";
import { Icon } from "../../shell/Icon";
import { blurbOf } from "../../shell/pageMeta";
import { writeClipboard } from "../../shell/share/copy";
import { MoreDetails } from "../../ui/human";
import type { CatalogApp } from "../../omega/types";
import type { PageProps } from "../types";
import { useTabApi } from "../../omega/bridge";
import { webtabs } from "../web/webtab";
import { useWebview } from "../web/useWebview";
import { errorDocument, FLEET_OVERVIEW_URL, hostOf, inspectFrame, isEmuFleetService, isLocalUrl, normalizeUrl, openInWindow, probe, refusesFraming, resolveTarget } from "./embed";
import "./EmbedPage.css";

type Phase = "probing" | "down" | "loading" | "loaded" | "refused" | "unreachable" | "http";

/** embed_info's documented phases: every "won't show here" state reads as refused. */
const TOOL_PHASE: Record<Phase, string> = { probing: "probing", down: "down", loading: "loading", loaded: "loaded", refused: "refused", unreachable: "refused", http: "refused" };

/** How long a page may take before we say it isn't answering. */
export const LOAD_TIMEOUT_MS = 15000;
/** When "Taking a while?" appears under the spinner. */
export const SLOW_MS = 4000;
/** A cross-origin frame we can't look into: when to offer the way out, in case it is blank. */
export const UNSURE_MS = 3000;
/** A local server that isn't running is looked for again this often while the tab is shown. */
export const DOWN_RETRY_MS = 10000;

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
    <div className="embed-page">
      <div className="embed-body">
        <Card icon={app.icon} title={`${app.title} is built into Omega Star`}>
          <p>It opens as its own page here, not as a website.</p>
          <div className="embed-actions">
            <button type="button" className="btn primary" onClick={() => void go()}>
              Open {def?.title ?? app.title}
            </button>
          </div>
        </Card>
      </div>
    </div>
  );
}

function EmbedView({ tab, space, visible, setParams, setTitle, open }: PageProps) {
  const target = useMemo(() => resolveTarget(tab.page.kind, tab.page.params, catalog), [tab.page.kind, tab.page.params]);
  const { url, title, defaultUrl, app } = target;
  const kind = tab.page.kind;
  const local = isLocalUrl(url);
  const isEmuTwin = kind === "emu.twin";
  // EMU Global's usual address is the fleet service the EMU app reads, not a page: say so.
  const emuApp = kind === "emu.global" && isEmuFleetService(url);
  const mode: "native" | "card" | "frame" = !url ? "frame" : emuApp || (!isDesktop && refusesFraming(url)) ? "card" : isDesktop && !local ? "native" : "frame";
  const name = isEmuTwin ? "the site twin" : title;
  // People read the catalog's short blurb ("Wall layouts (ExoWalls)", "The site in 3D"); the long
  // description is for agents. An address someone typed shows its host.
  const own = kind === "app" ? app : catalog.pages.find((p) => p.kind === kind);
  const custom = !!url && url !== defaultUrl;
  const subtitle = (custom ? hostOf(url) : blurbOf(own)) || (kind === "app" && !app ? hostOf(url) : "");

  const [nonce, setNonce] = useState(0);
  const [phase, setPhase] = useState<Phase>(mode === "card" ? "refused" : local ? "probing" : "loading");
  const [httpCode, setHttpCode] = useState(0);
  const [slow, setSlow] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const [editing, setEditing] = useState(!url);
  const [draft, setDraft] = useState(url);
  const [badUrl, setBadUrl] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => setDraft(url), [url]);
  useEffect(() => setEditing(!url), [url]);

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
      probe(url).then((up) => {
        if (dead) return;
        if (up) start();
        else setPhase("down");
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
    if (phase !== "down" || !visible) return;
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
  const popOut = () => void openInWindow(url, title, isDesktop);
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

  return (
    <div className="embed-page">
      <form className="toolbar embed-bar" onSubmit={submit} aria-label={`${title} toolbar`}>
        <span className="embed-icon" aria-hidden>
          <Icon name={target.icon} size={15} />
        </span>
        <span className="embed-name">
          <span className="title">{title}</span>
          {!editing && subtitle && <span className="embed-sub" title={url}>{subtitle}</span>}
        </span>
        {editing ? (
          <span className="embed-edit">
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
              placeholder="Type an address, like gate.apps.exowatt.com"
              onChange={(e) => {
                setDraft(e.target.value);
                setBadUrl(false);
              }}
              onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), cancelEdit())}
            />
            {url && (
              <button type="button" className="btn ghost icon" aria-label="Stop editing the address" title="Cancel (Esc)" onClick={cancelEdit}>
                <X />
              </button>
            )}
          </span>
        ) : (
          <span className="spacer" />
        )}
        {url && !editing && reset && (
          <button type="button" className="btn ghost embed-reset" title={`Back to ${defaultUrl}`} onClick={() => setParams({ url: defaultUrl })}>
            Reset address
          </button>
        )}
        {url && mode !== "card" && (
          <button type="button" className="btn ghost icon" title="Reload" aria-label="Reload" onClick={reload}>
            <RotateCw className={phase === "loading" || phase === "probing" || wv.loading ? "embed-spin" : undefined} />
          </button>
        )}
        {url && mode !== "card" && (
          <button
            type="button"
            className="btn embed-pop"
            onClick={popOut}
            disabled={!canPop}
            title={canPop ? "Open in its own window" : `Opens once ${name} is running`}
            aria-label="Open in its own window"
          >
            <ExternalLink /> <span className="embed-pop-label">Open in its own window</span>
          </button>
        )}
        {url && !editing && (
          <button type="button" className="btn ghost icon" title="Edit address" aria-label="Edit address" onClick={editAddress}>
            <Pencil />
          </button>
        )}
      </form>
      {badUrl && (
        <div className="embed-error" id={`embed-err-${tab.id}`} role="alert">
          That isn't a web address. Try something like gate.apps.exowatt.com.
        </div>
      )}

      <div className="embed-body">
        {!url && <AppGrid space={space.id} onPick={(a) => (a.page ? open({ kind: a.page }) : (setParams({ app: a.id, url: "" }), setTitle(a.title)))} />}
        {mode === "native" && <div ref={host} className="embed-host" aria-label={title} data-url={url} />}
        {showFrame && (
          <iframe
            key={`${url}#${nonce}`}
            ref={frame}
            className="embed-frame"
            src={url}
            title={title}
            onLoad={onLoad}
            allow="clipboard-read; clipboard-write; fullscreen; xr-spatial-tracking"
          />
        )}
        {url && (phase === "probing" || (phase === "loading" && mode === "frame")) && (
          <div className="embed-status" role="status" aria-live="polite">
            <LoaderCircle className="embed-spin" aria-hidden />
            <span>{phase === "probing" ? `Looking for ${name}…` : `Opening ${name}…`}</span>
            {slow && phase === "loading" && (
              <span className="embed-slow">
                Taking a while?{" "}
                <button type="button" className="embed-link" onClick={popOut}>
                  Open in its own window
                </button>
              </span>
            )}
          </div>
        )}
        {unsure && phase === "loaded" && (
          <div className="embed-hint" role="note">
            <span>Blank or an error? {title} may not show inside Omega Star.</span>
            <button type="button" className="btn" onClick={popOut}>
              <ExternalLink /> Open in its own window
            </button>
            <button type="button" className="btn ghost icon" aria-label="Dismiss" title="Dismiss" onClick={() => setUnsure(false)}>
              <X />
            </button>
          </div>
        )}
        {url && phase === "down" && (
          <Card icon={target.icon} title={isEmuTwin ? "The site twin isn't running" : `Nothing is answering at ${hostOf(url)}`}>
            {isEmuTwin ? (
              <>
                <p>Start it on {thisComputer()}, then press Retry.</p>
                <Command text="emu-server" />
              </>
            ) : (
              <p>Start the server on {thisComputer()}, then press Retry.</p>
            )}
            <div className="embed-actions">
              <button type="button" className="btn primary" onClick={reload}>
                <RotateCw /> Retry
              </button>
              {reset && (
                <button type="button" className="btn" onClick={() => setParams({ url: defaultUrl })}>
                  Use the usual address
                </button>
              )}
            </div>
            <p className="embed-foot">
              Running it somewhere else?{" "}
              <button type="button" className="embed-link" onClick={editAddress}>
                Change the address
              </button>
              . Looking again every {DOWN_RETRY_MS / 1000} s.
            </p>
          </Card>
        )}
        {url && phase === "refused" && emuApp && (
          <Card icon={target.icon} title="EMU Global runs in the EMU app">
            <p>The fleet globe is part of EMU on {thisComputer()}, not a web page. Open EMU, or start it with:</p>
            <Command text="emu-desktop" />
            <div className="embed-actions">
              <button type="button" className="btn primary" onClick={() => void openInWindow(FLEET_OVERVIEW_URL, "Fleet overview", isDesktop)}>
                <ExternalLink /> Open the fleet overview
              </button>
              <button type="button" className="btn" onClick={editAddress}>
                <Pencil /> Use another address
              </button>
            </div>
            <p className="embed-foot">The fleet overview is the same fleet in Cloud EMS, in your browser.</p>
          </Card>
        )}
        {url && phase === "refused" && !emuApp && (
          <Card icon={target.icon} title={`${title} opens in its own window`}>
            <p>It can't be shown inside Omega Star.</p>
            <div className="embed-actions">
              <button type="button" className="btn primary" onClick={popOut}>
                <ExternalLink /> Open {title}
              </button>
              {mode === "frame" && (
                <button type="button" className="btn" onClick={reload}>
                  <RotateCw /> Try again
                </button>
              )}
            </div>
          </Card>
        )}
        {url && phase === "unreachable" && (
          <Card icon={target.icon} title={`${title} isn't answering`}>
            <p>{/\.exowatt\.com$/i.test(hostOf(url).replace(/:\d+$/, "")) ? "Check you're on the Exowatt network, then try again." : "Check your connection, then try again."}</p>
            <div className="embed-actions">
              <button type="button" className="btn primary" onClick={reload}>
                <RotateCw /> Try again
              </button>
              <button type="button" className="btn" onClick={popOut}>
                <ExternalLink /> Open in its own window
              </button>
            </div>
          </Card>
        )}
        {url && phase === "http" && (
          <Card icon={target.icon} title={httpTitle(title, httpCode)}>
            <p>{httpLine(httpCode)}</p>
            <div className="embed-actions">
              <button type="button" className="btn primary" onClick={reload}>
                <RotateCw /> Try again
              </button>
              <button type="button" className="btn" onClick={popOut}>
                <ExternalLink /> Open in its own window
              </button>
              <button type="button" className="btn ghost" onClick={editAddress}>
                <Pencil /> Edit address
              </button>
            </div>
            <MoreDetails label="Details">
              <span className="mono">{[httpCode ? `HTTP ${httpCode}` : "An error page", wv.pageUrl || url].join(" · ")}</span>
            </MoreDetails>
          </Card>
        )}
      </div>
    </div>
  );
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

function Card({ icon, title, children }: { icon: string; title: string; children: React.ReactNode }) {
  return (
    <div className="embed-cover">
      <div className="card embed-card">
        <span className="embed-card-icon" aria-hidden>
          <Icon name={icon} size={20} />
        </span>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className="embed-cmd">
      <code className="mono">{text}</code>
      <button type="button" className="btn ghost embed-copy" onClick={() => void writeClipboard(text).then((ok) => ok && setCopied(true))}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** No address yet: the space's apps (all of them when the space has none), then the address field above. */
function AppGrid({ space, onPick }: { space: string; onPick(a: CatalogApp): void }) {
  const mine = catalog.apps.filter((a) => a.spaces.includes(space));
  const apps = mine.length ? mine : catalog.apps;
  return (
    <div className="embed-apps">
      <h2>Open an app</h2>
      <p className="muted">Or type its address above.</p>
      <ul className="embed-grid">
        {apps.map((a) => (
          <li key={a.id}>
            <button type="button" className="embed-tile" onClick={() => onPick(a)}>
              <span className="embed-icon" aria-hidden>
                <Icon name={a.icon} size={16} />
              </span>
              <span className="embed-tile-text">
                <span className="embed-tile-name">{a.title}</span>
                {blurbOf(a) && <span className="embed-tile-desc">{blurbOf(a)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
