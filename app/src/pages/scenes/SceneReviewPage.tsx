// Scenes (exodyne.scenes): the recorded ExoDyne simulation scenes. One page, one question — which scenes
// exist and what does each show? Left: the scenes as one-line rows (grouped by story when there's more
// than one), each with its clip count. Right: the selected scene — its player first, then the site's
// survey and vehicles, what the scene is about and the clip's details, each a collapsed section.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Clapperboard, Info } from "lucide-react";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import type { PageRef } from "../../omega";
import type { LayoutNode } from "../../platform/layout/types";
import { SectionList, titleOf } from "../../platform/sections";
import type { PageProps } from "../types";
import { EntityChip, EntityNav } from "../entity/parts";
import { useRow, type Site } from "../../omega/data";
import { siteName } from "../ops/board";
import { isEntityType } from "../entity/kinds";
import { Code, when } from "../../ui/human";
import { Badge, Empty, ErrorLine, FlowPage, Group, PageHeader, Row, Section } from "../../ui/flow";
import { useScenes, type Scene, type SceneEntity, type SceneMedia } from "./evidence";
import { MediaPlayer } from "./MediaPlayer";
import { NativeSurvey, type SurveyView } from "./NativeSurvey";
import { clipCaption, madeWith, sceneWords, shortTitle } from "./words";
import "../entity/entity.css";
import "./scenes.css";

type Params = Record<string, string | undefined>;
type SetParams = PageProps["setParams"];

const TIP = "Recorded ExoDyne simulation scenes and their clips. Scenes appear here once their recordings are uploaded.";

export default function SceneReviewPage(props: PageProps) {
  return (
    <FlowPage width="wide" className="scene-page">
      <PageHeader title="Scenes" icon={<Clapperboard />} tip={TIP} />
      <SignInGate skeleton={<GateSkeleton rows={6} />}>
        <Review {...props} />
      </SignInGate>
    </FlowPage>
  );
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
  // The tab names the scene itself, so its start isn't cut off behind a prefix (R4a-27).
  const title = scene ? shortTitle(scene) : "Scenes";
  useEffect(() => {
    setTitle(title);
  }, [title, setTitle]);
  const nav = useMemo(() => ({ open: (type: string, id: string) => open({ kind: "os.entity", params: { type, id } }), openUrl: () => {} }), [open]);
  const pick = (next: Scene) => setParams({ story: next.story.id, scene: next.id, clip: "", t: "", rec: "", lidar: "" });
  if (error) return <ErrorLine error={error} what="the scenes" onRetry={retry}>Couldn't load the scenes</ErrorLine>;
  if (!loaded) return <GateSkeleton rows={6} />;
  if (!scenes.length)
    return <Empty icon={Clapperboard}>No scenes yet{invalid > 0 && ` · ${invalid === 1 ? "1 scene couldn't be read" : `${invalid} scenes couldn't be read`}`}</Empty>;
  return (
    <EntityNav.Provider value={nav}>
      <div className="scene-cols">
        <SceneList all={scenes} selection={selection} pick={pick} invalid={invalid} more={more} />
        {scene && <SceneView key={scene.documentId} selection={selection} pick={pick} visible={visible} params={params} setParams={setParams} open={open} />}
      </div>
    </EntityNav.Provider>
  );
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

// No Sim mark anywhere (DESIGN §5): the page is about simulations, and a screen recording isn't real data either.
const clipWords = (n: number) => (n === 1 ? "clip" : "clips");

function SceneList({ all, selection, pick, invalid, more }: { all: Scene[]; selection: StorySelection; pick(s: Scene): void; invalid: number; more: boolean }) {
  const { stories, storyId, scene } = selection;
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const ref = useRef<HTMLElement>(null);
  // Keep the selected row in view inside the list only: never scroll the page (stacked, the list sits below the scene).
  useEffect(() => {
    const list = ref.current;
    const row = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !row || list.scrollHeight <= list.clientHeight) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight - list.clientHeight;
  }, [scene?.id]);
  const rows = (list: Scene[]) => (
    <ul className="f-rows">
      {list.map((s) => (
        <li key={s.documentId}>
          <Row
            title={shortTitle(s)}
            badge={<Badge count={s.media.length} plain tip={s.media.length ? `${s.media.length} recorded ${clipWords(s.media.length)}` : "No recorded clip yet"}>{clipWords(s.media.length)}</Badge>}
            hint={s.updatedAt ? `${shortTitle(s)} · updated ${when(s.updatedAt).abs}` : shortTitle(s)}
            selected={s.id === scene?.id && s.story.id === storyId}
            onOpen={() => pick(s)}
          />
        </li>
      ))}
    </ul>
  );
  return (
    <nav ref={ref} className="f-glist scene-list" aria-label="Scenes">
      {stories.length < 2
        ? rows(all)
        : stories.map((story) => {
            const list = all.filter((s) => s.story.id === story.id);
            const isOpen = story.id === storyId || !!opened[story.id];
            return (
              <Group key={story.id} label={story.title} count={list.length} open={isOpen} onOpenChange={(o) => setOpened((m) => ({ ...m, [story.id]: o }))}>
                {rows(list)}
              </Group>
            );
          })}
      {invalid > 0 && <p className="scene-list-note">{invalid === 1 ? "1 scene couldn't be read and isn't shown." : `${invalid} scenes couldn't be read and aren't shown.`}</p>}
      {more && <p className="scene-list-note">Only the newest 200 scenes are loaded.</p>}
    </nav>
  );
}

interface ViewProps {
  selection: StorySelection;
  pick(scene: Scene): void;
  visible: boolean;
  params: Params;
  setParams: SetParams;
  open: PageProps["open"];
}

function clipIndex(media: SceneMedia[], raw?: string): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= media.length ? n - 1 : 0;
}

