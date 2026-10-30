// Deployment › Timeline (deploy.timeline). One question: when does each site install and go live, and is
// anything late? The strip counts units (not records) by stage: Installed → Commissioned → Enrolled → Online,
// and filters what's below. Stages view: one collapsed group per site (its own small lifetime, then its
// events and Tuesday plans, one line each; late or odd sites open themselves). Calendar view: sites as lanes,
// recorded facts solid, Tuesday plans hollow. People plan, reschedule and remove milestones (Tuesday items
// tracking a site) when the server allows Tuesday writes.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { CalendarPlus, CalendarRange, ClipboardCheck, Diamond, LocateFixed, Radio, Wrench, type LucideIcon } from "lucide-react";
import type { PageProps } from "../types";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { openOutside } from "../../shell/external";
import { data, mirror, uuidv7, type Person as PersonRow, type Site } from "../../omega/data";
import { useOpsInput, useTuesdayStatus } from "../ops/data";
import { tuesdayPatch, type OpenTarget, type WriteReq } from "../ops/board";
import { tuesdayWritable, type SiteItem } from "../ops/tuesday";
import { InlineConfirm, Problem, Segmented, Tip } from "../../ui/human";
import { Badge, Empty, FlowPage, Group, Groups, Lifetime, PageHeader, Row, Sim, StageStrip, StatusBadge, stageParam, type Mix } from "../../ui/flow";
import { useOpenMap } from "../../ui/flow/util";
import { useFleet, type SiteUnits } from "../../omega/fleet";
import { SiteStageBadge } from "./SiteStage";
import { siteIsSim, siteName, siteScenario } from "./siteName";
import { useSerialNos } from "./useSerialNos";
import { TabChrome } from "../../platform/customize";
import { useTabs } from "../../platform/layout/hooks";
import { SectionList } from "../../platform/sections/SectionList";
import {
  DAY,
  UNIT_STAGES,
  buildMarks,
  clusterMarks,
  defaultZoom,
  eventGroups,
  fmtDay,
  layoutRow,
  localDay,
  parseDay,
  scaleFor,
  shortDay,
  shortRange,
  siteAttention,
  siteLife,
  siteRows,
  siteStages,
  stageTotals,
  stageUnits,
  timeWindow,
  unitRows,
  unitStageOf,
  ZOOMS,
  type EventGroup,
  type Mark,
  type MarkType,
  type Scale,
  type SiteRow,
  type SiteStages,
  type UnitRow,
  type UnitStage,
  type Zoom,
} from "./timeline";
import "./TimelinePage.css";

const LANE = 26;
const ZOOM_LABEL: Record<Zoom, string> = { week: "Week", month: "Month", quarter: "Quarter" };
const zoomOf = (z: string | undefined): Zoom | null => (ZOOMS.includes(z as Zoom) ? (z as Zoom) : null);
type View = "stages" | "calendar";
const viewOf = (v: string | undefined): View => (v === "calendar" ? "calendar" : "stages");
const PAGE = "page:deploy.timeline";
/** The view tabs (ids = the `view` param; Stages is its empty default), arranged by the layout. */
const TABS_AT = `${PAGE}/section:view`;
const TABS: readonly { id: View; title: string }[] = [
  { id: "stages", title: "Stages" },
  { id: "calendar", title: "Calendar" },
];
type Tab = (typeof TABS)[number];
const shownView = (want: View, tabs: readonly Tab[]): View => (tabs.length === 0 || tabs.some((t) => t.id === want) ? want : tabs[0].id);
const KINDS: MarkType[] = ["install", "commissioning", "ems", "planned"];
export const KIND_ICON: Record<MarkType, LucideIcon> = { install: Wrench, commissioning: ClipboardCheck, ems: Radio, planned: Diamond };
const KIND_WORD: Record<MarkType, string> = { install: "Installed", commissioning: "Commissioning", ems: "Enrolled", planned: "Planned" };
const KIND_STAGE: Partial<Record<MarkType, UnitStage>> = { install: "deploy", commissioning: "commission", ems: "ems" };
const TIP = "When each site installs, commissions and goes live, and which planned milestones are late. Units count once, however many records they have; plans come from Tuesday.";

/** A record opens in Omega Star; a Tuesday item is another Exowatt app, so it opens outside. */
export function openMark(target: OpenTarget | null, open: PageProps["open"]): void {
  if (!target) return;
  if (target.kind === "app") {
    const url = (target.params as { url?: string } | undefined)?.url;
    if (url) openOutside(url);
    return;
  }
  open(target as Parameters<PageProps["open"]>[0]);
}

