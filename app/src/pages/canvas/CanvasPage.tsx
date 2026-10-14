import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { store } from "../../omega/store";
import type { PageProps } from "../types";
import { CanvasLog, createCanvasHost, injectHostShim, shimMessage, type CopperCanvasApi } from "./canvasHost";
import "./CanvasPage.css";

/** canvas.html, fetched once per app run and shared by every canvas tab. */
let source: Promise<string> | null = null;
function canvasSource(): Promise<string> {
  source ??= fetch("/canvas.html").then((r) => {
    if (!r.ok) throw new Error(`canvas.html: ${r.status}`);
    return r.text();
  });
  source.catch(() => (source = null));
  return source;
}

/** One canvas per tab: a different tab id is a different board, so it remounts. */
export default function CanvasPage(props: PageProps) {
  return <CanvasFrame key={props.tab.id} {...props} />;
}

function CanvasFrame({ tab, open }: PageProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  const titleRef = useRef(tab.title);
  titleRef.current = tab.title;
  const hostRef = useRef<ReturnType<typeof createCanvasHost> | null>(null);

  useEffect(() => {
    let dead = false;
    const log = new CanvasLog(store, `canvas/${tab.id}`, {
      onError: (e) => console.error("[canvas] store", e),
    });
    const loaded = log.load();
    const host = createCanvasHost(
      {
        api: () => (frame.current?.contentWindow as (Window & { copperCanvas?: CopperCanvasApi }) | null)?.copperCanvas ?? null,
        log,
        docId: tab.id,
        name: titleRef.current || "Canvas",
        onReady: () => !dead && setReady(true),
        onOpenUrl: (url) => {
          if (/^https?:/i.test(url)) openRef.current({ kind: "app", params: { url } });
          else window.open(url, "_blank", "noopener,noreferrer");
        },
      },
      loaded,
    );
    hostRef.current = host;

    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const json = shimMessage(e.data);
      if (json !== null) void host.handle(json);
    };
    window.addEventListener("message", onMessage);
    // Fold the log into a snapshot when the app goes away, so the next start is one init.
    const onHide = () => host.compact();
    window.addEventListener("pagehide", onHide);

    canvasSource().then(
      (html) => !dead && setSrcDoc(injectHostShim(html)),
      (e) => !dead && setError(String(e?.message ?? e)),
    );
    return () => {
      dead = true;
      window.removeEventListener("message", onMessage);
      window.removeEventListener("pagehide", onHide);
      void log.flush();
    };
  }, [tab.id]);

  // Runs before React detaches the iframe, while its window can still export its state.
  useLayoutEffect(
    () => () => {
      try {
        hostRef.current?.compact();
      } catch {
        /* the frame is already gone; the log has every update anyway */
      }
    },
    [tab.id],
  );

  if (error)
    return (
      <div className="page">
        <div className="empty">
          <h2>The canvas didn't load</h2>
          <p className="muted mono">{error}</p>
        </div>
      </div>
    );

  return (
    <div className="canvas-page">
      {srcDoc !== null && (
        <iframe ref={frame} className="canvas-frame" title={tab.title || "Canvas"} srcDoc={srcDoc} data-ready={ready || undefined} />
      )}
      {!ready && <div className="canvas-loading muted">Opening the canvas…</div>}
    </div>
  );
}
