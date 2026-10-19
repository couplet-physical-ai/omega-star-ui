import { useEffect, useState } from "react";
import { RotateCw } from "lucide-react";
import { useOsStatus, useRow, type Site } from "../../omega/data";
import { Badge } from "../../ui/flow";
import { Empty, IconButton, MoreDetails, Problem, Section, SimBadge } from "../../ui/human";
import { siteIsSim, siteName } from "../ops/board";
import type { SceneEntity } from "./evidence";
import { MediaPlayer } from "./MediaPlayer";
import { discoverSurvey, type SurveyArtifact, type SurveyDiscovery, type SurveyLidar, type SurveyVideo } from "./surveyEvidence";
import { VehicleUsage } from "./VehicleUsage";
import { NativeVehicles } from "./NativeVehicles";
import { siteVehicles, type SiteVehicles } from "./vehicleRecords";
import { LidarArtifact } from "./LidarArtifact";
import { captureWords, robotName } from "./words";
import "./survey.css";

type State = { key: string; found?: SurveyDiscovery; error?: unknown };
type Vehicles = { key: string; found?: SiteVehicles; error?: unknown };

/** Optional view state kept by the host page (tab params `rec` and `lidar`), so a link reopens the same recording. */
export interface SurveyView {
  rec?: string;
  lidar?: boolean;
  set(p: Record<string, string>): void;
}

function useSurvey(siteId: string, visible: boolean, signedIn: boolean, key: string) {
  const [state, setState] = useState<State>({ key: "" });
  const [vehicles, setVehicles] = useState<Vehicles>({ key: "" });
  useEffect(() => {
    if (!visible || !signedIn) return;
    const ctl = new AbortController();
    setState({ key });
    discoverSurvey(siteId, ctl.signal).then((found) => { if (!ctl.signal.aborted) setState({ key, found }); })
      .catch((error) => { if (!ctl.signal.aborted) setState({ key, error }); });
    setVehicles({ key });
    siteVehicles(siteId, ctl.signal).then((found) => { if (!ctl.signal.aborted) setVehicles({ key, found }); })
      .catch((error) => { if (!ctl.signal.aborted) setVehicles({ key, error }); });
    return () => ctl.abort();
  }, [siteId, visible, key, signedIn]);
  return { state: state.key === key ? state : { key }, vehicles: vehicles.key === key ? vehicles : { key } };
}

/** "the Middle East deployment site" from the mirror's site row, else its code. */
function useSiteWords(site: SceneEntity) {
  const row = useRow("sites", site.id) as Site | null;
  const name = row ? siteName(row) : site.code || "this site";
  return { name, sim: row ? siteIsSim(row) : /SIM/.test(site.code ?? "") };
}

/** "Survey of the Middle East deployment site"; a bare code stays as is ("Survey of X04R1-SITE-…"). */
export function surveyTitle(name: string): string {
  if (!/\s/.test(name) || /^this /i.test(name)) return `Survey of ${name}`;
  return `Survey of the ${name}${/\bsite$/i.test(name) ? "" : " site"}`;
}

/**
 * Survey evidence belongs to its site, whether opened as a record or through a scene. `embedded`: inside a
 * host's own section (the Scenes page's collapsed "Vehicles & survey data"), so a small heading, no Section
 * of its own and no Sim badge (the host page already says what's simulated).
 */
