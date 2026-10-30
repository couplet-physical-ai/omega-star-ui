// os.entity: one Omega Star record (params {type, id}). Mirrored types render from the mirror
// on the first frame; serials (and rows that left the mirror) come from a cached GET.
// The frame (header, lede, facts, next step, activity) is shared; each type adds its sections
// (sections/<type>.tsx). A link always lands at the top (pinTop.ts), never mid-page.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { type Row } from "../../omega/data";
import { ReplayRoot } from "../../omega/replay/ReplayRoot";
import { useAsOf, useStatusAt, useUnitStateAt } from "../../omega/replay/context";
import { releaseBootParams, replayParamsFor, type ReplayParams } from "../../omega/replay/params";
import { isLinkable, useTuesdayLinks, useTuesdayStatus } from "../../omega/tuesday";
import { openOutside } from "../../shell/external";
import { copyViewLink } from "../../shell/share";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import { Lifetime } from "../../ui/flow";
import { ErrorNote, Facts, looksLikeCode } from "../../ui/human";
import type { PageProps } from "../types";
import type { Tab } from "../../omega";
import { TuesdayPanel, tuesdayBadges, type Form as TuesdayForm } from "../tuesday/TuesdayPanel";
import { tabTitleFor } from "../../shell/tabTitle";
import { NativeSurvey } from "../scenes/NativeSurvey";
import { Activity } from "./Activity";
import { longText } from "./fields";
import { DeletedRecord } from "./records/Deleted";
import { recordFacts } from "./frame/facts";
import { Header, kindInText } from "./frame/Header";
import { NowLine } from "./frame/Now";
import { ReplayLine, replayTime } from "./frame/ReplayLine";
import { ReplayStock } from "./frame/ReplayStock";
import { revealInPage } from "./frame/scroll";
import { recordCode, recordTitle, titleContext } from "./frame/title";
import { ENTITIES, ENTITY_TYPES, isEntityType, type EntityType } from "./kinds";
import type { LayoutNode } from "../../platform/layout/types";
import { SectionList, titleOf, wrapBand } from "../../platform/sections";
import { Finder } from "./Finder";
import { noteRecent } from "./recent";
import { openFromPage } from "./open";
import { EntityNav, FoldContext, Section, useEntityNav } from "./parts";
import { componentWords } from "./serial/words";
import { emsUrlOf } from "./ems";
import { LifecycleRail } from "./LifecycleRail";
import { usePinTop } from "./pinTop";
import { TYPE_MODULES } from "./sections";
import { TrailProvider, useMilestones } from "./trail";
import { useEntity } from "./useEntity";
import "./entity.css";

/**
 * The tab's view state a link captures: `more=1` (More details open), `focus=audit:<seq>` (the
 * Activity row ChangeWatch opened), `section=<id>` (scroll target, e.g. on-hand, built-into), plus
 * whatever a type's sections keep (part `rev`).
 */
interface ViewState {
  params: Record<string, string>;
  setParams(p: Record<string, string>): void;
  copyLink(): void;
  /** Leave ?asOf / ?replay / ?present: the same tab shows today. */
  backToNow(): void;
}

/** Every replay key, emptied: the tab's params then ask for today. */
const NOW: Record<string, string> = Object.fromEntries(
  ["asOf", "asof", "replay", "present", "from", "to", "speed", "steps", "dwell", "autoplay", "focus", "theme", "scale", "tag", "tz"].map((k) => [k, ""]),
);