/** The selected scene: title and step, the player, then collapsed sections. */
function SceneView({ selection, pick, visible, params, setParams, open }: ViewProps) {
  const { scene, index, storyScenes, missing } = selection;
  const words = sceneWords(scene);
  const media = scene.media[clipIndex(scene.media, params.clip)];
  const sites = scene.entities.filter((e) => e.type === "site");
  const prev = storyScenes[index - 1],
    next = storyScenes[index + 1];
  const view: SurveyView = { rec: params.rec || undefined, lidar: params.lidar === "1", set: (p) => setParams(p) };
  // A link that names a recording, or a scene whose only recordings are the survey's, opens the survey.
  const surveyOpen = !!params.rec || params.lidar === "1" || scene.media.length === 0;
  const ctx = useMemo(() => ({ params: definedOnly(params), record: { kind: "document", id: scene.documentId } }), [params, scene.documentId]);
  // The scene's sections in layout order (CONTRACT §6.3), under its own heading.
  const render: Record<string, (node: LayoutNode) => ReactNode> = {
    player: () => (media ? <Clips scene={scene} visible={visible} params={params} setParams={setParams} /> : <NoClip scene={scene} words={words} open={open} />),
    related: () => <Related scene={scene} />,
    vehicles: (node) =>
      sites.length > 0 && (
        <Section title={titleOf(node, "Vehicles & survey data")} defaultOpen={surveyOpen} level={3} className="scene-sec">
          {sites.map((site) => (
            <NativeSurvey key={site.id} site={site} visible={visible} view={view} embedded />
          ))}
        </Section>
      ),
    about: (node) => (
      <Section title={titleOf(node, "About this scene")} defaultOpen={false} level={3} className="scene-sec">
        {words.lede && <p className="scene-lede">{words.lede}</p>}
        <dl className="survey-facts">
          <div>
            <dt>Document</dt>
            <dd>
              <Code value={scene.documentId} />
            </dd>
          </div>
          <div>
            <dt>Scene id</dt>
            <dd>
              <Code value={scene.id} noCopy />
            </dd>
          </div>
          {scene.story.source && (
            <div>
              <dt>Story source</dt>
              <dd>{scene.story.source}</dd>
            </div>
          )}
        </dl>
      </Section>
    ),
    clip: (node) =>
      media && (
        <Section title={titleOf(node, "Clip details")} defaultOpen={false} level={3} className="scene-sec">
          <ClipDetails media={media} />
        </Section>
      ),
  };
  return (
    <article className="scene-view" aria-labelledby="scene-title">
      {missing && (
        <p className="scene-notice" role="status">
          <Info size={14} aria-hidden /> That story isn't available, so the first story is shown.
        </p>
      )}
      <header className="scene-head">
        <h2 id="scene-title" className="scene-title" title={scene.updatedAt ? `Updated ${when(scene.updatedAt).abs}` : undefined}>
          {words.title}
        </h2>
        <span className="scene-step">
          <span className="scene-pos">
            Scene {index + 1} of {storyScenes.length}
          </span>
          {prev && (
            <button type="button" className="btn ghost icon" aria-label={`Previous scene: ${shortTitle(prev)}`} title={shortTitle(prev)} onClick={() => pick(prev)}>
              <ChevronLeft size={15} aria-hidden />
            </button>
          )}
          {next && (
            <button type="button" className="btn ghost icon" aria-label={`Next scene: ${shortTitle(next)}`} title={shortTitle(next)} onClick={() => pick(next)}>
              <ChevronRight size={15} aria-hidden />
            </button>
          )}
        </span>
      </header>
      <SectionList address="page:exodyne.scenes" render={render} ctx={ctx} />
    </article>
  );
}

