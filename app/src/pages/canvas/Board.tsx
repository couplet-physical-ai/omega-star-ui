// One board: canvas.html in a srcdoc iframe, answered by canvasHost. Local boards keep a per-tab
// log; server boards share one log per canvas across tabs and sync through their room.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { exposeTabApi } from "../../omega/bridge";
import { store } from "../../omega/store";
import { MoreDetails } from "../../ui/human";
import type { PageRef } from "../../omega/types";
import { createCanvasHost, injectHostShim, openSharedLog, shimMessage, type CanvasHost, type CopperCanvasApi, type OnlineOptions, type PageMessage } from "./canvasHost";
import { fromJson } from "./json";
import type { RoomStatus } from "./room";
import { routeLink } from "./links";

/** canvas.html, fetched once per app run and shared by every canvas tab. */
let source: Promise<string> | null = null;
function canvasSource(): Promise<string> {
  source ??= fetch(`${import.meta.env.BASE_URL}canvas.html`).then((r) => {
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

export interface BoardProps {
  tabId: string;
  /** The store key of the board's log. */
  logKey: string;
  docId: string;
  name: string;
  me?: { id: string; name: string; color: string };
  online?: OnlineOptions;
  /** The Omegastar origin, so its /c/ links open here. */
  server?: string | null;
  open(page: PageRef): void;
  /** The page's API once it has initialised (null again when the board goes). */
  onApi?(api: CopperCanvasApi | null): void;
  onPageMessage?(m: PageMessage): void;
  onStatus?(s: RoomStatus): void;
}

const frameApi = (f: HTMLIFrameElement | null) => (f?.contentWindow as (Window & { copperCanvas?: CopperCanvasApi }) | null)?.copperCanvas ?? null;

function openUrl(p: BoardProps, url: string) {
  const r = routeLink(url, p.server);
  if ("page" in r) p.open(r.page);
  else if ("external" in r) window.open(r.external, "_blank", "noopener,noreferrer");
}

/** Mount-time host wiring; a new key (tab, canvas) remounts the board. */
function useHost(p: BoardProps, frame: React.RefObject<HTMLIFrameElement | null>, setReady: (r: boolean) => void) {
  const props = useRef(p);
  props.current = p;
  const hostRef = useRef<CanvasHost | null>(null);
  useEffect(() => {
    let dead = false;
    const shared = openSharedLog(store, p.logKey, { onError: (e) => console.error("[canvas] store", e) });
    const api = () => frameApi(frame.current);
    const leave = shared.join(api);
    const host = createCanvasHost(
      {
        api,
        log: shared.log,
        docId: p.docId,
        name: p.name,
        me: p.me,
        online: p.online && { ...p.online, onStatus: (s) => props.current.onStatus?.(s) },
        siblings: () => shared.others(api),
        onReady: (a) => {
          if (dead) return;
          setReady(true);
          props.current.onApi?.(a);
        },
        onOpenUrl: (url) => openUrl(props.current, url),
        onPageMessage: (m) => props.current.onPageMessage?.(m),
      },
      shared.loaded,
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
    return () => {
      dead = true;
      window.removeEventListener("message", onMessage);
      window.removeEventListener("pagehide", onHide);
      host.dispose();
      leave();
      props.current.onApi?.(null);
      void shared.log.flush().finally(shared.release);
    };
    // The parent keys the board by what these name; nothing else may remount it.
  }, [p.logKey, p.docId]);
  return hostRef;
}

export function Board(p: BoardProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const hostRef = useHost(p, frame, setReady);

  useEffect(() => {
    let dead = false;
    canvasSource().then(
      (html) => !dead && setSrcDoc(injectHostShim(html)),
      (e) => !dead && setError(String(e?.message ?? e)),
    );
    return () => void (dead = true);
  }, []);

  // Runs before React detaches the iframe, while its window can still export its state.
  useLayoutEffect(
    () => () => {
      try {
        hostRef.current?.compact();
      } catch {
        /* the frame is already gone; the log has every update anyway */
      }
    },
    [hostRef],
  );

  // Page tools (./tools.ts) read and change the board through Copper's window API, once it
  // has initialised; the board's own update messages then save the change.
  useEffect(() => {
    if (!ready) return;
    const api = () => {
      const a = frameApi(frame.current) as CanvasAgentApi | null;
      if (!a || !hostRef.current?.initialised) throw new Error("the canvas isn't open any more");
      if (typeof a.read !== "function" || typeof a.apply !== "function") throw new Error("this canvas build has no read/apply API");
      return a;
    };
    const offs = [
      // The window API answers JSON text (it's made for WKWebView's evaluateJavaScript).
      exposeTabApi(p.tabId, "canvas_read", (opts) => fromJson(api().read!(opts ?? {}))),
      exposeTabApi(p.tabId, "canvas_apply", (req) => fromJson(api().apply!(req))),
    ];
    return () => offs.forEach((off) => off());
  }, [ready, p.tabId, hostRef]);

  if (error)
    return (
      <div className="empty">
        <div>
          <h2>The canvas couldn't open</h2>
          <p className="muted">Reload Omega Star to try again. Your boards are safe on this computer.</p>
          <MoreDetails label="Details">
            <span className="mono">{error}</span>
          </MoreDetails>
        </div>
      </div>
    );

  return (
    <div className="canvas-board">
      {srcDoc !== null && <iframe ref={frame} className="canvas-frame" title={p.name || "Canvas"} srcDoc={srcDoc} data-ready={ready || undefined} />}
      {!ready && <div className="canvas-loading muted">Opening the canvas…</div>}
    </div>
  );
}
