import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, RotateCw, Terminal, Undo2, TriangleAlert } from "lucide-react";
import { catalog, isDesktop } from "../../omega";
import { Icon } from "../../shell/Icon";
import type { PageProps } from "../types";
import { useTabApi } from "../../omega/bridge";
import { hostOf, inspectFrame, isLocalUrl, normalizeUrl, openInWindow, probe, resolveTarget } from "./embed";
import "./EmbedPage.css";

type Phase = "probing" | "down" | "loading" | "loaded" | "refused";

/** How long a frame may take before we say it didn't load. */
export const LOAD_TIMEOUT_MS = 15000;

export default function EmbedPage({ tab, setParams, setTitle }: PageProps) {
  const target = useMemo(() => resolveTarget(tab.page.kind, tab.page.params, catalog), [tab.page.kind, tab.page.params]);
  const { url, title, defaultUrl } = target;
  const local = isLocalUrl(url);
  const isEmuTwin = tab.page.kind === "emu.twin";

  const [nonce, setNonce] = useState(0);
  const [phase, setPhase] = useState<Phase>(local ? "probing" : "loading");
  const [draft, setDraft] = useState(url);
  const [badUrl, setBadUrl] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => setDraft(url), [url]);

  // An app tab opened from the catalog takes the app's name.
  useEffect(() => {
    if (tab.page.kind === "app" && target.app && (tab.title === "Internal app" || !tab.title)) setTitle(target.app.title);
  }, [tab.page.kind, tab.title, target.app, setTitle]);

  // Each (re)load: check a local server is up first, then give the frame a deadline.
  useEffect(() => {
    if (!url) return;
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startFrame = () => {
      setPhase("loading");
      timer = setTimeout(() => !dead && setPhase((p) => (p === "loading" ? "refused" : p)), LOAD_TIMEOUT_MS);
    };
    if (local) {
      setPhase("probing");
      probe(url).then((up) => {
        if (dead) return;
        if (up) startFrame();
        else setPhase("down");
      });
    } else startFrame();
    return () => {
      dead = true;
      clearTimeout(timer);
    };
  }, [url, local, nonce]);

  const onLoad = useCallback(() => {
    const f = frame.current;
    if (!f) return;
    setPhase(inspectFrame(f) === "blank" ? "refused" : "loaded");
  }, []);

  const reload = () => setNonce((n) => n + 1);
  const popOut = () => void openInWindow(url, title, isDesktop);
  // For embed_info / embed_navigate (./tools.ts).
  useTabApi(tab.id, "embed_state", () => ({ url, phase }));
  useTabApi(tab.id, "embed_reload", () => (reload(), { reloaded: true }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = normalizeUrl(draft);
    if (!next) return setBadUrl(true);
    setBadUrl(false);
    if (next === url) reload();
    else setParams({ url: next });
  };

  const showFrame = phase === "loading" || phase === "loaded";

  return (
    <div className="embed-page">
      <form className="toolbar embed-bar" onSubmit={submit}>
        <span className="embed-icon" aria-hidden>
          <Icon name={target.icon} size={15} />
        </span>
        <span className="title">{title}</span>
        <input
          className={`field mono embed-url${badUrl ? " bad" : ""}`}
          value={draft}
          spellCheck={false}
          aria-label="Address"
          aria-invalid={badUrl || undefined}
          placeholder="https://…"
          onChange={(e) => {
            setDraft(e.target.value);
            setBadUrl(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setDraft(url);
              setBadUrl(false);
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        {defaultUrl && url !== defaultUrl && (
          <button type="button" className="btn ghost icon" title={`Back to ${defaultUrl}`} onClick={() => setParams({ url: defaultUrl })}>
            <Undo2 />
          </button>
        )}
        <button type="button" className="btn ghost icon" title="Reload" aria-label="Reload" onClick={reload}>
          <RotateCw className={phase === "loading" || phase === "probing" ? "embed-spin" : undefined} />
        </button>
        <button type="button" className="btn embed-pop" onClick={popOut} disabled={!url} title="Open in its own window">
          <ExternalLink /> <span className="embed-pop-label">Open in its own window</span>
        </button>
      </form>

      <div className="embed-body">
        {!url && (
          <div className="empty">
            <div>
              <h2>No address yet</h2>
              <p>Type a URL above and press Enter.</p>
            </div>
          </div>
        )}
        {url && showFrame && (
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
        {url && phase === "loading" && <div className="embed-loading muted">Loading {hostOf(url)}…</div>}
        {url && phase === "probing" && <div className="embed-loading muted">Looking for {hostOf(url)}…</div>}
        {url && phase === "down" && (
          <div className="embed-cover">
            <div className="card embed-card">
              <div className="eyebrow">Not running</div>
              <h2>{isEmuTwin ? "EMU isn't running on this machine" : `Nothing is answering at ${hostOf(url)}`}</h2>
              {isEmuTwin ? (
                <>
                  <p className="muted">
                    The site twin is Project EMU's browser client, served by EMU on this machine and drawn on its GPU. Start
                    the server, then retry:
                  </p>
                  <pre className="embed-cmd mono">
                    <Terminal size={14} aria-hidden /> emu-server
                  </pre>
                  <p className="muted">
                    It listens on <span className="mono">http://127.0.0.1:8810/</span>. Running it elsewhere? Change the
                    address above.
                  </p>
                </>
              ) : (
                <p className="muted">Start the server on this machine, or change the address above.</p>
              )}
              <div className="embed-actions">
                <button className="btn primary" onClick={reload}>
                  <RotateCw /> Retry
                </button>
                {isEmuTwin && url !== "http://127.0.0.1:8810/" && (
                  <button className="btn" onClick={() => setParams({ url: "http://127.0.0.1:8810/" })}>
                    Use 127.0.0.1:8810
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {url && phase === "refused" && (
          <div className="embed-cover">
            <div className="card embed-card">
              <div className="eyebrow">
                <TriangleAlert size={12} aria-hidden /> Can't show it here
              </div>
              <h2>This app doesn't allow embedding</h2>
              <p className="muted">
                {title} didn't load inside a tab. Most sites that refuse to be framed say so with X-Frame-Options or a
                frame-ancestors policy; a slow or unreachable server looks the same from here.
              </p>
              <div className="embed-actions">
                <button className="btn primary" onClick={popOut}>
                  <ExternalLink /> Open in its own window
                </button>
                <button className="btn" onClick={reload}>
                  <RotateCw /> Try again
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