const definedOnly = (p: Params): Record<string, string> => Object.fromEntries(Object.entries(p).filter((e): e is [string, string] => e[1] !== undefined));

/** A scene without a clip: one line; a site's scene says nothing (its survey runs are right below). */
function NoClip({ scene, words, open }: { scene: Scene; words: ReturnType<typeof sceneWords>; open: PageProps["open"] }) {
  const survey = scene.entities.some((e) => e.type === "site");
  if (survey) return null;
  const action =
    words.related ? (
      <button type="button" className="btn" onClick={() => open(words.related!.page as PageRef)}>
        {words.related.label} <ArrowRight size={14} aria-hidden />
      </button>
    ) : undefined;
  return (
    <Empty icon={Clapperboard} action={action} className="scene-noclip">
      This scene has no recorded clip yet.
    </Empty>
  );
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
  return (
    <section className="scene-media" aria-label="Clips">
      <MediaPlayer key={media.blobId} documentId={scene.documentId} blob={media} label={media.label} visible={visible} start={Number(params.t) || 0} onTime={setSeconds} onPlaying={stop} />
      <p className="scene-caption">
        <span>{clipCaption(media.label)}</span> <span className="muted">· {madeWith(media)}</span>
      </p>
      {scene.media.length > 1 && <ClipStrip media={scene.media} selected={selected} choose={choose} />}
    </section>
  );
}

function ClipStrip({ media, selected, choose }: { media: SceneMedia[]; selected: number; choose(i: number): void }) {
  return (
    <div className="scene-strip" role="group" aria-label={`Clip ${selected + 1} of ${media.length}`}>
      {media.map((m, i) => (
        <button type="button" key={m.blobId + i} aria-pressed={i === selected} title={clipCaption(m.label)} onClick={() => choose(i)}>
          <span className="scene-n">{i + 1}</span>
          <span className="scene-strip-t">{clipCaption(m.label)}</span>
        </button>
      ))}
    </div>
  );
}

function ClipDetails({ media }: { media: SceneMedia }) {
  const s = media.source;
  const rows: [string, string | undefined][] = [
    ["Project", s.project],
    ["Shot", s.shot],
    ["Renderer", s.renderer],
    ["Rendition", s.rendition],
    ["File", s.file],
  ];
  return (
    <dl className="survey-facts">
      {rows
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      <div>
        <dt>Blob</dt>
        <dd>
          <Code value={media.blobId} />
        </dd>
      </div>
      <div>
        <dt>SHA-256</dt>
        <dd>
          <Code value={media.sha256} truncate="middle" />
        </dd>
      </div>
    </dl>
  );
}

/** A site by its human name ("Middle East deployment"), code beside it. */
function SiteChip({ site }: { site: SceneEntity }) {
  const row = useRow("sites", site.id) as Site | null;
  const code = row?.code ?? site.code ?? "";
  const name = row ? siteName(row) : code;
  return <EntityChip type="site" id={site.id} label={name} title={`${name}${code && name !== code ? ` (${code})` : ""} · open site`} />;
}

/** The records the scene shows, as one quiet line of chips. */
function Related({ scene }: { scene: Scene }) {
  const chips = scene.entities.filter((e) => isEntityType(e.type));
  if (!chips.length) return null;
  return (
    <div className="scene-related" role="region" aria-label="Related records">
      <span className="scene-related-label">Shows</span>
      {chips.map((e) => (e.type === "site" ? <SiteChip key={e.id} site={e} /> : isEntityType(e.type) && <EntityChip key={e.id} type={e.type} id={e.id} code />))}
    </div>
  );
}
