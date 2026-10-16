import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import type { PageProps } from "../types";
import { EntityChip, EntityNav, Fields, Section } from "../entity/parts";
import { isEntityType } from "../entity/kinds";
import { classLabel, useScenes, type Scene, type SceneMedia } from "./evidence";
import { MediaPlayer } from "./MediaPlayer";
import { NativeSurvey } from "./NativeSurvey";
import "../entity/entity.css";
import "./scenes.css";

const stamp = (value?: string) => value?.replace("T", " ").replace(/\.\d+/, "") ?? "";

export default function SceneReviewPage(props: PageProps) {
  return <div className="page scene-page"><SignInGate skeleton={<div className="page-pad"><GateSkeleton /></div>}>
    <Review {...props} />
  </SignInGate></div>;
}

function Review({ tab, setParams, setTitle, open, visible }: PageProps) {
  const { scenes, invalid, more, loaded, error } = useScenes();
  const params = tab.page.params ?? {};
  const index = Math.max(0, scenes.findIndex((s) => s.id === params.scene));
  const scene = scenes[index];
  const title = scene ? `ExoDyne · ${scene.title}` : "ExoDyne scenes";
  useEffect(() => setTitle(title), [title, setTitle]);
  const nav = useMemo(() => ({ open: (type: string, id: string) => open({ kind: "os.entity", params: { type, id } }), openUrl: () => {} }), [open]);
  const pick = (id: string) => setParams({ scene: id });
  return <EntityNav.Provider value={nav}>
    <div className="toolbar"><span className="title">ExoDyne scenes</span><span className="spacer" />
      {scene && <span className="muted">{scene.story.title}</span>}</div>
    {error && <div className="page-pad"><div className="card scene-warning" role="status"><b>Scene documents unavailable</b><p>{error.message}</p>{error.hint && <p className="muted">{error.hint}</p>}</div></div>}
    {!loaded && !error && <div className="page-pad"><GateSkeleton rows={4} /></div>}
    {loaded && scenes.length === 0 && <Empty invalid={invalid} />}
    {scene && <div className="scene-layout">
      <nav className="scene-list" aria-label="Scenes">
        {scenes.map((s, i) => <button className={`btn ghost${i === index ? " on" : ""}`} key={s.id}
          aria-current={i === index ? "step" : undefined} onClick={() => pick(s.id)}><small>{String(s.order).padStart(2, "0")}</small>{s.title}</button>)}
      </nav>
      <div className="scene-body">
        <div className="scene-heading"><div className="eyebrow">Scene {index + 1} / {scenes.length}</div><h1>{scene.title}</h1></div>
        <Clips key={scene.documentId} scene={scene} visible={visible} />
        {scene.entities.length > 0 && <Linked scene={scene} visible={visible} />}
        <div className="scene-pager">
          <button className="btn" disabled={index === 0} onClick={() => pick(scenes[index - 1].id)}><ArrowLeft size={14} /> Previous scene</button>
          <button className="btn" disabled={index === scenes.length - 1} onClick={() => pick(scenes[index + 1].id)}>Next scene <ArrowRight size={14} /></button>
        </div>
        <p className="muted scene-note">Omegastar document {scene.documentId}{scene.updatedAt ? ` · updated ${stamp(scene.updatedAt)}` : ""}.{" "}
          {scene.story.source}{invalid > 0 ? ` ${invalid} scene document${invalid === 1 ? " was" : "s were"} not readable and are not shown.` : ""}
          {more ? " Showing the newest 200 scene documents." : ""}</p>
      </div>
    </div>}
  </EntityNav.Provider>;
}

function Empty({ invalid }: { invalid: number }) {
  return <div className="page-pad"><div className="card scene-empty">
    <h2>No scenes uploaded yet</h2>
    <p>Scenes are <code>scene-evidence</code> documents in Omegastar: one per scene, with its recorded clips stored as blobs.
      They are uploaded with <code>scripts/upload_scene_evidence.py</code> in the Omegastar repository (guide: Documents and scene evidence).</p>
    {invalid > 0 && <p className="scene-warning">{invalid} scene document{invalid === 1 ? " is" : "s are"} in Omegastar but not readable as <code>exowatt.scene-evidence/1</code>.</p>}
  </div></div>;
}

function Clips({ scene, visible }: { scene: Scene; visible: boolean }) {
  const [selected, setSelected] = useState(0);
  const media: SceneMedia | undefined = scene.media[selected] ?? scene.media[0];
  if (!media) return <p className="muted">No recordings uploaded for this scene.</p>;
  const source = [media.source.project, media.source.shot].filter(Boolean).join(" · ");
  return <section className="card scene-media">
    <MediaPlayer key={media.blobId} documentId={scene.documentId} blob={media} label={`${classLabel(media.classification)}: ${media.label}`} visible={visible} />
    <div className="scene-media-caption">
      {scene.media.length > 1 && <label>Clip <select className="field" aria-label="Clip" value={selected} onChange={(e) => setSelected(Number(e.target.value))}>
        {scene.media.map((m, i) => <option key={m.blobId + i} value={i}>{m.label}</option>)}
      </select></label>}
      {scene.media.length === 1 && <b>{media.label}</b>}
      <span><span className="pill">{classLabel(media.classification)}</span> <span className="muted">{source}</span></span>
      <span className="muted">{[media.source.renderer, media.source.rendition, media.source.file].filter(Boolean).join(" · ")}</span>
    </div>
  </section>;
}

function Linked({ scene, visible }: { scene: Scene; visible: boolean }) {
  return <>
    <section className="card"><Section title="Linked records" count={scene.entities.length}>
      <Fields fields={scene.entities.map((e) => [e.type, isEntityType(e.type) ? <EntityChip type={e.type} id={e.id} label={e.code} /> : e.code ?? e.id])} />
    </Section></section>
    {scene.entities.filter((e) => e.type === "site").map((site) => <NativeSurvey key={site.id} site={site} visible={visible} />)}
  </>;
}
