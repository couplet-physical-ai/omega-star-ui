import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Clapperboard, Info, Play } from "lucide-react";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import type { PageRef } from "../../omega";
import type { PageProps } from "../types";
import { chipCode, EntityChip, EntityNav } from "../entity/parts";
import { useRow, type Site } from "../../omega/data";
import { siteName } from "../ops/board";
import { isEntityType } from "../entity/kinds";
import { Code, Empty, MoreDetails, Problem, Section, SimBadge, When } from "../../ui/human";
import { useScenes, type Scene, type SceneEntity, type SceneMedia } from "./evidence";
import { MediaPlayer } from "./MediaPlayer";
import { NativeSurvey, type SurveyView } from "./NativeSurvey";
import { clipCaption, madeWith, sceneWords, shortTitle } from "./words";
import "../entity/entity.css";
import "./scenes.css";

type Params = Record<string, string | undefined>;
type SetParams = PageProps["setParams"];

export default function SceneReviewPage(props: PageProps) {
  return <div className="page scene-page"><SignInGate skeleton={<div className="page-pad"><GateSkeleton /></div>}>
    <Review {...props} />
  </SignInGate></div>;
}

function Review(props: PageProps) {
  const [attempt, setAttempt] = useState(0);
  return <Scenes key={attempt} {...props} retry={() => setAttempt((n) => n + 1)} />;
}

function Scenes({ tab, setParams, setTitle, open, visible, retry }: PageProps & { retry(): void }) {
  const { scenes, invalid, more, loaded, error } = useScenes();
  const params: Params = tab.page.params ?? {};
  const selection = selectStory(scenes, params.story, params.scene);
  const { scene } = selection;
  // The tab names the scene itself, so its start isn't cut off behind "ExoDyne · " (R4a-27).
  const title = scene ? shortTitle(scene) : "ExoDyne scenes";
  useEffect(() => { setTitle(title); }, [title, setTitle]);
  const nav = useMemo(() => ({ open: (type: string, id: string) => open({ kind: "os.entity", params: { type, id } }), openUrl: () => {} }), [open]);
  const pick = (next: Scene) => setParams({ story: next.story.id, scene: next.id, clip: "", t: "", rec: "", lidar: "" });
  const pickStory = (id: string) => {
    const first = scenes.find((s) => s.story.id === id);
    if (first) pick(first);
  };
  return <EntityNav.Provider value={nav}>
    <div className="toolbar scene-toolbar"><Clapperboard size={16} aria-hidden /><h1 className="title">ExoDyne scenes</h1><span className="spacer" />
      <StoryPicker selection={selection} pick={pickStory} /></div>
    <SceneStatus error={error} loaded={loaded} total={scenes.length} invalid={invalid} retry={retry} />
    <SceneLayout selection={selection} pick={pick} visible={visible} invalid={invalid} more={more} params={params} setParams={setParams} open={open} />
  </EntityNav.Provider>;
}

/** The asked-for story, else the selected scene's story, else the first; a missing story falls back with a notice. */
export function selectStory(scenes: Scene[], requestedStory?: string, selectedScene?: string) {
  const stories = Array.from(new Map(scenes.map((s) => [s.story.id, s.story])).values());
  const wanted = requestedStory || scenes.find((s) => s.id === selectedScene)?.story.id;
  const missing = !!wanted && !stories.some((s) => s.id === wanted);
  const storyId = missing || !wanted ? stories[0]?.id : wanted;
  const storyScenes = scenes.filter((s) => s.story.id === storyId);
  const index = Math.max(0, storyScenes.findIndex((s) => s.id === selectedScene));
  return { stories, storyId, storyScenes, index, scene: storyScenes[index], missing };
}

type StorySelection = ReturnType<typeof selectStory>;

function StoryPicker({ selection: { stories, storyId }, pick }: { selection: StorySelection; pick: (id: string) => void }) {
  if (stories.length < 2) return null;
  return <label className="scene-story">Story
    <select className="field" value={storyId} onChange={(e) => pick(e.target.value)}>
      {stories.map((story) => <option key={story.id} value={story.id}>{story.title}</option>)}
    </select>
  </label>;
}

function SceneStatus({ error, loaded, total, invalid, retry }: { error: unknown; loaded: boolean; total: number; invalid: number; retry(): void }) {
  if (error) return <div className="page-pad"><Problem error={error} what="the scenes" title="Couldn't load the scenes" onRetry={retry} /></div>;
  if (!loaded) return <div className="page-pad"><GateSkeleton rows={4} /></div>;
  if (total > 0) return null;
  return <div className="page-pad scene-empty"><Empty title="No scenes yet" icon={Clapperboard}>
    Scenes appear here once their recordings are uploaded.
    {invalid > 0 && <> {invalid === 1 ? "1 scene couldn't be read." : `${invalid} scenes couldn't be read.`}</>}
  </Empty></div>;
}

