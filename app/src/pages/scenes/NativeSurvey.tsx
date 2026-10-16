import { useEffect, useState } from "react";
import { RotateCw } from "lucide-react";
import { toOsError, useOsStatus } from "../../omega/data";
import { Fields, Section } from "../entity/parts";
import { classLabel, type SceneEntity } from "./evidence";
import { MediaPlayer } from "./MediaPlayer";
import { discoverSurvey, type SurveyArtifact, type SurveyDiscovery, type SurveyLidar, type SurveyVideo } from "./surveyEvidence";
import { VehicleUsage } from "./VehicleUsage";
import { NativeVehicles } from "./NativeVehicles";
import { siteVehicles, type SiteVehicles } from "./vehicleRecords";
import { LidarArtifact } from "./LidarArtifact";
import "./survey.css";

type State = { key: string; found?: SurveyDiscovery; error?: string };
type Vehicles = { key: string; found?: SiteVehicles; error?: string };

/** Survey evidence belongs to its site, whether opened as a record or through a scene. */
export function NativeSurvey({ site, visible }: { site: SceneEntity; visible: boolean }) {
  const status = useOsStatus();
  const [state, setState] = useState<State>({ key: "" });
  const [vehicles, setVehicles] = useState<Vehicles>({ key: "" });
  const [nonce, setNonce] = useState(0);
  const identity = `${status.serverUrl}:${status.account?.personId ?? ""}:${status.signedIn}`;
  const key = `${identity}:${site.id}:${nonce}`;
  useEffect(() => {
    if (!visible || !status.signedIn) return;
    const ctl = new AbortController();
    setState({ key });
    discoverSurvey(site.id, ctl.signal).then((found) => { if (!ctl.signal.aborted) setState({ key, found }); })
      .catch((error) => { if (!ctl.signal.aborted) setState({ key, error: toOsError(error).message }); });
    setVehicles({ key });
    siteVehicles(site.id, ctl.signal).then((found) => { if (!ctl.signal.aborted) setVehicles({ key, found }); })
      .catch((error) => { if (!ctl.signal.aborted) setVehicles({ key, error: toOsError(error).message }); });
    return () => ctl.abort();
  }, [site.id, visible, key, status.signedIn]);
  if (!visible || !status.signedIn) return null;
  const current = state.key === key ? state : { key };
  const { found, error } = current;
  const name = site.code ?? site.id;
  const refresh = <button className="btn ghost" aria-label="Refresh survey data" onClick={() => setNonce((n) => n + 1)}><RotateCw size={14} /> Refresh</button>;
  return <section className="card survey-panel"><Section title={`Survey recordings · ${name}`} aside={refresh}>
    <p className="muted">Vehicles &amp; survey data · video and LiDAR from this site's recorded survey runs.</p>
    {vehicles.key === key && vehicles.found && <NativeVehicles found={vehicles.found} />}
    {vehicles.key === key && vehicles.error && <p className="scene-warning" role="alert">Vehicle records unavailable: {vehicles.error}</p>}
    {!found && !error && <p className="muted" role="status">Reading this site's survey documents…</p>}
    {error && <p className="scene-warning" role="alert">Survey documents unavailable: {error}</p>}
    {found && found.videos.length + found.lidars.length === 0 && <p className="muted">No survey recordings for {name} in Omegastar yet. Recorded surveys use site-linked native survey documents with video or LiDAR artifacts.</p>}
    {!!found?.refused && <p className="scene-warning" role="status">{found.refused} survey document{found.refused === 1 ? "" : "s"} skipped: invalid site/sensor metadata, or the stored blob differs from its declared hash, size or type.</p>}
    {found?.truncated && <p className="scene-warning" role="status">Survey results are partial: the document listing reached its safety limit or repeated a cursor.</p>}
    {found && found.videos.length + found.lidars.length > 0 && <SurveyPlayer key={key} found={found} visible={visible} />}
  </Section></section>;
}

function sameCapture(a: SurveyArtifact, b: SurveyArtifact): boolean {
  return a.robotId === b.robotId && a.runId === b.runId && a.sourceSiteId === b.sourceSiteId
    && a.capturedAt === b.capturedAt && a.captureEndedAt === b.captureEndedAt
    && a.receiptSha256 === b.receiptSha256;
}

function SurveyPlayer({ found, visible }: { found: SurveyDiscovery; visible: boolean }) {
  const options: (SurveyVideo | SurveyLidar)[] = [...found.videos,
    ...found.lidars.filter((lidar) => !found.videos.some((video) => sameCapture(lidar, video)))];
  const [selected, setSelected] = useState(options[0].documentId);
  const artifact = options.find((v) => v.documentId === selected) ?? options[0];
  const lidars = found.lidars.filter((lidar) => sameCapture(lidar, artifact));
  return <div className="survey-media">
    <label className="survey-picker">Vehicle / capture <select className="field" aria-label="Survey camera" value={artifact.documentId} onChange={(e) => setSelected(e.target.value)}>
      {options.map((v) => <option key={v.documentId} value={v.documentId}>{v.label} · {v.runId || "unnamed run"}</option>)}
    </select></label>
    <SurveyCapture key={artifact.documentId} artifact={artifact} lidars={lidars} visible={visible} />
  </div>;
}

function SurveyCapture({ artifact, lidars, visible }: { artifact: SurveyVideo | SurveyLidar; lidars: SurveyLidar[]; visible: boolean }) {
  const [seconds, setSeconds] = useState(0);
  return <>
    <div className="survey-source"><strong>{classLabel(artifact.provenance)}</strong> · {artifact.runId}</div>
    <VehicleUsage artifact={artifact} seconds={seconds} />
    {artifact.sensorKind === "video" ? <MediaPlayer documentId={artifact.documentId} blob={artifact} label={`Survey recording: ${artifact.label}`} visible={visible} onTime={setSeconds} /> :
      <p className="muted">No matching video for this LiDAR capture in Omegastar.</p>}
    <Fields fields={[["Recording", classLabel(artifact.provenance)], ["Run", artifact.runId], ["Captured", artifact.capturedAt.replace("T", " ")],
      ["Capture ended", artifact.captureEndedAt.replace("T", " ")], ["Artifact", artifact.path], ["Document", artifact.documentId]]} />
    {lidars.length === 0 && <p className="muted">No matching LiDAR uploaded for this vehicle and capture.</p>}
    {lidars.map((lidar) => <LidarArtifact key={lidar.documentId} artifact={lidar} visible={visible} />)}
    <details><summary>Coordinate frame &amp; source limitations ({artifact.limitations.length})</summary>
      <Fields fields={[["Frame", artifact.frame.id], ["Definition", artifact.frame.definition], ["Axes", artifact.frame.axes],
        ["Units", artifact.frame.units], ["Transform", artifact.frame.transformStatus], ["Anchor", artifact.frame.anchorStatus], ["Source site", artifact.sourceSiteId]]} />
      <ul>{artifact.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>
    </details>
  </>;
}