export default function TimelinePage({ tab, setParams, setTitle, open }: PageProps) {
  const p = tab.page.params ?? {};
  const tabs = useTabs(TABS_AT, TABS);
  const view = shownView(viewOf(p.view), tabs);
  const [auto, setAuto] = useState<Zoom>("month");
  const zoom = zoomOf(p.zoom) ?? auto;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setTitle?.("Timeline");
  }, []);
  return (
    <SignInGate
      skeleton={
        <FlowPage>
          <PageHeader title="Timeline" icon={<CalendarRange />} />
          <GateSkeleton rows={8} />
        </FlowPage>
      }
    >
      <Body view={view} tabs={tabs} zoom={zoom} onAuto={setAuto} params={p} setParams={setParams} open={open} scroller={scroller} />
    </SignInGate>
  );
}

interface BodyProps {
  view: View;
  tabs: readonly Tab[];
  zoom: Zoom;
  onAuto(z: Zoom): void;
  params: Record<string, string>;
  setParams(p: Record<string, string>): void;
  open: PageProps["open"];
  scroller: React.RefObject<HTMLDivElement | null>;
}

/** Sites with something recorded or planned first, then by name. */
function ordered(rows: SiteRow[]): SiteRow[] {
  return [...rows].sort((a, b) => Number(b.marks.length > 0) - Number(a.marks.length > 0) || siteName(a.site).localeCompare(siteName(b.site)));
}

function Body({ view, tabs, zoom, onAuto, params: p, setParams, open, scroller }: BodyProps) {
  const input = useOpsInput();
  const gate = useOsGate();
  const tuesday = useTuesdayStatus(true);
  const writable = tuesdayWritable(tuesday);
  const today = localDay();
  const serials = useSerialNos();
  const fleet = useFleet();
  const built = useMemo(() => buildMarks(input, today, serials), [input, today, serials]);
  const rows = useMemo(() => ordered(siteRows(input.sites, built.marks)), [input.sites, built.marks]);
  // Online now is the Dashboard's number (omega/fleet), counted where each unit is installed.
  const stages = useMemo(() => siteStages(rows, today, (id) => fleet.bySite.get(id)?.online ?? 0), [rows, today, fleet.bySite]);
  const totals = useMemo(() => stageTotals(stages), [stages]);
  const auto = useMemo(() => defaultZoom(built.marks, today), [built.marks, today]);
  useEffect(() => {
    onAuto(auto);
  }, [auto]);
  const people = useMemo(() => new Map(input.people.map((x) => [x.email.toLowerCase(), x])), [input.people]);
  const [planning, setPlanning] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [rawStage] = stageParam(p, setParams);
  const stage = unitStageOf(rawStage, p.kind);
  const setStage = (v: string | null) => setParams({ stage: v ?? "", kind: "" });
  const onlyPlans = p.kind === "planned";
  const me = gate.status.account?.email ?? null;
  const plan = (siteId: string | null) => (setSaved(null), setPlanning(siteId ?? rows[0]?.site.id ?? null));

  // Simulated sites: one Sim badge when every site with activity is made up, else a flask on each made-up site.
  const active = rows.filter((r) => r.marks.length > 0);
  const simSites = active.filter((r) => siteIsSim(r.site));
  const allSim = active.length > 0 && simSites.length === active.length;
  const mixed = simSites.length > 0 && !allSim;
  const shown = stage ? stages.filter((s) => stageUnits(s, stage) > 0) : stages;
  const shownIds = new Set(shown.map((s) => s.site.id));

  const header = (
    <PageHeader
      title="Timeline"
      icon={<CalendarRange />}
      sim={allSim ? (siteScenario(simSites[0].site) ?? true) : false}
      badges={totals.late > 0 ? <Badge tone="warn" count={totals.late} tip="Planned milestones past their due date">late</Badge> : null}
      tip={TIP}
      actions={
        <>
          <Segmented
            size="sm"
            label="View"
            value={view}
            onChange={(v) => setParams({ view: v === "stages" ? "" : v })}
            options={tabs.map((t) => ({ value: t.id, label: tabLabel(t) }))}
          />
          {writable && (
            <button type="button" className="btn" onClick={() => plan(p.site || null)}>
              <CalendarPlus size={14} aria-hidden /> Plan
            </button>
          )}
        </>
      }
    />
  );

  if (!rows.length)
    return (
      <FlowPage>
        {header}
        <Empty>No sites yet</Empty>
      </FlowPage>
    );
  return (
    <FlowPage width={view === "calendar" ? "wide" : "normal"} className="tl">
      {header}
      <StageStrip
        label="Unit stages"
        noun="unit"
        value={onlyPlans ? null : stage}
        onSelect={setStage}
        stages={UNIT_STAGES.map((s) => ({
          key: s.key,
          label: s.label,
          count: totals[s.key],
          hint: s.hint,
          ...(s.key === "deploy" && totals.future ? { attention: totals.future, attentionLabel: "future date", attentionTone: "warn" as const } : {}),
        }))}
        tools={
          view === "calendar" ? (
            <>
              <Segmented size="sm" label="Zoom" value={zoom} onChange={(z) => setParams({ zoom: z })} options={ZOOMS.map((z) => ({ value: z, label: ZOOM_LABEL[z] }))} />
              <button type="button" className="btn ghost" title="Scroll to today (T)" onClick={() => scroller.current?.dispatchEvent(new CustomEvent("tl-today", { detail: { flash: true } }))}>
                <LocateFixed size={14} aria-hidden /> Today
              </button>
            </>
          ) : onlyPlans ? (
            <button type="button" className="btn ghost" onClick={() => setParams({ kind: "" })}>
              Only plans · show all
            </button>
          ) : undefined
        }
      />
      {saved && (
        <p className="tl-saved" role="status">
          {saved}
        </p>
      )}
      {planning && writable && (
        <PlanForm sites={rows.map((r) => r.site)} siteId={planning} me={me} people={input.people} onDone={(msg) => (setPlanning(null), msg && setSaved(msg))} />
      )}
      <SectionList
        address={PAGE}
        render={{
          view: () =>
            view === "stages" ? (
              <SiteGroups
                stages={shown}
                rows={rows}
                undated={built.undated}
                stage={stage}
                onlyPlans={onlyPlans}
                focus={p.site ?? ""}
                today={today}
                writable={writable}
                people={people}
                mixed={mixed}
                fleet={fleet.bySite}
                onPlan={plan}
                onOpen={(m) => openMark(m.open, open)}
                onSite={(id) => open({ kind: "os.entity", params: { type: "site", id } })}
                onUnit={(id) => {
                  const no = serials.get(id);
                  if (no) open({ kind: "deploy.unit", params: { serial: no } });
                  return !!no;
                }}
              />
            ) : (
              <Calendar
                rows={rows
                  .filter((r) => shownIds.has(r.site.id))
                  .map((r) => (stage ? { ...r, marks: r.marks.filter((m) => m.type === UNIT_STAGES.find((s) => s.key === stage)?.kind || (stage === "operate" && m.type === "ems" && m.raw !== "inactive")) } : r))}
                zoom={zoom}
                today={today}
                at={parseDay(p.at)}
                onAt={(day) => day !== (p.at ?? "") && setParams({ at: day })}
                onPick={(m) => (m.count ? setParams({ view: "", site: m.siteId, stage: KIND_STAGE[m.type] ?? "", kind: m.type === "planned" ? "planned" : "" }) : openMark(m.open, open))}
                scroller={scroller}
                setZoom={(z) => setParams({ zoom: z })}
                people={people}
                mixed={mixed}
              />
            ),
        }}
      />
    </FlowPage>
  );
}

