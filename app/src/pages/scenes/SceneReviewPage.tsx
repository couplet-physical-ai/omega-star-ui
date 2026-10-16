import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, RotateCw } from "lucide-react";
import { useOsStatus, useQuery, type Serial } from "../../omega/data";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import type { PageProps } from "../types";
import { Fields, Section, StatusPill } from "../entity/parts";
import { assetUrl, isMain, SCENE_ORDER, scopedUnits, useEvidence, type Evidence, type Scene } from "./evidence";
import { NativeSurvey } from "./NativeSurvey";
import "../entity/entity.css";
import "./scenes.css";

const stamp = (value?: string) => value ? value.replace("T", " ") : "pending";

export default function SceneReviewPage(props: PageProps) {
  return <div className="page scene-page"><SignInGate skeleton={<div className="page-pad"><GateSkeleton /></div>}>
    <Review {...props} />
  </SignInGate></div>;
}

function Review({ tab, setParams, setTitle, open, visible }: PageProps) {
  const evidence = useEvidence(visible);
  const params = tab.page.params ?? {};
  const scenes = evidence.data?.beats ?? SCENE_ORDER.map(([id, title]) => ({ id, title }));
  const index = Math.max(0, scenes.findIndex((s) => s.id === params.scene));
  const scene = evidence.data?.beats[index];
  const title = scenes[index].title;
  useEffect(() => setTitle(`ExoDyne · ${title}`), [title, setTitle]);
  const pick = (scene: string) => setParams({ scene });
  return <>
    <div className="toolbar">
      <span className="title">ExoDyne scenes</span><span className="pill">Simulated</span>
      <span className="spacer" />
      <button className="btn ghost" onClick={evidence.refresh}><RotateCw size={14} /> Refresh evidence</button>
    </div>
    <div className="scene-layout">
      <nav className="scene-list" aria-label="Canvas scenes">
        {scenes.map((s, i) => <button className={`btn ghost${i === index ? " on" : ""}`} key={s.id}
          aria-current={i === index ? "step" : undefined} onClick={() => pick(s.id)}><small>{String(i + 1).padStart(2, "0")}</small>{s.title}</button>)}
      </nav>
      <div className="scene-body">
        <div className="scene-heading"><div className="eyebrow">Scene {index + 1} / {scenes.length} · canvas review</div><h1>{title}</h1></div>
        {evidence.error && scenes[index].id !== "survey" && <div className="card scene-warning" role="status"><b>Current evidence unavailable</b><p>{evidence.error}</p><p>Retained evidence, if any, remains dated. No current acceptance or hosted integration is inferred.</p></div>}
        {scenes[index].id === "survey" && <NativeSurvey visible={visible} />}
        {evidence.error && scenes[index].id === "survey" && <p className="muted">The local scene adapter is unavailable. Native survey documents above use the existing OmegaStar person session; other scene media remains pending in this build.</p>}
        {!evidence.data && !evidence.error && <p className="muted">Reading the existing scene adapter…</p>}
        {evidence.data && scene && <SceneBody scene={scene} evidence={evidence.data} failed={!!evidence.error}
          serial={params.serial} setSerial={(serial) => setParams({ serial })} open={open} visible={visible} />}
        <div className="scene-pager">
          <button className="btn" disabled={index === 0} onClick={() => pick(scenes[index - 1].id)}><ArrowLeft size={14} /> Previous scene</button>
          <button className="btn" disabled={index === scenes.length - 1} onClick={() => pick(scenes[index + 1].id)}>Next scene <ArrowRight size={14} /></button>
        </div>
        <p className="muted scene-note">Scene order: Oct 14 cached Copper story + Oct 15 checklist. Fresh Mac story/shape readback remains pending. Review does not change task status or save Copper.</p>
      </div>
    </div>
  </>;
}

interface BodyProps {
  scene: Scene; evidence: Evidence; failed: boolean; serial?: string;
  setSerial(serial: string): void; open: PageProps["open"]; visible: boolean;
}

