import { useEffect, useState } from "react";
import { RotateCw } from "lucide-react";
import { toOsError, useOsStatus } from "../../omega/data";
import { Fields, Section } from "../entity/parts";
import { classLabel, type SceneEntity } from "./evidence";
import { MediaPlayer } from "./MediaPlayer";
import { discoverSurvey, type SurveyVideo } from "./surveyEvidence";

type State = { videos?: SurveyVideo[]; refused?: number; error?: string };

/** The recorded survey cameras Omegastar holds for a site linked to the scene. */
export function NativeSurvey({ site, visible }: { site: SceneEntity; visible: boolean }) {
  const status = useOsStatus();
  const [state, setState] = useState<State>({});
  const [nonce, setNonce] = useState(0);
  const identity = `${status.serverUrl}:${status.account?.personId ?? ""}`;
  useEffect(() => {
    if (!visible) return;
    const ctl = new AbortController();
    setState({});
    discoverSurvey(site.id, ctl.signal).then((found) => { if (!ctl.signal.aborted) setState(found); })
      .catch((error) => { if (!ctl.signal.aborted) setState({ error: toOsError(error).message }); });
    return () => ctl.abort();
  }, [site.id, visible, identity, nonce]);
  const name = site.code ?? site.id;
  const refresh = <button className="btn ghost" onClick={() => setNonce((n) => n + 1)}><RotateCw size={14} /> Refresh</button>;
  return <section className="card"><Section title={`Survey recordings · ${name}`} aside={refresh}>
    {!state.videos && !state.error && <p className="muted" role="status">Reading this site's survey documents…</p>}
    {state.error && <p className="scene-warning" role="status">Survey documents unavailable: {state.error}</p>}
    {state.videos?.length === 0 && <p className="muted">No survey recordings for {name} in Omegastar yet. A recorded survey run is stored as survey-video documents on its site.</p>}
    {!!state.refused && <p className="scene-warning" role="status">{state.refused} survey document{state.refused === 1 ? "" : "s"} skipped: not a playable camera, or the stored blob differs from the hash the document declares.</p>}
    {!!state.videos?.length && <SurveyPlayer videos={state.videos} visible={visible} />}
  </Section></section>;
}

function SurveyPlayer({ videos, visible }: { videos: SurveyVideo[]; visible: boolean }) {
  const [selected, setSelected] = useState(videos[0].documentId);
  const video = videos.find((v) => v.documentId === selected) ?? videos[0];
  return <div className="scene-media">
    <label>Camera <select className="field" aria-label="Survey camera" value={video.documentId} onChange={(e) => setSelected(e.target.value)}>
      {videos.map((v) => <option key={v.documentId} value={v.documentId}>{v.label} · {v.runId || "unnamed run"}</option>)}
    </select></label>
    <MediaPlayer key={video.documentId} documentId={video.documentId} blob={video} label={`Survey recording: ${video.label}`} visible={visible} />
    <Fields fields={[["Recording", classLabel(video.provenance || "recorded")], ["Run", video.runId], ["Captured", video.capturedAt?.replace("T", " ")],
      ["Artifact", video.path], ["Document", video.documentId]]} />
    {video.limitations.length > 0 && <details><summary>Limitations recorded with this run ({video.limitations.length})</summary>
      <ul>{video.limitations.map((l) => <li key={l}>{l}</li>)}</ul></details>}
  </div>;
}