interface LayoutProps {
  selection: StorySelection; pick: (scene: Scene) => void; visible: boolean; invalid: number; more: boolean;
  params: Params; setParams: SetParams; open: PageProps["open"];
}

function SceneLayout({ selection, pick, visible, invalid, more, params, setParams, open }: LayoutProps) {
  const { scene, index, storyScenes, missing } = selection;
  if (!scene) return null;
  const words = sceneWords(scene);
  const sim = scene.media.length > 0 && scene.media.every((m) => m.classification === "recorded_simulation");
  return <div className="scene-layout">
    <SceneList scenes={storyScenes} index={index} pick={pick} />
    <div className="scene-body">
      {missing && <p className="scene-notice" role="status"><Info size={14} aria-hidden /> That story isn't available, so the first story is shown.</p>}
      <header className="scene-heading">
        <div className="eyebrow">Scene {index + 1} of {storyScenes.length}</div>
        <div className="scene-title"><h2>{words.title}</h2>{sim && <SimBadge />}</div>
        {words.lede && <p className="scene-lede">{words.lede}</p>}
      </header>
      <Clips key={scene.documentId} scene={scene} visible={visible} params={params} setParams={setParams} />
      {scene.media.length === 0 && <NoClip scene={scene} words={words} open={open} />}
      {scene.entities.length > 0 && <Linked scene={scene} visible={visible} params={params} setParams={setParams} />}
      <Pager scenes={storyScenes} index={index} pick={pick} />
      <About scene={scene} invalid={invalid} more={more} />
    </div>
  </div>;
}

/** On narrow widths the list is a sideways strip: keep the current scene in view (sideways only). */
function centreCurrent(nav: HTMLElement | null) {
  const on = nav?.querySelector<HTMLElement>("[aria-current]");
  if (!nav || !on || nav.scrollWidth <= nav.clientWidth) return;
  const n = nav.getBoundingClientRect(), o = on.getBoundingClientRect();
  nav.scrollLeft += o.left - n.left - (n.width - o.width) / 2;
}

function SceneList({ scenes, index, pick }: { scenes: Scene[]; index: number; pick(s: Scene): void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => centreCurrent(ref.current), [index]);
  return <nav ref={ref} className="scene-list" aria-label="Scenes"><ol>
    {scenes.map((s, i) => <li key={s.id}><button type="button" className={i === index ? "on" : undefined} aria-current={i === index ? "step" : undefined} onClick={() => pick(s)}>
      <span className="scene-n">{String(s.order).padStart(2, "0")}</span>
      <span className="scene-t">{shortTitle(s)}</span>
      {s.media.length > 0 ? <span className="scene-clips" aria-label={`${s.media.length} clip${s.media.length === 1 ? "" : "s"}`}><Play size={10} aria-hidden />{s.media.length}</span>
        : <span className="scene-clips none">no clip</span>}
    </button></li>)}
  </ol></nav>;
}

function Pager({ scenes, index, pick }: { scenes: Scene[]; index: number; pick(s: Scene): void }) {
  const prev = scenes[index - 1], next = scenes[index + 1];
  return <nav className="scene-pager" aria-label="Previous and next scene">
    {prev ? <button type="button" className="btn" aria-label={`Previous scene: ${shortTitle(prev)}`} title={shortTitle(prev)} onClick={() => pick(prev)}><ArrowLeft size={14} aria-hidden /><span>{shortTitle(prev)}</span></button> : <span />}
    {next && <button type="button" className="btn" aria-label={`Next scene: ${shortTitle(next)}`} title={shortTitle(next)} onClick={() => pick(next)}><span>{shortTitle(next)}</span><ArrowRight size={14} aria-hidden /></button>}
  </nav>;
}

function NoClip({ scene, words, open }: { scene: Scene; words: ReturnType<typeof sceneWords>; open: PageProps["open"] }) {
  const survey = scene.entities.some((e) => e.type === "site");
  return <div className="scene-noclip">
    <p>{survey ? "Recordings for this scene come from the site's survey runs below." : "This scene has no recorded clip yet."}</p>
    {!survey && words.related && <button type="button" className="btn" onClick={() => open(words.related!.page as PageRef)}>{words.related.label} <ArrowRight size={14} aria-hidden /></button>}
  </div>;
}

function About({ scene, invalid, more }: { scene: Scene; invalid: number; more: boolean }) {
  return <footer className="scene-foot">
    {scene.updatedAt && <When ts={scene.updatedAt} prefix="Updated" />}
    <MoreDetails label="About this scene" className="scene-about">
      <dl className="survey-facts">
        <div><dt>Document</dt><dd><Code value={scene.documentId} /></dd></div>
        <div><dt>Scene id</dt><dd><Code value={scene.id} noCopy /></dd></div>
        {scene.story.source && <div><dt>Story source</dt><dd>{scene.story.source}</dd></div>}
      </dl>
      {invalid > 0 && <p className="muted">{invalid === 1 ? "1 scene couldn't be read and isn't shown." : `${invalid} scenes couldn't be read and aren't shown.`}</p>}
      {more && <p className="muted">Only the newest 200 scenes are loaded.</p>}
    </MoreDetails>
  </footer>;
}

function clipIndex(media: SceneMedia[], raw?: string): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= media.length ? n - 1 : 0;
}

