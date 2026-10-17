// Deployment › Deployment timeline (deploy.timeline). It answers "where is each site?" first (Stages:
// units installed, commissioned and on EMS, counted by unit, not by record), then "when did things
// happen and what is next?" (Calendar: sites as lanes, recorded facts solid, Tuesday plans hollow), then
// the events behind both (grouped per site × milestone × unit, newest first). People plan, reschedule
// and remove milestones here (Tuesday items tracking a site) when the server allows Tuesday writes.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { CalendarPlus, CalendarRange, ClipboardCheck, Diamond, Link2, LocateFixed, Radio, Wrench, type LucideIcon } from "lucide-react";
import type { PageProps } from "../types";
import { GateSkeleton, SignInGate, useOsGate } from "../../shell/SignInGate";
import { copyViewLink } from "../../shell/share";
import { data, mirror, uuidv7, type Person as PersonRow, type Site } from "../../omega/data";
import { useOpsInput, useTuesdayStatus } from "../ops/data";
import { tuesdayPatch, type WriteReq } from "../ops/board";
import { tuesdayWritable } from "../ops/tuesday";
import { Code, Empty, InlineConfirm, NoMatches, Problem, RowLink, Section, Segmented, SimBadge, Status, Term, Tip, rowLinkProps } from "../../ui/human";
import { useFleet } from "../../omega/fleet";
import { siteIsSim, siteName, siteScenario } from "./siteName";
import { useSerialNos } from "./useSerialNos";
import { EMS_TERMS } from "./words";
import {
  DAY,
  clusterMarks,
  buildMarks,
  defaultZoom,
  eventGroups,
  fmtDay,
  layoutRow,
  localDay,
  parseDay,
  scaleFor,
  shortDay,
  shortRange,
  siteRows,
  siteStages,
  summaryLine,
  timeWindow,
  ZOOMS,
  type EventGroup,
  type Mark,
  type MarkType,
  type Scale,
  type SiteRow,
  type SiteStages,
  type Stage,
  type Zoom,
} from "./timeline";
import "./TimelinePage.css";

const LANE = 26;
const ZOOM_LABEL: Record<Zoom, string> = { week: "Week", month: "Month", quarter: "Quarter" };
const zoomOf = (z: string | undefined): Zoom | null => (ZOOMS.includes(z as Zoom) ? (z as Zoom) : null);
type View = "stages" | "calendar";
const viewOf = (v: string | undefined): View => (v === "calendar" ? "calendar" : "stages");
const KINDS: MarkType[] = ["install", "commissioning", "ems", "planned"];
const kindOf = (k: string | undefined): MarkType | "" => (KINDS.includes(k as MarkType) ? (k as MarkType) : "");
export const KIND_ICON: Record<MarkType, LucideIcon> = { install: Wrench, commissioning: ClipboardCheck, ems: Radio, planned: Diamond };
// Events count records (a removed EMS link is one too), so the EMS filter says "EMS links", not "Enrolled".
const KIND_WORD: Record<MarkType, string> = { install: "Installed", commissioning: "Commissioned", ems: "EMS links", planned: "Planned" };
const PAGE = 50;