export default function EntityPage(props: PageProps) {
  // params.at (old #timeline links) is ignored: opening a record never scrolls it.
  const params = useMemo(() => props.tab.page.params ?? {}, [props.tab.page.params]);
  const { type, id } = params;
  const { open, setParams } = props;
  const spaceId = props.space.id;
  const nav = useMemo(
    () => ({
      open: (t: EntityType, i: string) => void openFromPage(spaceId, t, i, open),
      // Other apps (the site EMS, Tuesday, a map) open outside Omega Star.
      openUrl: (url: string) => openOutside(url),
      openUnit: (serialId: string) => open({ kind: "deploy.unit", params: { serial: serialId } }),
      openTransit: (shipment: string) => open({ kind: "deploy.transit", params: { shipment } }),
      openPage: open,
    }),
    [open, spaceId],
  );
  const tabRef = useRef<Tab>(props.tab);
  tabRef.current = props.tab;
  const copyLink = useCallback(() => void copyViewLink({ page: tabRef.current.page }), []);
  const backToNow = useCallback(() => {
    releaseBootParams();
    setParams(NOW);
  }, [setParams]);
  const view = useMemo<ViewState>(() => ({ params, setParams, copyLink, backToNow }), [params, setParams, copyLink, backToNow]);
  const valid = isEntityType(type) && !!id;
  // ?asOf / ?replay / ?present (omega/replay): a serial rendered as of an instant, read-only. The URL's own
  // instant belongs only to the tab it opened.
  const tabId = props.tab.id;
  const replay = useMemo(() => (valid && type === "serial" ? replayParamsFor(type, id, params, tabId) : null), [valid, type, id, params, tabId]);
  const scroller = useRef<HTMLDivElement>(null);
  usePinTop(props.tab.id, props.visible, scroller);
  const setFind = useCallback((p: { q?: string; kind?: string }) => setParams({ q: p.q ?? "", kind: p.kind ?? "" }), [setParams]);
  // No record yet: the tab says what it is for, never "Record".
  const { setTitle, tab } = props;
  useEffect(() => {
    if (!valid && tab.title !== "Find a record") setTitle("Find a record");
  }, [valid, tab.title, setTitle]);
  return (
    <div className="page ent-page" ref={scroller}>
      <EntityNav.Provider value={nav}>
        <SignInGate skeleton={<div className="page-pad"><GateSkeleton rows={10} /></div>}>
          {valid ? (
            <EntityView key={`${type}:${id}`} type={type} id={id} setTitle={props.setTitle} title={props.tab.title} replay={replay} visible={props.visible} view={view} />
          ) : (
            <Finder pick={(t, i) => setParams({ type: t, id: i, q: "", kind: "" })} q={params.q} kind={params.kind} setFind={setFind} badType={type && !isEntityType(type) ? type : undefined} />
          )}
        </SignInGate>
      </EntityNav.Provider>
    </div>
  );
}

interface ViewProps {
  type: EntityType;
  id: string;
  title: string;
  setTitle(t: string): void;
  replay?: ReplayParams | null;
  visible: boolean;
  view: ViewState;
}

function EntityView(props: ViewProps) {
  // Retry remounts the view: a failed GET is never cached, so the new mount asks again.
  const [attempt, setAttempt] = useState(0);
  return <EntityViewOnce key={attempt} {...props} retry={() => setAttempt((n) => n + 1)} />;
}

function EntityViewOnce({ type, id, title, setTitle, replay, visible, view, retry }: ViewProps & { retry(): void }) {
  const e = useEntity(type, id);
  const head = useHead(type, e.row);
  // The tab reads like the page: the human title, never the code; a record that's gone says so.
  const missing = !e.row && !e.loading && e.error?.status === 404;
  const status = !e.row && !e.loading && !missing ? e.error?.status : undefined;
  const failed = !e.row && !e.loading && !!e.error && !missing;
  const lost = failed ? (bad(status) ? `${capital(kindInText(type))} not found` : `Couldn't load ${kindInText(type)}`) : "";
  const base = (e.row && head.title ? tabWords(type, e.row, head.title) : head.title) || (missing ? `Missing ${kindInText(type)}` : lost);
  // A replayed tab says so, so it is never mistaken for today.
  const tabTitle = base && replay && (replay.asOf || replay.replay) ? `${base} · ${replay.asOf && !replay.replay ? `as of ${replayTime(replay.asOf)}` : "replay"}` : base;
  useEffect(() => {
    if (tabTitle && tabTitle !== title) setTitle(tabTitle);
  }, [tabTitle, title, setTitle]);
  useEffect(() => {
    if (head.title && visible && !replay) noteRecent({ type, id, title: head.title, code: head.code });
  }, [type, id, head.title, head.code, visible, replay]);
  if (e.row && type === "serial" && replay) {
    return (
      <ReplayRoot serialId={id} params={replay} active={visible}>
        <EntityBody type={type} id={id} row={e.row} view={view} replaying />
      </ReplayRoot>
    );
  }
  if (e.row && type === "serial") {
    return (
      <TrailProvider serialId={id}>
        <EntityBody type={type} id={id} row={e.row} view={view} />
      </TrailProvider>
    );
  }
  if (e.row) return <EntityBody type={type} id={id} row={e.row} visible={visible} view={view} />;
  if (e.loading) return <div className="page-pad"><GateSkeleton rows={10} /></div>;
  const gone = e.error?.status === 404;
  const what = kindInText(type);
  return (
    <div className="page-pad ent-pad ent-missing">
      {gone ? (
        // Who deleted it, when and why, and its last saved version (or "We can't find this …").
        <DeletedRecord type={type} id={id} mod={TYPE_MODULES[type] as never} />
      ) : bad(e.error?.status) ? (
        // The server refused the address itself (a malformed id): no retry, find the record instead.
        <BadAddress what={what} detail={e.error ? `${e.error.status ?? ""} ${e.error.message}`.trim() : undefined} />
      ) : (
        <ErrorNote
          title={`Couldn't load this ${what}`}
          detail={e.error ? `${e.error.status ?? ""} ${e.error.message}`.trim() : undefined}
          action={<button type="button" className="btn" onClick={retry}>Try again</button>}
        >
          The server didn't answer. Check your connection and try again.
        </ErrorNote>
      )}
      {/* A removed record still has its history: what happened to it, and who removed it. */}
      {gone && <Activity type={type} id={id} label="" self={`This ${what}`} scope="own" focus={view.params.focus} defaultOpen />}
    </div>
  );
}