function tabLabel(t: Tab) {
  return (
    <TabChrome address={`${TABS_AT}/tab:${t.id}`} node={{ id: t.id, kind: "tab", title: t.title }}>
      {t.title}
    </TabChrome>
  );
}

// ---------- names, owners, statuses ----------

function SiteLabel({ site, mixed }: { site: Site; mixed: boolean }) {
  return (
    <span className="tl-sitelabel">
      <span className="tl-sitename" title={site.code}>
        {siteName(site)}
      </span>
      {mixed && siteIsSim(site) && <Sim compact plain scenario={siteScenario(site)} />}
    </span>
  );
}

const ownerName = (email: string | null, people: Map<string, PersonRow>) => (email ? (people.get(email.toLowerCase())?.name ?? email) : null);

/** A row's badge: only states worth a look (late, failed, future date, removed); a plain fact has none. */
function markBadge(m: Mark) {
  if (m.type === "planned") return m.state === "overdue" ? <Badge tone="warn" plain>Overdue</Badge> : <StatusBadge entity="tuesday_item" value={m.raw ?? "not_started"} plain />;
  if (m.future) return <Badge tone="warn" plain tip="Dated after today: a simulation clock runs ahead, or the date is wrong">Future date</Badge>;
  if (m.type === "commissioning" && m.raw !== "complete") return <StatusBadge entity="commissioning" value={m.raw ?? "open"} plain />;
  if ((m.type === "ems" && m.raw === "inactive") || (m.type === "install" && m.raw === "removed")) return <Badge plain>Removed</Badge>;
  return null;
}

function markTip(m: Mark, today: number, people: Map<string, PersonRow>): string {
  const owner = ownerName(m.owner, people);
  return [m.label ?? m.title, shortRange(m, today) + (m.future ? " (future date)" : ""), m.state === "overdue" && "Late", m.detail, owner && `Owner: ${owner}`].filter(Boolean).join(" · ");
}

// ---------- site groups (the Stages view) ----------

