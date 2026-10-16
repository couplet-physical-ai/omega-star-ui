import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import type { PageProps } from "../types";
import { EntityChip, EntityNav, Fields, Section } from "../entity/parts";
import { isEntityType } from "../entity/kinds";
import { classLabel, useScenes, type Scene, type SceneMedia } from "./evidence";
import type { OsError } from "../../omega/data";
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
  const selection = selectStory(scenes, params.story, params.scene);
  const { scene } = selection;
  const title = scene ? `ExoDyne · ${scene.title}` : "ExoDyne scenes";
  useEffect(() => { setTitle(title); }, [title, setTitle]);
  const nav = useMemo(() => ({ open: (type: string, id: string) => open({ kind: "os.entity", params: { type, id } }), openUrl: () => {} }), [open]);
  const pick = (next: Scene) => setParams({ story: next.story.id, scene: next.id });
  const pickStory = (id: string) => {
    const first = scenes.find((s) => s.story.id === id);
    if (first) pick(first);
  };
  return <EntityNav.Provider value={nav}>
    <div className="toolbar"><span className="title">ExoDyne scenes</span><span className="spacer" />
      <StoryPicker selection={selection} pick={pickStory} /></div>
    <SceneStatus error={error} loaded={loaded} total={scenes.length} selected={!!scene} invalid={invalid} more={more} />
    <SceneLayout selection={selection} pick={pick} visible={visible} invalid={invalid} more={more} />
  </EntityNav.Provider>;
}

function selectStory(scenes: Scene[], requestedStory?: string, selectedScene?: string) {
  const stories = Array.from(new Map(scenes.map((s) => [s.story.id, s.story])).values());
  const storyId = requestedStory || scenes.find((s) => s.id === selectedScene)?.story.id || stories[0]?.id;
  const storyScenes = scenes.filter((s) => s.story.id === storyId);
  const index = Math.max(0, storyScenes.findIndex((s) => s.id === selectedScene));
  return { stories, storyId, storyScenes, index, scene: storyScenes[index] };
}

type StorySelection = ReturnType<typeof selectStory>;

function StoryPicker({ selection: { stories, storyId, scene }, pick }: { selection: StorySelection; pick: (id: string) => void }) {
  if (!stories.length) return null;
  return <><span className="muted">Story</span>
    <select className="field" aria-label="Story" value={storyId} onChange={(e) => pick(e.target.value)}>
      {!scene && <option value={storyId} disabled>Unavailable story</option>}
      {stories.map((story) => <option key={story.id} value={story.id}>{story.title}</option>)}
    </select>
  </>;
}

function SceneStatus({ error, loaded, total, selected, invalid, more }: {
  error: OsError | null; loaded: boolean; total: number; selected: boolean; invalid: number; more: boolean;
}) {
  if (error) return <div className="page-pad"><div className="card scene-warning" role="status"><b>Scene documents unavailable</b><p>{error.message}</p>{error.hint && <p className="muted">{error.hint}</p>}</div></div>;
  if (!loaded) return <div className="page-pad"><GateSkeleton rows={4} /></div>;
  if (total === 0) return <Empty invalid={invalid} />;
  if (selected) return null;
  return <div className="page-pad"><div className="card scene-empty" role="status">
    <h2>Story unavailable</h2><p>No scenes for the selected story are available in the loaded documents. Choose another story.</p>
    {more && <p className="muted">Only the newest 200 scene documents are loaded.</p>}
  </div></div>;
}

function SceneLayout({ selection: { scene, index, storyScenes }, pick, visible, invalid, more }: {
  selection: StorySelection; pick: (scene: Scene) => void; visible: boolean; invalid: number; more: boolean;
}) {
  if (!scene) return null;
  return <div className="scene-layout">
      <nav className="scene-list" aria-label="Scenes">
        {storyScenes.map((s, i) => <button className={`btn ghost${i === index ? " on" : ""}`} key={s.id}
          aria-current={i === index ? "step" : undefined} onClick={() => pick(s)}><small>{String(s.order).padStart(2, "0")}</small>{s.title}</button>)}
      </nav>
      <div className="scene-body">
        <div className="scene-heading"><div className="eyebrow">Scene {index + 1} / {storyScenes.length}</div><h1>{scene.title}</h1></div>
        <Clips key={scene.documentId} scene={scene} visible={visible} />
        {scene.entities.length > 0 && <Linked key={scene.documentId} scene={scene} visible={visible} />}
        <div className="scene-pager">
          <button className="btn" disabled={index === 0} onClick={() => pick(storyScenes[index - 1])}><ArrowLeft size={14} /> Previous scene</button>
          <button className="btn" disabled={index === storyScenes.length - 1} onClick={() => pick(storyScenes[index + 1])}>Next scene <ArrowRight size={14} /></button>
        </div>
        <p className="muted scene-note">Omegastar document {scene.documentId}{scene.updatedAt ? ` · updated ${stamp(scene.updatedAt)}` : ""}.{" "}
          {scene.story.source}{invalid > 0 ? ` ${invalid} scene document${invalid === 1 ? " was" : "s were"} not readable and are not shown.` : ""}
          {more ? " Showing the newest 200 scene documents." : ""}</p>
      </div>
    </div>;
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
