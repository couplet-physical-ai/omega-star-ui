import { useEffect, useState } from "react";
import { Download, ScanLine } from "lucide-react";
import { InfoTip } from "../../ui/flow";
import { bytes, ErrorNote, errorText, Problem } from "../../ui/human";
import type { MediaBlob } from "./media";
import { LidarPreview } from "./LidarPreview";
import { BrowserScanError, loadSurveyFile, SurveyFileError, type SurveyFile } from "./surveyArtifact";
import { robotName } from "./words";

type Artifact = MediaBlob & { documentId: string; label: string; path: string; robotId?: string };
type State = { file?: SurveyFile; error?: unknown; loading?: boolean };

function ScanError({ error, retry }: { error: unknown; retry(): void }) {
  // The browser can't read the file store's answer: no Retry, which can't help; the desktop app can (R4a-02).
  if (error instanceof BrowserScanError) return <ErrorNote title={error.message}>Open this survey in the Omega Star desktop app to see the scan.</ErrorNote>;
  if (error instanceof SurveyFileError) return <ErrorNote title={error.message} detail={error.fix} />;
  const w = errorText(error, { what: "this scan" });
  if (w.kind !== "network") return <Problem error={error} what="this scan" title="Couldn't download the scan file" onRetry={retry} />;
  return <ErrorNote title="Couldn't download the scan file" detail={w.detail || undefined}
    action={<button type="button" className="btn" onClick={retry}>Retry</button>}>
    Check the connection and try again. The Omega Star desktop app can open it too.
  </ErrorNote>;
}

/** Large point sets load only on request (or `open`) and disappear when the site, account or capture changes. */
export function LidarArtifact({ artifact, visible, open, onOpen }: { artifact: Artifact; visible: boolean; open?: boolean; onOpen?(): void }) {
  const [attempt, setAttempt] = useState(open ? 1 : 0);
  const [state, setState] = useState<State>({});
  useEffect(() => { if (open) setAttempt((n) => n || 1); }, [open]);
  useEffect(() => {
    setState({});
    if (!visible || !attempt) return;
    const controller = new AbortController();
    let owned: string | undefined;
    setState({ loading: true });
    loadSurveyFile(artifact.documentId, artifact, controller.signal).then((file) => {
      if (controller.signal.aborted) return URL.revokeObjectURL(file.url);
      owned = file.url;
      setState({ file });
    }).catch((error) => { if (!controller.signal.aborted) setState({ error }); });
    return () => { controller.abort(); if (owned) URL.revokeObjectURL(owned); };
  }, [artifact, visible, attempt]);
  if (!visible) return null;
  const who = artifact.robotId ? robotName(artifact.robotId) : "";
  const filename = artifact.path.split("/").pop() || "survey-lidar.csv";
  const show = () => { onOpen?.(); setAttempt((n) => n + 1); };
  return <section className="survey-lidar" aria-label={`3D scan${who ? ` from the ${who}` : ""}`}>
    <h4><ScanLine size={15} aria-hidden /> 3D scan (LiDAR){who ? ` from the ${who}` : ""}</h4>
    <p className="muted survey-lidar-sub">{bytes(artifact.size)} <InfoTip label="About this scan">The scan isn't synced to the video.</InfoTip></p>
    {!state.file && state.error === undefined && <button type="button" className="btn" disabled={state.loading} onClick={show}>
      {state.loading ? "Downloading the scan…" : "Show 3D scan"}
    </button>}
    {state.error !== undefined && <ScanError error={state.error} retry={() => setAttempt((n) => n + 1)} />}
    {state.file && <>
      <LidarPreview text={state.file.text} />
      <a className="btn survey-download" href={state.file.url} download={filename}><Download size={14} aria-hidden /> Download scan (CSV)</a>
    </>}
  </section>;
}
