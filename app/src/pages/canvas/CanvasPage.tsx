// Signed in, a Canvas tab shows the list, a server canvas (params.canvas), a join link (params.join) or an
// old local board (params.local). Elsewhere (a plain browser, signed out) it keeps its local per-tab board.

import { useCallback, useState } from "react";
import { CloudUpload } from "lucide-react";
import { dropJoin, joinToken } from "../../shell/deepLink";
import type { PageProps } from "../types";
import { canvasApi } from "./api";
import { Board } from "./Board";
import { CanvasHome, UploadButton } from "./CanvasHome";
import { useCanvasIdentity, type CanvasIdentity } from "./identity";
import { JoinView } from "./JoinView";
import { ServerCanvas } from "./ServerCanvas";
import "./CanvasPage.css";

const api = canvasApi();
const localKey = (tabId: string) => `canvas/${tabId}`;

export default function CanvasPage(props: PageProps) {
  const identity = useCanvasIdentity();
  if (!identity?.signedIn) return <LocalCanvas key={props.tab.id} page={props} logKey={localKey(props.tab.id)} signedOut={!!identity} />;
  return <OnlineCanvasPage page={props} identity={identity} />;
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
  if (params.canvas) return <ServerCanvas key={params.canvas} page={page} canvasId={params.canvas} identity={identity} api={api} onBack={home} />;
  if (params.local)
    return <LocalCanvas key={params.local} page={page} logKey={params.local} server={identity.serverUrl} onBack={home} onUploaded={openCanvas} />;
  return <CanvasHome api={api} tabKey={localKey(page.tab.id)} tabTitle={page.tab.title} onOpen={openCanvas} onOpenLocal={(key) => setParams({ local: key })} />;
}

interface LocalProps {
  page: PageProps;
  logKey: string;
  /** In the desktop app but signed out: say why the board is local. */
  signedOut?: boolean;
  server?: string;
  onBack?(): void;
  onUploaded?(id: string): void;
}

/** A board kept only on this device (one per tab, as before canvases moved to Omegastar). */
function LocalCanvas({ page, logKey, signedOut, server, onBack, onUploaded }: LocalProps) {
  const docId = logKey.slice("canvas/".length);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="canvas-page">
      {signedOut && <div className="os-banner cv-banner">Sign in to Omegastar to open shared canvases. This board stays on this device.</div>}
      {error && <div className="os-banner cv-banner bad" role="alert">{error}</div>}
      {onBack && onUploaded && (
        <div className="toolbar cv-bar">
          <button className="btn ghost" onClick={onBack}>
            All canvases
          </button>
          <span className="sep" />
          <span className="title">
            <CloudUpload aria-hidden className="cv-row-icon" /> Only on this device
          </span>
          <span className="spacer" />
          <UploadButton api={api} from={logKey} name={page.tab.title || "Canvas"} onDone={onUploaded} onError={setError} />
        </div>
      )}
      <div className="cv-body">
        <Board tabId={page.tab.id} logKey={logKey} docId={docId} name={page.tab.title || "Canvas"} server={server} open={page.open} />
      </div>
    </div>
  );
}