interface SiteGroupsProps {
  stages: SiteStages[];
  rows: SiteRow[];
  undated: SiteItem[];
  stage: UnitStage | null;
  onlyPlans: boolean;
  /** A site from the link (`site=`): opened and scrolled to. */
  focus: string;
  today: number;
  writable: boolean;
  people: Map<string, PersonRow>;
  mixed: boolean;
  /** omega/fleet's units per site: the stage badge says what Sites says. */
  fleet: ReadonlyMap<string, SiteUnits>;
  onPlan(site: string): void;
  onOpen(m: Mark): void;
  onSite(id: string): void;
  /** Open a unit's own page (by serial id); false when its serial number isn't known. */
  onUnit(serialId: string): boolean;
}

function SiteGroups({ stages, rows, undated, stage, onlyPlans, focus, today, writable, people, mixed, fleet, onPlan, onOpen, onSite, onUnit }: SiteGroupsProps) {
  const marks = useMemo(() => new Map(rows.map((r) => [r.site.id, r.marks])), [rows]);
  const anyAttention = stages.some(siteAttention);
  const { isOpen, set } = useOpenMap("deploy.timeline.sites", (id) => {
    const s = stages.find((x) => x.site.id === id);
    return !!s && (id === focus || siteAttention(s) || (!anyAttention && stages.length <= 2 && stages[0]?.site.id === id));
  });
  useEffect(() => {
    if (!focus) return;
    set(focus, true);
    requestAnimationFrame(() => document.getElementById(`tl-site-${focus}`)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
  }, [focus]);
  if (!stages.length) return <Empty>No site has units at this stage</Empty>;
  return (
    <Groups label="Sites" className="tl-sites">
      {stages.map((s) => (
        <div key={s.site.id} id={`tl-site-${s.site.id}`}>
          <SiteGroup
            s={s}
            marks={marks.get(s.site.id) ?? []}
            undated={undated.filter((u) => u.siteId === s.site.id)}
            stage={stage}
            onlyPlans={onlyPlans}
            open={isOpen(s.site.id)}
            onOpenChange={(v) => set(s.site.id, v)}
            today={today}
            writable={writable}
            people={people}
            mixed={mixed}
            units={fleet.get(s.site.id)}
            onPlan={onPlan}
            onOpen={onOpen}
            onSite={onSite}
            onUnit={onUnit}
          />
        </div>
      ))}
    </Groups>
  );
}

interface SiteGroupProps {
  s: SiteStages;
  marks: Mark[];
  undated: SiteItem[];
  stage: UnitStage | null;
  onlyPlans: boolean;
  open: boolean;
  onOpenChange(v: boolean): void;
  today: number;
  writable: boolean;
  people: Map<string, PersonRow>;
  mixed: boolean;
  /** The fleet's units here, when it knows them. */
  units?: SiteUnits;
  onPlan(site: string): void;
  onOpen(m: Mark): void;
  onSite(id: string): void;
  onUnit(serialId: string): boolean;
}

/** "Due Nov 2" for the next open plan, else "Updated Oct 16" (the last thing that happened), else "Nothing yet". */
function siteFact(s: SiteStages, marks: Mark[], today: number): string {
  if (s.next) return `${s.next.state === "overdue" ? "Was due" : "Due"} ${shortDay(s.next.end ?? s.next.start, today)}`;
  const facts = marks.filter((m) => !m.plan);
  if (!facts.length) return "Nothing yet";
  // Future-dated records aren't news yet: the mix already counts them.
  const past = facts.filter((m) => !m.future);
  return past.length ? `Updated ${shortDay(Math.max(...past.map((m) => m.end ?? m.start)), today)}` : "";
}

function SiteGroup({ s, marks, undated, stage, onlyPlans, open, onOpenChange, today, writable, people, mixed, units, onPlan, onOpen, onSite, onUnit }: SiteGroupProps) {
  const name = siteName(s.site);
  const mix: Mix[] = [
    { label: "overdue", count: s.overdue, tone: "warn", tip: "Planned milestones past their due date" },
    { label: "future date", count: s.install.future, tone: "warn", tip: "Installs dated after today" },
    { label: "installed", count: s.install.units, tip: "Units installed and in place" },
  ];
  const label = (
    <>
      {name}
      {mixed && siteIsSim(s.site) && <Sim compact plain scenario={siteScenario(s.site)} />}
    </>
  );
  // The stage in Sites' words (Planned · Building · Commissioning · Operating); without the fleet, this page's own records.
  const factUnits = { installed: s.install.units, online: s.online ?? 0, notOnlineYet: Math.max(0, s.commissioning.units - (s.online ?? 0)) };
  const badge = <SiteStageBadge status={s.site.status} units={units ?? factUnits} plain />;
  return (
    <Group label={label} badge={badge} mix={mix} fact={siteFact(s, marks, today)} attention={siteAttention(s)} open={open} onOpenChange={onOpenChange}>
      <SiteBody s={s} marks={marks} undated={undated} stage={stage} onlyPlans={onlyPlans} today={today} writable={writable} people={people} onPlan={onPlan} onOpen={onOpen} onSite={onSite} onUnit={onUnit} />
    </Group>
  );
}

function SiteBody({ s, marks, undated, stage, onlyPlans, today, writable, people, onPlan, onOpen, onSite, onUnit }: Omit<SiteGroupProps, "open" | "onOpenChange" | "mixed">) {
  const name = siteName(s.site);
  const life = useMemo(() => siteLife(s, today), [s, today]);
  const all = useMemo(() => eventGroups(marks), [marks]);
  const plans = all.filter((g) => g.type === "planned").sort((a, b) => Number(b.mark.state === "overdue") - Number(a.mark.state === "overdue") || a.last - b.last);
  const units = useMemo(() => (onlyPlans ? [] : unitRows(all, stage)), [all, stage, onlyPlans]);
  // a unit's stage is worth a badge only when it lags the site's furthest
  const top = units.reduce((n, u) => Math.max(n, u.stage ? STAGE_RANK[u.stage] : -1), -1);
  const [editing, setEditing] = useState<string | null>(null);
  const [limit, setLimit] = useState(50);
  const shownUnits = units.slice(0, limit);
  // Every unit future-dated: the group's mix and its life already say so, once.
  const allFuture = units.length > 1 && units.every((u) => u.problem === "future");
  const showPlans = !stage || onlyPlans;
  return (
    <>
      {life.length > 0 && !onlyPlans && <Lifetime label={`Life of ${name}`} stages={life} className="tl-life" />}
      <ul className="f-rows">
        {showPlans &&
          plans.map((g) => (
            <PlanRow key={g.key} g={g} today={today} people={people} writable={writable} editing={editing === g.key} onEdit={(on) => setEditing(on ? g.key : null)} onOpen={() => onOpen(g.mark)} />
          ))}
        {showPlans &&
          undated.map((u) => (
            <li key={u.key}>
              <Row title={u.item.title?.trim() || "Untitled Tuesday task"} badge={<Badge plain>No date</Badge>} fact="Tuesday" onOpen={u.item.url ? () => openOutside(u.item.url!) : undefined} />
            </li>
          ))}
        {shownUnits.map((u) => (
          <UnitLine key={u.key} u={u} today={today} lags={!stage && !!u.stage && STAGE_RANK[u.stage] < top} quietFuture={allFuture} onOpen={() => (u.serialId && onUnit(u.serialId)) || onOpen(u.events[0].mark)} />
        ))}
      </ul>
      {units.length > limit && (
        <button type="button" className="btn ghost f-rows-more" onClick={() => setLimit((n) => n + 50)}>
          Show {Math.min(50, units.length - limit)} more
        </button>
      )}
      {!plans.length && !undated.length && !units.length && <Empty>Nothing recorded yet</Empty>}
      <div className="tl-site-acts">
        <button type="button" className="btn ghost sm" onClick={() => onSite(s.site.id)}>
          Open site
        </button>
        {writable && (
          <button type="button" className="btn ghost sm" onClick={() => onPlan(s.site.id)} aria-label={`Plan a milestone for ${name}`}>
            <CalendarPlus size={14} aria-hidden /> Plan a milestone
          </button>
        )}
      </div>
    </>
  );
}

const STAGE_RANK: Record<NonNullable<UnitRow["stage"]>, number> = { deploy: 0, commission: 1, ems: 2 };
const STAGE_WORD: Record<NonNullable<UnitRow["stage"]>, string> = { deploy: "Installed", commission: "Commissioned", ems: "Enrolled" };

/** One unit: name · a problem (or its stage when it lags the site) · the day · its milestones on hover. */
function UnitLine({ u, today, lags, quietFuture, onOpen }: { u: UnitRow; today: number; lags: boolean; quietFuture?: boolean; onOpen(): void }) {
  const badge =
    u.problem === "future" ? (
      quietFuture ? null : (
        <Badge tone="warn" plain tip="Dated after today: a simulation clock runs ahead, or the date is wrong">
          Future date
        </Badge>
      )
    ) : u.problem === "failed" ? (
      <Badge tone="bad" plain>Failed check</Badge>
    ) : u.problem === "removed" ? (
      <Badge plain>Removed</Badge>
    ) : lags && u.stage ? (
      <Badge plain>{STAGE_WORD[u.stage]}</Badge>
    ) : null;
  const hint = [...u.events]
    .sort((a, b) => a.last - b.last)
    .map((g) => `${g.type === "commissioning" && g.mark.raw === "complete" ? "Commissioned" : KIND_WORD[g.type]} ${shortDay(g.last, today)}${g.runs > 1 ? ` (${g.runs.toLocaleString("en-US")} ${g.type === "commissioning" ? "check runs" : "records"})` : ""}${g.mark.raw === "failed" ? ", failed" : g.mark.raw === "removed" || g.mark.raw === "inactive" ? ", removed" : ""}`)
    .join(" · ");
  return (
    <li>
      <Row title={u.name} badge={badge} fact={shortDay(u.last, today)} hint={hint} onOpen={onOpen} />
    </li>
  );
}

function PlanRow({ g, today, people, writable, editing, onEdit, onOpen }: { g: EventGroup; today: number; people: Map<string, PersonRow>; writable: boolean; editing: boolean; onEdit(on: boolean): void; onOpen(): void }) {
  const m = g.mark;
  const owner = ownerName(m.owner, people);
  const editable = writable && m.item?.item.kind === "node";
  return (
    <li>
      <Row
        title={m.label ?? m.title}
        badge={markBadge(m)}
        fact={`Due ${shortRange(m, today)}`}
        hint={owner ? `Owner: ${owner}` : undefined}
        onOpen={m.open ? onOpen : undefined}
        actions={
          editable && !editing ? (
            <>
              <button type="button" className="btn ghost sm" onClick={() => onEdit(true)}>
                Reschedule
              </button>
              <RemovePlan m={m} />
            </>
          ) : undefined
        }
      />
      {editing && <Reschedule m={m} onDone={() => onEdit(false)} />}
    </li>
  );
}

// ---------- calendar ----------

interface CalendarProps {
  rows: SiteRow[];
  zoom: Zoom;
  today: number;
  /** The day at the left edge of the strip (tab param `at`), or null to sit around today. */
  at: number | null;
  onAt(day: string): void;
  onPick(m: Mark): void;
  scroller: React.RefObject<HTMLDivElement | null>;
  setZoom(z: Zoom): void;
  people: Map<string, PersonRow>;
  mixed: boolean;
}

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(1000);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return w;
}

