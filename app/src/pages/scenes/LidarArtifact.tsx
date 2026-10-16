import { useEffect, useState } from "react";
import { Download, ScanLine } from "lucide-react";
import { toOsError } from "../../omega/data";
import type { MediaBlob } from "./media";
import { LidarPreview } from "./LidarPreview";
import { loadSurveyFile, type SurveyFile } from "./surveyArtifact";

type Artifact = MediaBlob & { documentId: string; label: string; path: string };
type State = { file?: SurveyFile; error?: string; loading?: boolean };

/** Large point sets load only on request and disappear when the site, account or capture changes. */
export function LidarArtifact({ artifact, visible }: { artifact: Artifact; visible: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({});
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
    }).catch((error) => { if (!controller.signal.aborted) setState({ error: toOsError(error).message }); });
    return () => { controller.abort(); if (owned) URL.revokeObjectURL(owned); };
  }, [artifact, visible, attempt]);
  if (!visible) return null;
  const filename = artifact.path.split("/").pop() || "survey-lidar.csv";
  return <section className="survey-lidar" aria-label={artifact.label}>
    <h3><ScanLine size={16} aria-hidden /> LiDAR · {artifact.label}</h3>
    <p className="muted">Full-capture point cloud · {(artifact.size / 1024 / 1024).toFixed(1)} MiB CSV. This preview is not time-synchronized to the video.</p>
    {!state.file && <button className="btn" disabled={state.loading} onClick={() => setAttempt((n) => n + 1)}>
      {state.loading ? "Loading verified LiDAR…" : state.error ? "Retry LiDAR" : "Load LiDAR preview"}
    </button>}
    {state.error && <p className="scene-warning" role="alert">{state.error}</p>}
    {state.file && <>
      <LidarPreview text={state.file.text} />
      <a className="btn" href={state.file.url} download={filename}><Download size={14} aria-hidden /> Download verified CSV</a>
    </>}
    <details><summary>LiDAR artifact details</summary><dl className="survey-facts">
      <dt>File</dt><dd>{artifact.path}</dd><dt>Document</dt><dd>{artifact.documentId}</dd>
      <dt>SHA-256</dt><dd>{artifact.sha256}</dd>
    </dl></details>
  </section>;
}
