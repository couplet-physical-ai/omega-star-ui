// Signed in (the desktop app or the web app), a Canvas tab shows the list, a server canvas (params.canvas), a join
// link (params.join) or an old local board (params.local). Signed out, or in a dev browser without the server, it
// keeps its local per-tab board.

import { useCallback, useState } from "react";
import { ArrowLeft, LogIn, MonitorDown } from "lucide-react";
import { isDemoMode } from "../../demo/mode";
import { seedDemoCanvas } from "../../demo/canvasSeed";
import { isDesktop } from "../../omega";
import { dropJoin, joinToken } from "../../shell/deepLink";
import { openSettings } from "../../shell/agent/store";
import { Empty, FlowPage, PageHeader } from "../../ui/flow";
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

/** A shared canvas this window can't open: signed out, after sign-in; in a dev browser without the server, in the desktop app. */
function SharedElsewhere({ page, signedOut }: { page: PageProps; signedOut: boolean }) {
  const { canvas, join } = page.tab.page.params ?? {};
  const token = join ? joinToken(join) : null;
  const link = canvas ? `omegastar://canvas/${encodeURIComponent(canvas)}` : token ? `omegastar://canvas/join/${encodeURIComponent(token)}` : null;
  const startHere = () => page.setParams({ canvas: "", join: "" });
  const own = (
    <button className="btn ghost" onClick={startHere}>
      Start a board of your own
    </button>
  );
  return (
    <FlowPage width="full" className="canvas-elsewhere">
      <PageHeader title={join ? "Canvas invite" : "Shared canvas"} tip={signedOut ? "Shared canvases need your Exowatt sign-in, so everyone sees the same board." : "Shared canvases need your Exowatt sign-in and the server, so everyone sees the same board."} />
      {signedOut ? (
        <Empty
          icon={LogIn}
          action={
            <>
              <button className="btn primary" onClick={() => openSettings("account")}>
                Sign in
              </button>
              {own}
            </>
          }
        >
          Sign in to open this shared canvas.
        </Empty>
      ) : (
        <Empty
          icon={MonitorDown}
          action={
            <>
              {link && (
                <a className="btn primary" href={link}>
                  Open in the desktop app
                </a>
              )}
              {own}
            </>
          }
        >
          {join ? "This canvas invite opens in the Omega Star desktop app." : "This shared canvas opens in the Omega Star desktop app."}
        </Empty>
      )}
    </FlowPage>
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

/** A board kept only here: in this browser (the web app), or on this computer (the desktop app). */
function LocalCanvas({ page, logKey, signedOut, server, onBack, onUploaded }: LocalProps) {
  const docId = logKey.slice("canvas/".length);
  const [error, setError] = useState<string | null>(null);
  const name = onBack ? (isDesktop ? "Board on this computer" : "Board in this browser") : page.tab.title && page.tab.title !== "Canvas" ? page.tab.title : "Canvas";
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
          <h1 className="cv-name-text">{name}</h1>
        </span>
        <SyncPill state={localState(isDesktop)} />
        <span className="spacer" />
        {signedOut && (
          <button className="btn" onClick={() => openSettings("account")} title="Sign in to open and share canvases with others">
            <LogIn aria-hidden /> Sign in
          </button>
        )}
        {onBack && onUploaded && <UploadButton api={api} from={logKey} name={page.tab.title || "Canvas"} onDone={onUploaded} onError={setError} primary />}
      </div>
      {error && (
        <div className="os-banner cv-banner bad" role="alert">
          {error}
        </div>
      )}
      <div className="cv-body">
        <Board tabId={page.tab.id} logKey={logKey} docId={docId} name={page.tab.title || "Canvas"} server={server} open={page.open} onApi={isDemoMode() ? seedDemoCanvas : undefined} />
      </div>
    </div>
  );
}