function Calendar({ rows, zoom, today, at, onAt, onPick, scroller, setZoom, people, mixed }: CalendarProps) {
  const box = useRef<HTMLElement>(null);
  const width = useWidth(box);
  const left = width < 820 ? 156 : 196;
  const marks = useMemo(() => rows.flatMap((r) => r.marks), [rows]);
  const scale = useMemo(() => scaleFor(timeWindow(marks, today, zoom), zoom), [marks, today, zoom]);
  const todayX = scale.x(today) + 0.5 * (scale.x(today + DAY) - scale.x(today));
  const [flash, setFlash] = useState(0);
  const onKey = usePan({ scroller, todayX, left, setZoom, zoom, scale, at, onAt, onFlash: () => setFlash((n) => n + 1) });
  return (
    <>
      <section className="card tl-chart" ref={box} style={{ "--tl-left": `${left}px` } as CSSProperties}>
        <div className="tl-scroll" ref={scroller} tabIndex={0} role="region" aria-label="Timeline: arrow keys pan, T jumps to today, + and − zoom" onKeyDown={onKey}>
          <div className="tl-canvas" style={{ width: left + scale.width + 24 }}>
            <Axis scale={scale} left={left} />
            <div className="tl-rows">
              <Grid scale={scale} left={left} />
              <div key={flash} className={flash ? "tl-now flash" : "tl-now"} style={{ left: left + todayX }} title={`Today, ${shortDay(today, today)}`} />
              {rows.map((r) => (
                <Lane key={r.site.id} row={r} scale={scale} left={left} today={today} onPick={onPick} people={people} mixed={mixed} />
              ))}
            </div>
          </div>
        </div>
      </section>
      <Legend />
    </>
  );
}