/**
 * Title + code for the header and the tab, with the serial number for unit-scoped records. The chip's code
 * drops when it only repeats the title (a person's name, a document's raw title); `rawCode` keeps it.
 */
function useHead(type: EntityType, row: Row | null) {
  const serialId = row && type !== "serial" ? ((row as { serial_id?: string | null }).serial_id ?? null) : null;
  const serial = useEntity<{ serial_no?: string }>("serial", serialId);
  if (!row) return { title: "", code: null, rawCode: null };
  const mod = TYPE_MODULES[type];
  const title = recordTitle(type, row, mod, titleContext(type, row, serial.row?.serial_no));
  const rawCode = recordCode(type, row);
  const r = row as { title?: unknown; name?: unknown };
  const code = rawCode && (rawCode === title || rawCode === r.title || rawCode === r.name) ? null : rawCode;
  return { title, code, rawCode };
}

/** The tab's words: the page's title, unless that is a bare code the shell's tabTitleFor can name. */
function tabWords(type: EntityType, row: Row, title: string): string {
  if (!looksLikeCode(title)) return title;
  const t = tabTitleFor(type, row as unknown as Record<string, unknown>).title;
  return t && !looksLikeCode(t) ? t : title;
}

/** A serial shows where the unit stands (Operating, Commissioning, else its status) and whether EMS reads it. */
function useShownStatus(type: EntityType, id: string, status: string | null) {
  const serial = type === "serial";
  const unit = useUnitStateAt(serial ? id : null, serial ? status : null);
  return serial ? { status: unit.state ?? status, online: unit.online } : { status, online: false };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** A 4xx other than 404: the address itself is wrong (a malformed id), so retrying won't help. */
const bad = (status: number | undefined) => typeof status === "number" && status >= 400 && status < 500 && status !== 404 && status !== 401 && status !== 403;

function BadAddress({ what, detail }: { what: string; detail?: string }) {
  const nav = useEntityNav();
  return (
    <ErrorNote
      title="This link isn't a valid record address"
      detail={detail}
      action={<button type="button" className="btn" onClick={() => nav.openPage?.({ kind: "os.entity", params: {} })}>Find a record</button>}
    >
      {`The ${what} id in it is incomplete or mistyped. Search for the ${what} by its name or code instead.`}
    </ErrorNote>
  );
}

/** Hash-named codes read short in sentences: "SIM-BOS-368aa53…0d8-0". */
const shortHashes = (code: string) => code.replace(/([0-9a-f]{7})[0-9a-f]{12,}([0-9a-f]{3})/gi, "$1…$2");

/** `params.section`: scroll that section into view once it has rendered (links still land at the top otherwise). */
function useSectionScroll(section: string | undefined, root: RefObject<HTMLElement | null>) {
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!section || done.current === section) return;
    let tries = 0;
    const t = window.setInterval(() => {
      const el = root.current?.querySelector<HTMLElement>(`[data-section="${CSS.escape(section)}"]`);
      if (el || ++tries > 20) window.clearInterval(t);
      if (!el) return;
      done.current = section;
      revealInPage(el, "top");
      el.classList.add("is-target");
      window.setTimeout(() => el.classList.remove("is-target"), 2400);
    }, 150);
    return () => window.clearInterval(t);
  }, [section, root]);
}