export default function TimelinePage({ tab, setParams, setTitle, open }: PageProps) {
  const p = tab.page.params ?? {};
  const view = viewOf(p.view);
  const [auto, setAuto] = useState<Zoom>("month");
  const zoom = zoomOf(p.zoom) ?? auto;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setTitle?.("Deployment timeline");
  }, []);
  return (
    <div className="page tl">
      <div className="toolbar">
        <CalendarRange size={16} className="tl-ico" />
        <h1 className="title">Deployment timeline</h1>
        <Segmented
          size="sm"
          label="View"
          value={view}
          onChange={(v) => setParams({ view: v === "stages" ? "" : v })}
          options={[
            { value: "stages", label: "Stages" },
            { value: "calendar", label: "Calendar" },
          ]}
        />
        {view === "calendar" && (
          <>
            <Segmented size="sm" label="Zoom" value={zoom} onChange={(z) => setParams({ zoom: z })} options={ZOOMS.map((z) => ({ value: z, label: ZOOM_LABEL[z] }))} />
            <button type="button" className="btn ghost" title="Scroll to today (T)" aria-label="Today" onClick={() => scroller.current?.dispatchEvent(new CustomEvent("tl-today", { detail: { flash: true } }))}>
              <LocateFixed size={14} aria-hidden /> <span className="tl-hide-narrow">Today</span>
            </button>
          </>
        )}
        <div className="spacer" />
        <button type="button" className="btn ghost" aria-label="Copy link" title="Copy a link to this view" onClick={() => void copyViewLink({ page: tab.page })}>
          <Link2 size={14} aria-hidden /> <span className="tl-hide-narrow">Copy link</span>
        </button>
      </div>
      <SignInGate skeleton={<GateSkeleton rows={8} />}>
        <Body view={view} zoom={zoom} onAuto={setAuto} params={p} setParams={setParams} open={open} scroller={scroller} />
      </SignInGate>
    </div>
  );
}

