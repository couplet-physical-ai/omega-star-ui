import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { exposeTabApi } from "../../omega/bridge";
import type { PageProps } from "../types";
import { CanvasLog, createCanvasHost, injectHostShim, shimMessage, type CopperCanvasApi } from "./canvasHost";
import { canvasStorage, docKey, docOfTab } from "./storage";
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

/** copperCanvas's agent API (Copper Canvas README › Window API): what canvas_read / canvas_apply use. */
interface CanvasAgentApi {
  read?(opts: unknown): unknown;
  apply?(req: unknown): unknown;
}

const fromJson = (v: unknown) => {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

/** One document per tab (params.doc, an easel; else the tab's id): a different document remounts. */
export default function CanvasPage(props: PageProps) {
  return <CanvasFrame key={docOfTab(props.tab)} {...props} />;
}

function CanvasFrame({ tab, open }: PageProps) {
  const doc = docOfTab(tab);
  // The easel's name follows the tab's title (rename the tab, or omega_easel_rename).
  useEffect(() => {
    void canvasStorage().ensure(doc, tab.title).then(() => canvasStorage().rename(doc, tab.title)).catch(() => {});
  }, [doc, tab.title]);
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
    const storage = canvasStorage();
    const log = new CanvasLog(
      { get: <T,>() => storage.load(doc) as unknown as Promise<T | undefined>, set: (_key, value) => storage.save(doc, value as never) },
      docKey(doc),
      { onError: (e) => console.error("[canvas] store", e) },
    );
    const loaded = log.load();
    const host = createCanvasHost(
      {
        api: () => (frame.current?.contentWindow as (Window & { copperCanvas?: CopperCanvasApi }) | null)?.copperCanvas ?? null,
        log,
        docId: doc,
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
  }, [doc, tab.id]);

  // Runs before React detaches the iframe, while its window can still export its state.
  useLayoutEffect(
    () => () => {
      try {
        hostRef.current?.compact();
      } catch {
        /* the frame is already gone; the log has every update anyway */
      }
    },
    [doc],
  );

  // Page tools (./tools.ts) read and change the board through Copper's window API, once it
  // has initialised; the board's own update messages then save the change.
  useEffect(() => {
    if (!ready) return;
    const api = () => {
      const a = (frame.current?.contentWindow as (Window & { copperCanvas?: CanvasAgentApi }) | null)?.copperCanvas;
      if (!a || !hostRef.current?.initialised) throw new Error("the canvas isn't open any more");
      if (typeof a.read !== "function" || typeof a.apply !== "function") throw new Error("this canvas build has no read/apply API");
      return a;
    };
    const offs = [
      // The window API answers JSON text (it's made for WKWebView's evaluateJavaScript).
      exposeTabApi(tab.id, "canvas_read", (opts) => fromJson(api().read!(opts ?? {}))),
      exposeTabApi(tab.id, "canvas_apply", (req) => fromJson(api().apply!(req))),
    ];
    return () => offs.forEach((off) => off());
  }, [ready, tab.id]);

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