type Step = NonNullable<ReturnType<NonNullable<(typeof TYPE_MODULES)[EntityType]["nextStep"]>>>;

/** "Needs a decision." → "Needs a decision": the Now line is one sentence without its full stop. */
const sentence = (s: string) => s.replace(/\.\s*$/, "");

/** The serial's journey page from its record (⋯ › Open journey), for a top-level unit. */
const journeyOf = (type: EntityType, row: Row) =>
  type === "serial" && !componentWords((row as { serial_no?: string }).serial_no) ? [{ label: "Open journey", page: { kind: "mfg.journey", params: { serial: (row as { id: string }).id } } }] : [];

/**
 * The record page (DESIGN §3c): header → lifetime → Now → collapsed sections (Details · History · the type's
 * Inside and own sections · Links). Replay / present open every section and keep the serial's cards in
 * `.ent-main` (present mode orders those).
 */
function EntityBody({ type, id, row, visible = false, view, replaying = false }: { type: EntityType; id: string; row: Row; visible?: boolean; view: ViewState; replaying?: boolean }) {
  const mod = TYPE_MODULES[type];
  const Sections = mod.Sections;
  const Callouts = mod.Callouts;
  const activity = mod.activity ?? "full";
  const root = useRef<HTMLDivElement>(null);
  useSectionScroll(view.params.section, root);
  // A module that renders its own text (fault, NCR, document) hides `description`; the frame then doesn't repeat it.
  const text = mod.hiddenFields?.includes("description") ? "" : longText(row);
  const head = useHead(type, row);
  // Replay: the status then; today's fields, Tuesday and activity can't be rebuilt, so they hide.
  const asOf = !!useAsOf(type === "serial" ? id : null);
  const own = ENTITIES[type].status(row as Row & Record<string, unknown>);
  const at = useStatusAt(id, own, (row as { created_at?: string }).created_at);
  const shown = useShownStatus(type, id, at);
  const facts = useMemo(() => recordFacts(type, row, mod), [type, row, mod]);
  const milestones = useMilestones(type === "serial" ? id : null);
  const lede = mod.lede?.(row, milestones) ?? null;
  const next = mod.nextStep?.(row) ?? null;
  const life = type === "serial" ? null : (mod.life?.(row) ?? null);
  const p = view.params;
  const sectionView = useMemo(() => ({ params: view.params, setParams: view.setParams }), [view.params, view.setParams]);
  const fold = useMemo(() => ({ openAll: replaying, target: p.section || (p.focus ? "activity" : p.tuesday ? "tuesday" : null) }), [replaying, p.section, p.focus, p.tuesday]);
  // The serial's stepper sits under the header; under ReplayRoot it is a card of the main column (railInMain).
  const rail = type === "serial" ? <LifecycleRail serialId={id} status={at} /> : null;
  const ctx = useMemo(() => ({ entity: type, record: { kind: type, id }, params: p }), [type, id, p]);
  const typeSections = (node: LayoutNode) => (Sections && node.id === typeSectionId(type) ? <Sections row={row} view={sectionView} /> : null);
  // Sections in layout order (CONTRACT §6.3); the type's own carry `when: {entity}`, the rest share `.ent-main`.
  const render: Record<string, (node: LayoutNode) => ReactNode> = {
    header: () => (
      <Header
        type={type} id={id} row={row} title={head.title} code={head.rawCode} status={shown.status} online={shown.online}
        ems={emsUrlOf(type, row)} copyLink={view.copyLink} past={asOf} step={next} extra={journeyOf(type, row)} tip={mod.tip}
      />
    ),
    lifecycle: () => (
      <>
        {rail}
        {life && <Lifetime className="ent-life" stages={life.stages} current={life.current} label={`Life of ${head.title || kindInText(type)}`} />}
      </>
    ),
    now: () => (
      <>
        {asOf && <ReplayLine serialId={id} asOf={p.asOf ?? p.asof} onBack={view.backToNow} />}
        {!asOf && <NowFor type={type} row={row} next={next} lede={lede} />}
        {!asOf && Callouts && <Callouts row={row} />}
      </>
    ),
    details: (node) =>
      asOf ? (
        <ReplayStock serialId={id} />
      ) : (
        <Section title={titleOf(node, "Details")} id="details" defaultOpen={p.more === "1"}>
          <Facts facts={facts} entity={type} open={p.more === "1"} onOpenChange={(o) => view.setParams({ more: o ? "1" : "" })} />
          {text && <p className="ent-desc">{text}</p>}
        </Section>
      ),
    activity: (node) =>
      !asOf && activity && <Activity title={titleOf(node, "History")} type={type} id={id} label={head.title || shortHashes(head.rawCode ?? "")} self={`This ${kindInText(type)}`} names={[head.rawCode]} focus={p.focus} scope={activity} />,
    ...Object.fromEntries(ENTITY_TYPES.map((t) => [typeSectionId(t), typeSections])),
    survey: (node) =>
      type === "site" && (
        <Section title={titleOf(node, "Survey")} id="survey" className="ent-survey">
          <NativeSurvey site={{ type: "site", id, code: head.rawCode ?? "" }} visible={visible} embedded />
        </Section>
      ),
    links: (node) => !asOf && isLinkable(type) && <TuesdayFor title={titleOf(node, "Links")} kind={type} id={id} label={[head.title, head.code].filter(Boolean).join(" · ")} view={view} />,
  };
  return (
    <FoldContext.Provider value={fold}>
      <div className="page-pad ent-pad" ref={root} data-type={type}>
        <SectionList address="page:os.entity" render={render} ctx={ctx} bands={BANDS} arrange={replaying ? railInMain : undefined} />
      </div>
    </FoldContext.Provider>
  );
}