function SceneBody({ scene, evidence, failed, serial, setSerial, open, visible }: BodyProps) {
  const rows = evidence.rows.filter((r) => scene.rows.includes(r.id));
  const current = !failed && evidence.acceptance_source.current;
  const readback = evidence.main_readback?.ok ? evidence.main_readback : undefined;
  return <>
    <p className="scene-lead">{scene.lead}</p>
    <div className="scene-statuses">{rows.map((row) => <span key={row.id} className="scene-row-status"><b>{row.id.toUpperCase()} · {row.owner}</b>
      <StatusPill status={row.status} label={`${row.status === "done" ? "Done" : "In progress"} · ${row.scope}`} /></span>)}</div>
    <p className="muted">{current ? "Live tracker" : "Dated evidence"} · Puranjay {evidence.counts.done} done / {evidence.counts.in_progress} in progress · Felipe OS6 separate · {stamp(evidence.acceptance_at)}</p>
    {!current && <p className="scene-warning" role="status">{evidence.acceptance_source.warning ?? "Current acceptance unavailable; these are the last source values."}</p>}
    <Clips key={scene.id} scene={scene} evidence={evidence} visible={visible} />
    <div className="scene-panels">
      <section className="card"><Section title="Orb source and evidence"><p>{scene.orb}</p><div className="scene-links">
        {scene.sources.map((key) => <EvidenceLink key={key} id={key} evidence={evidence} />)}
      </div></Section></section>
      <section className="card"><Section title="Main OmegaStar · timestamped readback"><p>{scene.main}</p>
        <Fields fields={[["Orb lock pulled", stamp(evidence.main_chain.pulled_at)], ["Audit head", evidence.main_chain.audit_head?.seq],
          ["Main observed", stamp(readback?.observed_at)], ["Root P3s / all serial records", readback ? `${readback.root_p3_serials} / ${readback.all_serial_records} (components included)` : "pending: successful main receipt"],
          ["Historical installs / site connections", readback ? `${readback.current_installs} / ${readback.connections}` : "pending: successful main receipt"]]} />
        {evidence.main_readback?.ok === false && <p className="scene-warning">Main receipt unavailable: {evidence.main_readback.error ?? "GET readback failed; counts remain pending."}</p>}
      </Section></section>
    </div>
    <NativeRecord evidence={evidence} serial={serial} setSerial={setSerial} open={open} visible={visible} />
    <section className="card"><Section title="Next acceptance"><p>{scene.next_acceptance}</p>{rows.map((r) => <p className="muted" key={r.id}>{r.id.toUpperCase()}: {r.summary}</p>)}</Section></section>
  </>;
}

function EvidenceLink({ id, evidence }: { id: string; evidence: Evidence }) {
  const source = evidence.sources[id], url = assetUrl("evidence", id);
  return source?.available && url ? <a href={url} target="_blank" rel="noopener noreferrer">{source.label} ↗</a> : <span className="muted">Pending: {source?.label ?? id}</span>;
}

function Clips({ scene, evidence, visible }: { scene: Scene; evidence: Evidence; visible: boolean }) {
  const ids = scene.media.filter((id) => evidence.media[id]?.available && assetUrl("media", id));
  const [selected, setSelected] = useState("");
  const [error, setError] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (!visible) player.current?.pause(); }, [visible]);
  const id = ids.includes(selected) ? selected : ids[0];
  const media = evidence.media[id];
  if (!id || !media) return <div className="card scene-warning">Pending: playable source clip for this scene.</div>;
  return <section className="card scene-media">
    <video ref={player} key={id} controls playsInline preload="metadata" src={assetUrl("media", id)!} aria-label="Recorded simulation"
      onError={() => setError(true)} />
    <div className="scene-media-caption"><label>Clip <select className="field" aria-label="Clip" value={id} onChange={(e) => { setSelected(e.target.value); setError(false); }}>
      {ids.map((key) => <option key={key} value={key}>{evidence.media[key].label}</option>)}
    </select></label><span className="muted">{media.classification} · {media.source}</span></div>
    {error && <p className="scene-warning" role="status">Clip could not load. Its recorded evidence is not a live or completion claim.</p>}
  </section>;
}

function NativeRecord({ evidence, serial, setSerial, open, visible }: Omit<BodyProps, "scene" | "failed">) {
  const status = useOsStatus();
  const units = scopedUnits(evidence.main_chain.units);
  const chosen = units.find(([name]) => name === serial) ?? units[0];
  const main = isMain(status.serverUrl);
  const id = chosen?.[1].ids.serial_id;
  const query = useQuery<Serial>(`/serials/${id ?? "pending"}`, undefined, { enabled: main && !!id && visible });
  const exact = !!id && query.data?.id === id && query.data?.serial_no === chosen?.[0];
  return <section className="card"><Section title="Native record · existing signed-in connection">
    <p className="muted">Connected server: {status.serverUrl}. {main ? "Actual main host; GET through the existing person session." : "This connection is not actual main; main proof remains pending here."}</p>
    {chosen && <label>Unit <select className="field" aria-label="P3 unit" value={chosen[0]} onChange={(e) => setSerial(e.target.value)}>{units.map(([name]) => <option key={name}>{name}</option>)}</select></label>}
    {!chosen && <p className="muted">Pending: scoped X04R1 unit identity. No native serial GET was issued.</p>}
    {chosen && <Fields fields={[["Timestamped serial / slot", `${chosen[0]} · ${chosen[1].slot}`], ["Adapter native status / derived stage", `${chosen[1].serial_status} / ${chosen[1].stage} (derived)`],
      ["Installed asset ID", chosen[1].ids.installed_asset_id], ["Commissioning ID", chosen[1].ids.commissioning_id], ["EMS reference", chosen[1].ids.ems_system_id]]} />}
    {query.error && <p className="scene-warning">Native GET unavailable: {query.error.message}</p>}
    {query.data && !exact && <p className="scene-warning">Native identity differs from the requested X04R1 serial; record link remains pending.</p>}
    {main && exact && <p>Native serial status: <StatusPill status={String(query.data?.status)} />{query.stale ? " · stale; revalidating" : ""}</p>}
    {main && id && exact && <button className="btn" onClick={() => open({ kind: "os.entity", params: { type: "serial", id, at: "timeline" } })}>Open native serial timeline</button>}
    <p className="muted scene-note">Six historical installs are separate from current paused construction. Derived commissioned/Operating and SIM-EMU references do not prove native in_deployment or hosted EMS operating acceptance.</p>
  </Section></section>;
}