interface BodyProps {
  view: View;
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

function Body({ view, zoom, onAuto, params: p, setParams, open, scroller }: BodyProps) {
  const input = useOpsInput();
  const gate = useOsGate();
  const tuesday = useTuesdayStatus(true);
  const writable = tuesdayWritable(tuesday);
  const today = localDay();
  const serials = useSerialNos();
  const fleet = useFleet();
  const built = useMemo(() => buildMarks(input, today, serials), [input, today, serials]);
  const rows = useMemo(() => ordered(siteRows(input.sites, built.marks)), [input.sites, built.marks]);
  // Online now is the Overview's number (omega/fleet), counted where each unit is installed.
  const stages = useMemo(() => siteStages(rows, today, (id) => fleet.bySite.get(id)?.online ?? 0), [rows, today, fleet.bySite]);
  const auto = useMemo(() => defaultZoom(built.marks, today), [built.marks, today]);
  useEffect(() => {
    onAuto(auto);
  }, [auto]);
  const people = useMemo(() => new Map(input.people.map((x) => [x.email.toLowerCase(), x])), [input.people]);
  const [planning, setPlanning] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const filter = (site: string, kind: MarkType | "") => {
    setParams({ site, kind });
    requestAnimationFrame(() => document.getElementById("tl-events")?.scrollIntoView?.({ block: "start", behavior: "smooth" }));
  };
  const go = (m: Mark) => (m.count ? filter(m.siteId, m.type) : m.open && open(m.open));
  const plans = stages.reduce((n, s) => n + s.plans, 0);
  const late = stages.reduce((n, s) => n + s.overdue, 0);
  const me = gate.status.account?.email ?? null;
  const plan = (siteId: string | null) => (setSaved(null), setPlanning(siteId ?? rows[0]?.site.id ?? null));

  if (!rows.length)
    return (
      <div className="tl-body">
        <div className="tl-pad">
          <Empty title="No sites yet">Sites show here with their installs, commissioning and EMS go-live once they're in Omega Star.</Empty>
        </div>
      </div>
    );
  return (
    <div className="tl-body">
      <div className="tl-pad">
        <header className="tl-head">
          <div className="eyebrow">Deployment</div>
          <p className={`h-lede tl-lede${late ? " late" : ""}`}>{summaryLine(stages)}</p>
          <PlansLine plans={plans} undated={built.undated.length} tuesdayOn={!!tuesday?.enabled} writable={writable} onPlan={() => plan(p.site || null)} />
          {saved && (
            <p className="tl-saved" role="status">
              {saved}
            </p>
          )}
        </header>
        {planning && writable && (
          <PlanForm
            sites={rows.map((r) => r.site)}
            siteId={planning}
            me={me}
            people={input.people}
            onDone={(msg) => (setPlanning(null), msg && setSaved(msg))}
          />
        )}
        {view === "stages" ? (
          <Stages stages={stages} today={today} writable={writable} people={people} onFilter={filter} onPlan={plan} onOpen={(m) => m.open && open(m.open)} onSite={(id) => open({ kind: "os.entity", params: { type: "site", id } })} />
        ) : (
          <Calendar
            rows={rows}
            zoom={zoom}
            today={today}
            at={parseDay(p.at)}
            onAt={(day) => day !== (p.at ?? "") && setParams({ at: day })}
            onPick={go}
            scroller={scroller}
            setZoom={(z) => setParams({ zoom: z })}
            people={people}
          />
        )}
        <Events rows={rows} params={p} setParams={setParams} today={today} writable={writable} people={people} open={open} />
      </div>
    </div>
  );
}

function PlansLine({ plans, undated, tuesdayOn, writable, onPlan }: { plans: number; undated: number; tuesdayOn: boolean; writable: boolean; onPlan(): void }) {
  const action = writable ? (
    <button type="button" className="btn ghost sm" onClick={onPlan}>
      <CalendarPlus size={14} /> Plan a milestone
    </button>
  ) : null;
  if (!tuesdayOn) return <p className="tl-quiet">Planned milestones come from Tuesday, which isn't connected to Omega Star here.</p>;
  return (
    <p className="tl-quiet tl-plans">
      {plans === 0 ? "No Tuesday tasks are linked to these sites yet." : `${plans} planned ${plans === 1 ? "milestone" : "milestones"} from Tuesday.`}
      {undated > 0 && ` ${undated} more ${undated === 1 ? "has" : "have"} no date yet.`}
      {action}
    </p>
  );
}

// ---------- names, owners, statuses ----------

function SiteLabel({ site, onOpen }: { site: Site; onOpen?(): void }) {
  const name = siteName(site);
  return (
    <span className="tl-sitelabel">
      <Tip content={<Code value={site.code} />}>
        {onOpen ? (
          <button type="button" className="tl-sitename tl-link" onClick={onOpen}>
            {name}
          </button>
        ) : (
          <span className="tl-sitename" tabIndex={0}>
            {name}
          </span>
        )}
      </Tip>
      <span className="tl-sitemeta">
        <Status entity="site" value={site.status} />
        {siteIsSim(site) && <SimBadge scenario={siteScenario(site)} compact />}
      </span>
    </span>
  );
}

const ownerName = (email: string | null, people: Map<string, PersonRow>) => (email ? (people.get(email.toLowerCase())?.name ?? email) : null);

function MarkStatus({ m }: { m: Mark }) {
  if (m.type === "planned") return m.state === "overdue" ? <Status value="late" label="Late" tone="bad" /> : <Status entity="tuesday_item" value={m.raw ?? "not_started"} />;
  if (m.type === "commissioning") return <Status entity="commissioning" value={m.raw ?? "open"} />;
  if (m.type === "ems") return <Status entity="ems_link" value={m.raw ?? "active"} />;
  return m.raw === "removed" ? <Status value="removed" label="Removed" tone="neutral" /> : <Status value="installed" label="Installed" tone="ok" />;
}

function markTip(m: Mark, today: number, people: Map<string, PersonRow>): string {
  const owner = ownerName(m.owner, people);
  return [m.label ?? m.title, shortRange(m, today) + (m.future ? " (future date)" : ""), m.state === "overdue" && "Late", m.detail, owner && `Owner: ${owner}`].filter(Boolean).join(" · ");
}

// ---------- stages ----------

interface StagesProps {
  stages: SiteStages[];
  today: number;
  writable: boolean;
  people: Map<string, PersonRow>;
  onFilter(site: string, kind: MarkType | ""): void;
  onPlan(site: string): void;
  onOpen(m: Mark): void;
  onSite(id: string): void;
}

function Stages({ stages, today, writable, people, onFilter, onPlan, onOpen, onSite }: StagesProps) {
  return (
    <Section id="stages" title="Where each site is">
      <table className="table tl-stages" aria-label="Where each site is">
        <thead>
          <tr>
            <th scope="col">Site</th>
            <th scope="col">Installed</th>
            <th scope="col">Commissioned</th>
            <th scope="col">
              <Term name={EMS_TERMS.enrolled.name}>
                {EMS_TERMS.enrolled.label}
              </Term>
            </th>
            <th scope="col">Next planned</th>
          </tr>
        </thead>
        <tbody>
          {stages.map((s) => (
            <tr key={s.site.id}>
              <th scope="row" className="tl-st-site">
                <SiteLabel site={s.site} onOpen={() => onSite(s.site.id)} />
                {s.warnings.includes("Site still marked Planned") && <span className="tl-warn">Site still marked Planned</span>}
                {!s.active && <span className="tl-quiet">Nothing yet</span>}
              </th>
              <StageCell label="Installed" stage={s.install} today={today} onClick={() => onFilter(s.site.id, "install")} note={s.install.futureDay !== null ? `Dated ${shortDay(s.install.futureDay, today)} (future)` : null} />
              <StageCell label="Commissioned" stage={s.commissioning} today={today} onClick={() => onFilter(s.site.id, "commissioning")} note={s.commissioning.records > s.commissioning.units && s.commissioning.units ? `${s.commissioning.records.toLocaleString("en-US")} check runs` : s.commissioning.other ? `${s.commissioning.other} with checks open` : null} />
              <StageCell
                label={EMS_TERMS.enrolled.label}
                stage={s.ems}
                today={today}
                onClick={() => onFilter(s.site.id, "ems")}
                note={[s.online !== null && (s.ems.units || s.online) ? `${s.online} ${EMS_TERMS.online.label.toLowerCase()}` : null, s.ems.other ? `${s.ems.other} ${s.ems.other === 1 ? "link" : "links"} removed` : null].filter(Boolean).join(" · ") || null}
              />
              <td className="tl-st-next" data-label="Next planned">
                {s.next ? (
                  <span className="tl-next">
                    <RowLink onOpen={() => onOpen(s.next!)}>{s.next.label ?? s.next.title}</RowLink>
                    <span className={s.next.state === "overdue" ? "tl-next-due late" : "tl-next-due"}>
                      {s.next.state === "overdue" ? "Late · " : "Due "}
                      {shortDay(s.next.end ?? s.next.start, today)}
                      {s.next.owner && ` · ${ownerName(s.next.owner, people)}`}
                    </span>
                    {s.plans > 1 && (
                      <button type="button" className="tl-more-plans tl-link" onClick={() => onFilter(s.site.id, "planned")}>
                        {s.plans} planned
                      </button>
                    )}
                  </span>
                ) : (
                  <span className="tl-quiet">Nothing planned</span>
                )}
                {writable && (
                  <button type="button" className="btn ghost sm tl-plan-btn" onClick={() => onPlan(s.site.id)} aria-label={`Plan a milestone for ${siteName(s.site)}`}>
                    <CalendarPlus size={14} aria-hidden /> Plan
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

function StageCell({ label, stage, today, onClick, note }: { label: string; stage: Stage; today: number; onClick(): void; note: string | null }) {
  if (!stage.units && !stage.records)
    return (
      <td className="tl-st" data-label={label}>
        <span className="tl-none" aria-label="None">
          —
        </span>
      </td>
    );
  return (
    <td className="tl-st" data-label={label}>
      <button type="button" className="tl-cell" onClick={onClick} aria-label={`${label}: ${stage.units} ${stage.units === 1 ? "unit" : "units"}${stage.last !== null ? `, latest ${shortDay(stage.last, today)}` : ""}. Show them in Events`}>
        <b className="num">{stage.units}</b>
        {stage.last !== null && <span className={stage.future ? "tl-cell-day future" : "tl-cell-day"}>· {shortDay(stage.last, today)}</span>}
      </button>
      {note && <span className={stage.future ? "tl-cell-note warn" : "tl-cell-note"}>{note}</span>}
    </td>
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

function Calendar({ rows, zoom, today, at, onAt, onPick, scroller, setZoom, people }: CalendarProps) {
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
                <Lane key={r.site.id} row={r} scale={scale} left={left} today={today} onPick={onPick} people={people} />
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

function Lane({ row, scale, left, today, onPick, people }: { row: SiteRow; scale: Scale; left: number; today: number; onPick(m: Mark): void; people: Map<string, PersonRow> }) {
  const { placed, lanes } = useMemo(() => layoutRow(clusterMarks(row.marks), scale), [row.marks, scale]);
  return (
    <div className="tl-row" data-testid="tl-row" style={{ minHeight: Math.max(64, lanes * LANE + 14) }}>
      <div className="tl-site">
        <SiteLabel site={row.site} />
        {row.overdue > 0 && <span className="tl-overdue">{row.overdue} late</span>}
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

// ---------- events ----------

interface EventsProps {
  rows: SiteRow[];
  params: Record<string, string>;
  setParams(p: Record<string, string>): void;
  today: number;
  writable: boolean;
  people: Map<string, PersonRow>;
  open: PageProps["open"];
}

function Events({ rows, params: p, setParams, today, writable, people, open }: EventsProps) {
  const site = rows.some((r) => r.site.id === p.site) ? p.site : "";
  const kind = kindOf(p.kind);
  const sites = useMemo(() => new Map(rows.map((r) => [r.site.id, r.site])), [rows]);
  const all = useMemo(() => eventGroups(rows.flatMap((r) => r.marks)), [rows]);
  const inSite = useMemo(() => (site ? all.filter((g) => g.siteId === site) : all), [all, site]);
  const shown = useMemo(() => (kind ? inSite.filter((g) => g.type === kind) : inSite), [inSite, kind]);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [site, kind]);
  const [editing, setEditing] = useState<string | null>(null);
  const counts = Object.fromEntries(KINDS.map((k) => [k, inSite.filter((g) => g.type === k).length]));
  const options = [{ value: "" as MarkType | "", label: "All", count: inSite.length }, ...KINDS.map((k) => ({ value: k as MarkType | "", label: KIND_WORD[k], count: counts[k] }))];
  const canEdit = writable && shown.some((g) => g.type === "planned" && g.mark.item?.item.kind === "node");
  if (!all.length)
    return (
      <Section id="tl-events" title="Events">
        <Empty compact title="Nothing recorded yet">Installs, commissioning and EMS go-live show here as they're recorded.</Empty>
      </Section>
    );
  return (
    <Section
      id="tl-events"
      title="Events"
      count={shown.length}
      action={
        <div className="tl-ev-filters">
          <label className="tl-select">
            <span className="sr-only">Site</span>
            <select aria-label="Site" value={site} onChange={(e) => setParams({ site: e.target.value })}>
              <option value="">All sites</option>
              {rows.map((r) => (
                <option key={r.site.id} value={r.site.id}>
                  {siteName(r.site)}
                </option>
              ))}
            </select>
          </label>
          <Segmented size="sm" label="Kind" value={kind} onChange={(k) => setParams({ kind: k })} options={options} />
        </div>
      }
    >
      {shown.length === 0 ? (
        <NoMatches what="No event" onClear={() => setParams({ site: "", kind: "" })} />
      ) : (
        <>
          <table className="table tl-events">
            <thead>
              <tr>
                <th scope="col" className="tl-ev-date">
                  Date
                </th>
                <th scope="col">Event</th>
                <th scope="col" className="tl-ev-site">
                  Site
                </th>
                <th scope="col" className="tl-ev-st">
                  Status
                </th>
                {canEdit && (
                  <th scope="col" className="tl-ev-act">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, limit).map((g) => (
                <EventRow
                  key={g.key}
                  g={g}
                  site={sites.get(g.siteId)!}
                  today={today}
                  people={people}
                  canEdit={canEdit}
                  editing={editing === g.key}
                  onEdit={(on) => setEditing(on ? g.key : null)}
                  onOpen={() => g.mark.open && open(g.mark.open)}
                  onSite={() => setParams({ site: g.siteId })}
                />
              ))}
            </tbody>
          </table>
          <div className="tl-ev-foot">
            <span className="tl-quiet" role="status">
              Showing {Math.min(limit, shown.length).toLocaleString("en-US")} of {shown.length.toLocaleString("en-US")}
              {shown.length < all.length ? ` (${all.length.toLocaleString("en-US")} in all)` : ""}
            </span>
            {limit < shown.length && (
              <button type="button" className="btn ghost sm" onClick={() => setLimit((n) => n + PAGE)}>
                Show {Math.min(PAGE, shown.length - limit)} more
              </button>
            )}
            {(site || kind) && (
              <button type="button" className="btn ghost sm" onClick={() => setParams({ site: "", kind: "" })}>
                Clear filters
              </button>
            )}
          </div>
        </>
      )}
    </Section>
  );
}

interface EventRowProps {
  g: EventGroup;
  site: Site;
  today: number;
  people: Map<string, PersonRow>;
  canEdit: boolean;
  editing: boolean;
  onEdit(on: boolean): void;
  onOpen(): void;
  onSite(): void;
}

function EventRow({ g, site, today, people, canEdit, editing, onEdit, onOpen, onSite }: EventRowProps) {
  const m = g.mark;
  const Icon = KIND_ICON[m.type];
  const date = m.plan ? shortRange(m, today) : shortDay(g.last, today);
  const owner = ownerName(m.owner, people);
  const editable = canEdit && m.type === "planned" && m.item?.item.kind === "node";
  const cols = canEdit ? 5 : 4;
  return (
    <>
      <tr {...rowLinkProps(m.open ? onOpen : () => undefined, { className: `tl-ev ${m.type}${m.state === "overdue" ? " late" : ""}` })}>
        <td className={m.future ? "tl-ev-date future" : "tl-ev-date"}>
          {date}
          {m.future && <span className="tl-future-flag"> · future date</span>}
        </td>
        <td>
          <span className="tl-ev-what" title={m.type === "ems" ? m.detail : undefined}>
            <Icon size={14} aria-hidden className="tl-ev-icon" />
            {m.open ? <RowLink onOpen={onOpen}>{m.label ?? m.title}</RowLink> : <span>{m.label ?? m.title}</span>}
            {g.runs > 1 && (
              <span className="tl-runs" title={`${g.runs} records for this unit, ${shortDay(g.first, today)} – ${shortDay(g.last, today)}`}>
                {g.runs.toLocaleString("en-US")} {m.type === "commissioning" ? "runs" : "records"}
              </span>
            )}
          </span>
          {(owner || m.detail) && <span className="tl-ev-sub">{[owner && `Owner: ${owner}`, m.type !== "ems" && m.detail].filter(Boolean).join(" · ")}</span>}
        </td>
        <td className="tl-ev-site">
          <button type="button" className="tl-link" onClick={(e) => (e.stopPropagation(), onSite())} title={`Only ${siteName(site)}`}>
            {siteName(site)}
          </button>
        </td>
        <td className="tl-ev-st">
          <MarkStatus m={m} />
        </td>
        {canEdit && (
          <td className="tl-ev-act" onClick={(e) => e.stopPropagation()}>
            {editable && !editing && (
              <span className="tl-ev-acts">
                <button type="button" className="btn ghost sm" onClick={() => onEdit(true)}>
                  Reschedule
                </button>
                <RemovePlan m={m} />
              </span>
            )}
          </td>
        )}
      </tr>
      {editing && (
        <tr className="tl-edit-row">
          <td colSpan={cols}>
            <Reschedule m={m} onDone={() => onEdit(false)} />
          </td>
        </tr>
      )}
    </>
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