const PAN_KEYS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

interface PanOpts {
  scroller: CalendarProps["scroller"];
  todayX: number;
  left: number;
  zoom: Zoom;
  scale: Scale;
  at: number | null;
  setZoom(z: Zoom): void;
  onAt(day: string): void;
  onFlash(): void;
}

/** Scrolls to today (or the linked `at` day), pans with keys, and keeps the left-edge day in the tab params. */
function usePan({ scroller, todayX, left, zoom, scale, at, setZoom, onAt, onFlash }: PanOpts) {
  // Today sits a third of the way into the part of the strip not under the sticky site column.
  const todayLeft = (el: HTMLElement) => Math.max(0, todayX - (el.clientWidth - left) * 0.35);
  const latest = useRef({ at, scale, onAt, todayLeft });
  latest.current = { at, scale, onAt, todayLeft };
  const toToday = () => {
    const el = scroller.current;
    if (el) el.scrollLeft = todayLeft(el);
  };
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const linked = latest.current.at;
    if (linked !== null && linked >= scale.from && linked < scale.to) el.scrollLeft = scale.x(linked);
    else toToday();
    const onEvent = (e: Event) => {
      toToday();
      if ((e as CustomEvent).detail?.flash) onFlash();
    };
    // Once the strip settles, the day at its left edge goes into the link ("" when it sits on today).
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const { scale: sc, onAt: report, todayLeft: home } = latest.current;
        report(Math.abs(el.scrollLeft - home(el)) < 4 ? "" : fmtDay(sc.dayAt(el.scrollLeft)));
      }, 500);
    };
    el.addEventListener("tl-today", onEvent);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      el.removeEventListener("tl-today", onEvent);
      el.removeEventListener("scroll", onScroll);
    };
  }, [todayX, left, zoom]);
  return (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = PAN_KEYS[e.key];
    const el = e.currentTarget;
    const i = ZOOMS.indexOf(zoom);
    if (dir) el.scrollLeft += dir * (e.shiftKey ? el.clientWidth * 0.8 : 120);
    else if (e.key === "t" || e.key === "T" || e.key === "Home") (toToday(), onFlash());
    else if (e.key === "+" || e.key === "=") setZoom(ZOOMS[Math.max(0, i - 1)]);
    else if (e.key === "-") setZoom(ZOOMS[Math.min(ZOOMS.length - 1, i + 1)]);
    else return;
    e.preventDefault();
  };
}

