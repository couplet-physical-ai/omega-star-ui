// Signed in, a Canvas tab shows the list, a server canvas (params.canvas), a join link (params.join) or an
// old local board (params.local). Elsewhere (a plain browser, signed out) it keeps its local per-tab board.

import { useCallback, useState } from "react";
import { ArrowLeft, LogIn } from "lucide-react";
import { isDesktop } from "../../omega";
import { dropJoin, joinToken } from "../../shell/deepLink";
import { openSettings } from "../../shell/agent/store";
import { DesktopOnly } from "../../shell/DesktopOnly";
import type { PageProps } from "../types";
import { canvasApi } from "./api";
import { Board } from "./Board";
import { CanvasHome, UploadButton } from "./CanvasHome";
import { localState, SyncPill } from "./chrome";
import { useCanvasIdentity, type CanvasIdentity } from "./identity";
import { JoinView } from "./JoinView";
import { ServerCanvas } from "./ServerCanvas";
import "./CanvasPage.css";

const api = canvasApi();
const localKey = (tabId: string) => `canvas/${tabId}`;

export default function CanvasPage(props: PageProps) {
  const identity = useCanvasIdentity();
  const params = props.tab.page.params ?? {};
  // A shared canvas (a link, a join invite) never falls back to an empty board of this tab's own.
  if (!identity?.signedIn && (params.canvas || params.join)) return <SharedElsewhere page={props} signedOut={!!identity} />;
  if (!identity?.signedIn) return <LocalCanvas key={props.tab.id} page={props} logKey={localKey(props.tab.id)} signedOut={!!identity} />;
  return <OnlineCanvasPage page={props} identity={identity} />;
}

/** A shared canvas this tab can't open: in the browser it opens in the desktop app; signed out, after sign-in. */
function SharedElsewhere({ page, signedOut }: { page: PageProps; signedOut: boolean }) {
  const { canvas, join } = page.tab.page.params ?? {};
  const token = join ? joinToken(join) : null;
  const link = canvas ? `omegastar://canvas/${encodeURIComponent(canvas)}` : token ? `omegastar://canvas/join/${encodeURIComponent(token)}` : null;
  const startHere = () => page.setParams({ canvas: "", join: "" });
  if (signedOut)
    return (
      <div className="canvas-page">
        <div className="empty stage-problem">
          <div>
            <h2>Sign in to open this shared canvas</h2>
            <p className="muted">Shared canvases need your Exowatt sign-in, so everyone sees the same board.</p>
            <div className="stage-actions">
              <button className="btn primary" onClick={() => openSettings("account")}>
                <LogIn aria-hidden /> Sign in
              </button>
              <button className="btn" onClick={startHere}>Start a board of your own</button>
            </div>
          </div>
        </div>
      </div>
    );
  return (
    <div className="canvas-page">
      <DesktopOnly
        title={join ? "This canvas invite" : "This shared canvas"}
        link={link}
        tabId={page.tab.id}
        lede="Shared canvases open in the desktop app, so everyone sees the same board. Anything drawn in a browser tab stays in that tab."
      >
        <button className="btn ghost" onClick={startHere}>Start a board of your own</button>
      </DesktopOnly>
    </div>
  );
}

function OnlineCanvasPage({ page, identity }: { page: PageProps; identity: CanvasIdentity }) {
  const params = page.tab.page.params ?? {};
  const { setParams, setTitle } = page;
  const openCanvas = useCallback((id: string) => setParams({ canvas: id, local: "", join: "" }), [setParams]);
  const home = useCallback(() => {
    setParams({ canvas: "", local: "", join: "" });
    setTitle("Canvas");
  }, [setParams, setTitle]);
  const joined = useCallback(
    (id: string) => {
      dropJoin(params.join ?? "");
      openCanvas(id);
    },
    [params.join, openCanvas],
  );

  if (params.join) return <JoinView key={params.join} api={api} token={joinToken(params.join)} onJoined={joined} onCancel={home} />;
  if (params.canvas)
    return <ServerCanvas key={params.canvas} page={page} canvasId={params.canvas} identity={identity} api={api} onBack={home} onOpenCanvas={openCanvas} />;
  if (params.local)
    return <LocalCanvas key={params.local} page={page} logKey={params.local} server={identity.serverUrl} onBack={home} onUploaded={openCanvas} />;
  return <CanvasHome api={api} tabKey={localKey(page.tab.id)} tabTitle={page.tab.title} onOpen={openCanvas} onOpenLocal={(key) => setParams({ local: key })} />;
}

interface LocalProps {
  page: PageProps;
  logKey: string;
  /** In the desktop app but signed out: say why the board is local, and offer the sign-in. */
  signedOut?: boolean;
  server?: string;
  onBack?(): void;
  onUploaded?(id: string): void;
}

/** A board kept only here: in this browser tab (the web app), or on this computer (the desktop app). */
function LocalCanvas({ page, logKey, signedOut, server, onBack, onUploaded }: LocalProps) {
  const docId = logKey.slice("canvas/".length);
  const [error, setError] = useState<string | null>(null);
  const name = onBack ? "Board on this computer" : page.tab.title && page.tab.title !== "Canvas" ? page.tab.title : "Canvas";
  return (
    <div className="canvas-page">
      <div className="toolbar cv-bar">
        {onBack && (
          <>
            <button className="btn ghost" onClick={onBack} title="All canvases">
              <ArrowLeft aria-hidden /> <span className="cv-back-label">Canvases</span>
            </button>
            <span className="sep" />
          </>
        )}
        <span className="title cv-name">
          <span className="cv-name-text">{name}</span>
        </span>
        <SyncPill state={localState(isDesktop)} />
        <span className="spacer" />
        {!isDesktop && <span className="muted cv-bar-note">Shared canvases open in the Omega Star desktop app.</span>}
        {signedOut && (
          <>
            <span className="muted cv-bar-note">Sign in to open shared canvases.</span>
            <button className="btn primary" onClick={() => openSettings("account")}>
              <LogIn aria-hidden /> Sign in
            </button>
          </>
        )}
        {onBack && onUploaded && <UploadButton api={api} from={logKey} name={page.tab.title || "Canvas"} onDone={onUploaded} onError={setError} primary />}
      </div>
      {error && (
        <div className="os-banner cv-banner bad" role="alert">
          {error}
        </div>
      )}
      <div className="cv-body">
        <Board tabId={page.tab.id} logKey={logKey} docId={docId} name={page.tab.title || "Canvas"} server={server} open={page.open} />
      </div>
    </div>
  );
}