export function NativeSurvey({ site, visible, view, embedded }: { site: SceneEntity; visible: boolean; view?: SurveyView; embedded?: boolean }) {
  const status = useOsStatus();
  const [nonce, setNonce] = useState(0);
  const identity = `${status.serverUrl}:${status.account?.personId ?? ""}:${status.signedIn}`;
  const key = `${identity}:${site.id}:${nonce}`;
  const { state, vehicles } = useSurvey(site.id, visible, status.signedIn, key);
  const words = useSiteWords(site);
  if (!visible || !status.signedIn) return null;
  const { found, error } = state;
  const retry = () => setNonce((n) => n + 1);
  const refresh = <IconButton icon={RotateCw} label="Refresh survey data" onClick={retry} />;
  const any = !!found && found.videos.length + found.lidars.length > 0;
  const body = <>
    {!found && error === undefined && <p className="muted" role="status">Reading this site's survey recordings…</p>}
    {error !== undefined && <Problem error={error} what="this site's survey recordings" title="Couldn't load the survey recordings" onRetry={retry} />}
    {found && !any && <Empty title="No survey recordings for this site yet" compact>Drone and robot-dog survey runs appear here once they're uploaded.</Empty>}
    {any && <SurveyPlayer key={key} found={found!} visible={visible} view={view} simulated={words.sim} />}
    {!!found?.refused && <p className="muted survey-skip" role="status">{found.refused === 1 ? "1 survey file was" : `${found.refused} survey files were`} skipped because they didn't match their records.</p>}
    {found?.truncated && <p className="muted survey-skip" role="status">Only the first part of this site's survey files is shown.</p>}
    <h3 className="survey-h">Vehicles at this site</h3>
    {vehicles.found && <NativeVehicles found={vehicles.found} simulated={words.sim} />}
    {vehicles.error !== undefined && <Problem error={vehicles.error} what="this site's vehicles" title="Couldn't load the vehicles" onRetry={retry} />}
    {!vehicles.found && vehicles.error === undefined && <p className="muted" role="status">Reading vehicles…</p>}
  </>;
  if (embedded) return <div className="survey survey-embedded">
    <div className="survey-head"><h3 className="survey-head-title">{surveyTitle(words.name)}</h3>{refresh}</div>
    {body}
  </div>;
  const title = <span className="survey-title">{surveyTitle(words.name)}{words.sim && <SimBadge />}</span>;
  return <Section title={title} action={refresh} className="survey">{body}</Section>;
}

function sameCapture(a: SurveyArtifact, b: SurveyArtifact): boolean {
  return a.robotId === b.robotId && a.runId === b.runId && a.sourceSiteId === b.sourceSiteId
    && a.capturedAt === b.capturedAt && a.captureEndedAt === b.captureEndedAt
    && a.receiptSha256 === b.receiptSha256;
}

/** "DEXI-5 drone camera", "Go2 robot dog 3D scan". */
const recordingName = (a: SurveyVideo | SurveyLidar) => `${robotName(a.robotId)} ${a.sensorKind === "video" ? "camera" : "3D scan"}`;

function SurveyPlayer({ found, visible, view, simulated }: { found: SurveyDiscovery; visible: boolean; view?: SurveyView; simulated: boolean }) {
  const options: (SurveyVideo | SurveyLidar)[] = [...found.videos,
    ...found.lidars.filter((lidar) => !found.videos.some((video) => sameCapture(lidar, video)))];
  const [local, setLocal] = useState(options[0].documentId);
  const selected = view?.rec ?? local;
  const artifact = options.find((v) => v.documentId === selected) ?? options[0];
  const lidars = found.lidars.filter((lidar) => sameCapture(lidar, artifact));
  const choose = (id: string) => (view ? view.set({ rec: id, lidar: "" }) : setLocal(id));
  return <div className="survey-media">
    {options.length > 1 ? <label className="survey-picker"><span>Recording</span>
      <select className="field" value={artifact.documentId} onChange={(e) => choose(e.target.value)}>
        {options.map((v) => <option key={v.documentId} value={v.documentId}>{recordingName(v)}</option>)}
      </select></label>
      : <p className="survey-picker"><span>Recording</span> <b>{recordingName(artifact)}</b></p>}
    <SurveyCapture key={artifact.documentId} artifact={artifact} lidars={lidars} visible={visible} view={view} simulated={simulated} />
  </div>;
}

function SurveyCapture({ artifact, lidars, visible, view, simulated }: { artifact: SurveyVideo | SurveyLidar; lidars: SurveyLidar[]; visible: boolean; view?: SurveyView; simulated: boolean }) {
  const [seconds, setSeconds] = useState(0);
  const [playing, setPlaying] = useState(false);
  const relative = /declared_simulation/.test(artifact.frame.transformStatus) || /placeholder/.test(artifact.frame.anchorStatus);
  return <>
    <p className="survey-when">Captured {captureWords(artifact.capturedAt, artifact.captureEndedAt)}
      {relative && <> <Badge tip={`Positions are relative to the ${simulated ? "simulated " : ""}site, not real GPS.`}>Not real GPS</Badge></>}</p>
    {artifact.sensorKind === "video" ? <>
      <MediaPlayer documentId={artifact.documentId} blob={artifact} label={`Survey recording: ${recordingName(artifact)}`} visible={visible} onTime={setSeconds} onPlaying={setPlaying} />
      <VehicleUsage artifact={artifact} seconds={seconds} playing={playing} />
    </> : <p className="muted">This run has a 3D scan but no video.</p>}
    {lidars.length === 0 && <p className="muted">No 3D scan was uploaded for this run.</p>}
    {lidars.map((lidar) => <LidarArtifact key={lidar.documentId} artifact={lidar} visible={visible} open={!!view?.lidar} onOpen={() => view?.set({ lidar: "1" })} />)}
    <TechnicalDetails artifact={artifact} lidars={lidars} />
  </>;
}

function TechnicalDetails({ artifact, lidars }: { artifact: SurveyArtifact; lidars: SurveyLidar[] }) {
  const f = artifact.frame;
  const rows: [string, string][] = [["Run", artifact.runId], ["Robot", artifact.robotId], ["Captured", `${artifact.capturedAt} → ${artifact.captureEndedAt}`],
    ["File", artifact.path], ["Document", artifact.documentId], ...lidars.flatMap((l): [string, string][] => [["Scan file", l.path], ["Scan document", l.documentId], ["Scan SHA-256", l.sha256]]),
    ["Frame", `${f.id}: ${f.definition}`], ["Axes", `${f.axes} (${f.units})`], ["Transform", f.transformStatus], ["Anchor", f.anchorStatus], ["Source site", artifact.sourceSiteId]];
  return <MoreDetails label="Technical details" className="survey-tech">
    <dl className="survey-facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {artifact.limitations.length > 0 && <>
      <p className="survey-tech-h">Source limitations ({artifact.limitations.length})</p>
      <ul>{artifact.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>
    </>}
  </MoreDetails>;
}