function Axis({ scale, left }: { scale: Scale; left: number }) {
  return (
    <div className="tl-axis">
      <div className="tl-corner">Site</div>
      {scale.ticks
        .filter((t) => !t.minor)
        .map((t) => (
          <div key={t.key} className="tl-tick" style={{ left: left + t.x, width: t.w }}>
            <span>{t.label}</span>
            {t.sub && <small>{t.sub}</small>}
          </div>
        ))}
    </div>
  );
}

function Grid({ scale, left }: { scale: Scale; left: number }) {
  return (
    <>
      {scale.ticks.map((t) => (
        <div key={t.key} className={t.minor ? "tl-grid minor" : "tl-grid"} style={{ left: left + t.x }} />
      ))}
    </>
  );
}

function Lane({ row, scale, left, today, onPick, people, mixed }: { row: SiteRow; scale: Scale; left: number; today: number; onPick(m: Mark): void; people: Map<string, PersonRow>; mixed: boolean }) {
  const { placed, lanes } = useMemo(() => layoutRow(clusterMarks(row.marks), scale), [row.marks, scale]);
  return (
    <div className="tl-row" data-testid="tl-row" style={{ minHeight: Math.max(64, lanes * LANE + 14) }}>
      <div className="tl-site">
        <SiteLabel site={row.site} mixed={mixed} />
        {row.overdue > 0 && <Badge tone="warn" count={row.overdue} plain>late</Badge>}
        {placed.length === 0 && <span className="tl-quiet">Nothing yet</span>}
      </div>
      {placed.map((p) => (
        <MarkButton key={p.m.id} p={p} left={left} today={today} onPick={onPick} people={people} />
      ))}
    </div>
  );
}

function MarkButton({ p, left, today, onPick, people }: { p: ReturnType<typeof layoutRow>["placed"][number]; left: number; today: number; onPick(m: Mark): void; people: Map<string, PersonRow> }) {
  const m = p.m;
  const Icon = KIND_ICON[m.type];
  const removed = m.type === "ems" && m.raw === "inactive";
  const cls = `tl-mark ${m.type} ${removed ? "removed" : m.state} ${m.plan ? "plan" : "fact"} ${p.range ? "range" : "point"}${m.count ? " group" : ""}${m.future ? " future" : ""}`;
  const style = { left: left + (p.range ? p.x0 : p.x0 - 8), top: 7 + p.lane * LANE, "--w": `${p.x1 - p.x0}px` } as CSSProperties;
  const tip = markTip(m, today, people) + (m.count ? " · Click to list them" : "");
  return (
    <Tip content={tip}>
      <button type="button" className={cls} style={style} aria-label={tip} disabled={!m.open && !m.count} onClick={() => onPick(m)}>
        {p.range ? <span className="tl-bar" /> : null}
        <span className="tl-dot">
          <Icon size={11} aria-hidden />
        </span>
        <span className="tl-label">{m.label ?? m.title}</span>
      </button>
    </Tip>
  );
}

function Legend() {
  return (
    <div className="tl-legend" aria-label="Legend">
      {KINDS.map((k) => {
        const Icon = KIND_ICON[k];
        return (
          <span key={k}>
            <i className={`tl-key ${k}`}>
              <Icon size={11} aria-hidden />
            </i>
            {k === "planned" ? "Planned in Tuesday (hollow)" : KIND_WORD[k]}
          </span>
        );
      })}
      <span>
        <i className="tl-key late" /> Late or failed
      </span>
      <span>
        <i className="tl-key future" /> Dated in the future
      </span>
      <span>
        <i className="tl-key now" /> Today
      </span>
    </div>
  );
}

// ---------- writes: plan, reschedule, remove (Tuesday items tracking a site) ----------