function Clips({ scene, visible, params, setParams }: { scene: Scene; visible: boolean; params: Params; setParams: SetParams }) {
  const selected = clipIndex(scene.media, params.clip);
  const [seconds, setSeconds] = useState(0);
  // Only a clip that actually played writes its time back; a load error or a retry leaves the link's `t` alone (R4b F18).
  const played = useRef(false);
  const media = scene.media[selected];
  if (!media) return null;
  const choose = (i: number) => setParams({ clip: i ? String(i + 1) : "", t: "" });
  const stop = (playing: boolean) => {
    if (playing) played.current = true;
    else if (played.current) setParams({ t: seconds >= 1 ? String(Math.floor(seconds)) : "" });
  };
  return <section className="scene-media" aria-label="Clips">
    <MediaPlayer key={media.blobId} documentId={scene.documentId} blob={media} label={media.label} visible={visible}
      start={Number(params.t) || 0} onTime={setSeconds} onPlaying={stop} />
    <p className="scene-caption"><span>{clipCaption(media.label)}</span> <span className="muted">· {madeWith(media)}</span></p>
    {scene.media.length > 1 && <ClipStrip media={scene.media} selected={selected} choose={choose} />}
    <ClipDetails media={media} />
  </section>;
}

function ClipStrip({ media, selected, choose }: { media: SceneMedia[]; selected: number; choose(i: number): void }) {
  return <div className="scene-strip" role="group" aria-label={`Clip ${selected + 1} of ${media.length}`}>
    {media.map((m, i) => <button type="button" key={m.blobId + i} aria-pressed={i === selected} title={clipCaption(m.label)} onClick={() => choose(i)}>
      <span className="scene-n">{i + 1}</span><span className="scene-strip-t">{clipCaption(m.label)}</span>
    </button>)}
  </div>;
}

function ClipDetails({ media }: { media: SceneMedia }) {
  const s = media.source;
  const rows: [string, string | undefined][] = [["Project", s.project], ["Shot", s.shot], ["Renderer", s.renderer], ["Rendition", s.rendition], ["File", s.file]];
  return <MoreDetails label="Clip details" className="scene-clip-details">
    <dl className="survey-facts">
      {rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      <div><dt>Blob</dt><dd><Code value={media.blobId} /></dd></div>
      <div><dt>SHA-256</dt><dd><Code value={media.sha256} truncate="middle" /></dd></div>
    </dl>
  </MoreDetails>;
}

/** A site by its human name ("Middle East deployment"), code beside it. */
function SiteChip({ site }: { site: SceneEntity }) {
  const row = useRow("sites", site.id) as Site | null;
  const code = row?.code ?? site.code ?? "";
  const name = row ? siteName(row) : code;
  return <EntityChip type="site" id={site.id} label={name} sub={name !== code ? chipCode(code, 22) : undefined} title={`${name}${code && name !== code ? ` (${code})` : ""} · open site`} />;
}

function Linked({ scene, visible, params, setParams }: { scene: Scene; visible: boolean; params: Params; setParams: SetParams }) {
  const view: SurveyView = { rec: params.rec || undefined, lidar: params.lidar === "1", set: (p) => setParams(p) };
  const chips = scene.entities.filter((e) => isEntityType(e.type));
  return <>
    {chips.length > 0 && <Section title="Related records" id="scene-related" className="scene-related">
      <div className="scene-chips">{chips.map((e) => e.type === "site" ? <SiteChip key={e.id} site={e} />
        : isEntityType(e.type) && <EntityChip key={e.id} type={e.type} id={e.id} code />)}</div>
    </Section>}
    {scene.entities.filter((e) => e.type === "site").map((site) => <NativeSurvey key={site.id} site={site} visible={visible} view={view} />)}
  </>;
}