/** A type's own sections on the record page: `type-<kind>`, kebab-cased (`type-work-order`). */
export const typeSectionId = (t: EntityType) => `type-${t.replace(/_/g, "-")}`;

const BANDS = { main: wrapBand("ent-main") };

/** Replay and present mode keep the serial's stepper as the first card of `.ent-main` (present orders those). */
export function railInMain(nodes: LayoutNode[]): LayoutNode[] {
  const rail = nodes.find((n) => n.id === "lifecycle");
  const rest = nodes.filter((n) => n !== rail);
  const at = rest.findIndex((n) => n.props?.band === "main");
  if (!rail || at < 0) return nodes;
  return [...rest.slice(0, at), { ...rail, props: { ...rail.props, band: "main" } }, ...rest.slice(at)];
}

/** The Now line: the type's own (a component when it needs hooks), else its next step in one sentence. */
function NowFor({ type, row, next, lede }: { type: EntityType; row: Row; next: Step | null; lede: string | null }) {
  const mod = TYPE_MODULES[type];
  if (mod.Now) {
    const Now = mod.Now;
    return <Now row={row} />;
  }
  const spec = mod.now?.(row) ?? (next ? { text: sentence(next.label), tip: next.detail ?? null } : null);
  return spec ? <NowLine {...spec} tip={spec.tip ?? lede} /> : null;
}

/**
 * Links: the Tuesday tasks linked to this record (a site rolls up its members'), with New task / Link existing when
 * Omega Star acts as you. Absent when nothing is linked and you can't link (nothing to say). `params.tuesday`
 * (create | link) keeps the open form in the link, so sharing it reopens the form.
 */
function TuesdayFor({ title, kind, id, label, view }: { title: string; kind: EntityType; id: string; label: string; view: ViewState }) {
  const tu = useTuesdayStatus();
  const links = useTuesdayLinks(kind, id);
  const t = view.params.tuesday;
  const form: TuesdayForm = t === "create" || t === "link" ? t : null;
  const onForm = (f: TuesdayForm) => view.setParams({ tuesday: f ?? "" });
  const n = links.links.length;
  if (!isLinkable(kind) || (!n && !tu.canWrite)) return null;
  return (
    <Section title={title} id="tuesday" count={n || undefined} badges={tuesdayBadges(links.links)} className="ent-links">
      <TuesdayPanel kind={kind} id={id} label={label} form={form} onForm={onForm} />
    </Section>
  );
}