/** Same write path as the MCP tools (ops/toolkit send): optimistic mirror change, undone on failure. */
async function writeReq(req: Pick<WriteReq, "method" | "path" | "body"> & { optimistic?: WriteReq["optimistic"] }, key: string): Promise<unknown> {
  const local = req.optimistic?.length ? mirror.local(req.optimistic) : null;
  try {
    const out = await data.write(req.method, req.path, req.body, { idempotencyKey: key });
    local?.done();
    return out;
  } catch (e) {
    local?.undo();
    throw e;
  }
}

function useWrite() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const key = useRef(uuidv7());
  const run = async (req: Parameters<typeof writeReq>[0]): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await writeReq(req, key.current);
      key.current = uuidv7();
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export interface PlanBody {
  id: string;
  title: string;
  end_date: string;
  status: "not_started";
  owner_email?: string;
}

/** The POST timeline_add makes: a Tuesday item as the signed-in person, linked to the site, due `date`. */
export function planRequest(siteId: string, title: string, date: string, owner: string | null, id = uuidv7()): { method: "POST"; path: string; body: PlanBody } {
  const body: PlanBody = { id, title: title.trim(), end_date: date, status: "not_started", ...(owner?.trim() ? { owner_email: owner.trim() } : {}) };
  return { method: "POST", path: `/sites/${siteId}/tuesday-item`, body };
}

function PlanForm({ sites, siteId, me, people, onDone }: { sites: Site[]; siteId: string; me: string | null; people: readonly PersonRow[]; onDone(msg: string | null): void }) {
  const [site, setSite] = useState(siteId);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [owner, setOwner] = useState(me ?? "");
  const w = useWrite();
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => setSite(siteId), [siteId]);
  useEffect(() => first.current?.focus(), []);
  const ok = title.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ok || w.busy) return;
    const name = siteName(sites.find((s) => s.id === site) ?? { code: "", name: "the site" });
    if (await w.run(planRequest(site, title, date, owner))) onDone(`Planned "${title.trim()}" for ${name}, due ${shortDay(Date.parse(`${date}T00:00:00Z`), localDay())}. It shows here once Tuesday links it.`);
  };
  return (
    <form className="card tl-plan" onSubmit={submit} aria-label="Plan a milestone">
      <div className="tl-plan-head">
        <strong>Plan a milestone</strong>
        <span className="tl-quiet">Creates a Tuesday task, as you, that tracks the site.</span>
      </div>
      <div className="tl-plan-fields">
        <label>
          <span>Site</span>
          <select value={site} onChange={(e) => setSite(e.target.value)}>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {siteName(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          <span>Milestone</span>
          <input ref={first} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Energisation" maxLength={200} required />
        </label>
        <label>
          <span>Due</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label>
          <span>Owner</span>
          <input type="email" list="tl-people" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="name@exowatt.com" />
        </label>
        <datalist id="tl-people">
          {people.slice(0, 200).map((x) => (
            <option key={x.id} value={x.email}>
              {x.name}
            </option>
          ))}
        </datalist>
      </div>
      <Problem error={w.error} what="the milestone" writing />
      <div className="tl-plan-actions">
        <button type="submit" className="btn primary" disabled={!ok || w.busy}>
          {w.busy ? "Planning…" : "Plan milestone"}
        </button>
        <button type="button" className="btn ghost" onClick={() => onDone(null)} disabled={w.busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Reschedule({ m, onDone }: { m: Mark; onDone(): void }) {
  const [date, setDate] = useState(fmtDay(m.end ?? m.start));
  const w = useWrite();
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(date) && date !== fmtDay(m.end ?? m.start);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (ok && m.item && (await w.run(tuesdayPatch(m.item, { end_date: date })))) onDone();
  };
  return (
    <form className="tl-resched" onSubmit={save} aria-label={`Reschedule ${m.label ?? m.title}`}>
      <label>
        <span>New due date for {m.label ?? m.title}</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} autoFocus />
      </label>
      <button type="submit" className="btn primary sm" disabled={!ok || w.busy}>
        {w.busy ? "Saving…" : "Save date"}
      </button>
      <button type="button" className="btn ghost sm" onClick={onDone} disabled={w.busy}>
        Cancel
      </button>
      <Problem error={w.error} what="the new date" writing />
    </form>
  );
}

function RemovePlan({ m }: { m: Mark }) {
  const w = useWrite();
  const remove = async () => {
    for (const l of m.item?.links ?? []) {
      if (!(await w.run({ method: "PATCH", path: `/tuesday-links/${l.id}`, body: { active: false }, optimistic: [{ type: "tuesday_links", remove: l.id }] }))) return;
    }
  };
  return (
    <>
      <InlineConfirm label="Remove" question="Take it off this timeline? The task stays in Tuesday." confirmLabel="Remove" busy={w.busy} onConfirm={() => void remove()} />
      {w.error ? <Problem error={w.error} what="the milestone" writing /> : null}
    </>
  );
}
