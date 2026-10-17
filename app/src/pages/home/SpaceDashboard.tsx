// The space's live dashboard, in the order a person scans it: is this real data, the four numbers,
// what needs me (or one calm line), the space's own work, what changed, then what's due in Tuesday
// for this space. Numbers come from the mirror (dash.ts, fleet.ts); activity, due items and the few
// extra counts are queries that stay quiet when absent. Everything opens something.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRight, CalendarClock, CheckCircle2, ChevronRight, FlaskConical } from "lucide-react";
import { isDesktop } from "../../omega";
import { useOsStatus, useQuery, useTable, type OsStatus } from "../../omega/data";
import { useOperatingSerials } from "../../omega/fleet";
import type { Space } from "../../omega/types";
import { Delayed, useOsGate } from "../../shell/SignInGate";
import { clock, openAccountSettings, syncTone } from "../../shell/osFormat";
import { Code, RowLink, rowLinkProps, SimBadge, Status, Tip, When, Who } from "../../ui/human";
import { openInWindow } from "../embed/embed";
import { loadAudit } from "../glance/data";
import { dataCall } from "../../ui/dataCall";
import { activityRows, foldedText, lookups, type ActivityRow, type AuditEvent } from "./activity";
import {
  ACTIVITY_DEPS, ACTIVITY_MAIN, ACTIVITY_TYPES, activityFrom, buildDash, dashKind, dueRows, isoDay, realOnly, simSentence, sparkBars, spaceHasBoards,
  trendSummary,
  type Bar, type Breakdown, type Dash, type DashKind, type DashList, type ListRow, type SimShare, type Tables, type Target, type Tile, type Trend, type TuesdayItem,
} from "./dash";
import "../../shell/signin.css";
import "./SpaceDashboard.css";

type Open = (to: Target) => void;

/** Re-renders every `ms` so relative times stay true. */
function useNow(ms = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export interface SpaceDashboardProps {
  space: Pick<Space, "id" | "name">;
  open: Open;
  /** Simulated records left out (the tab's `sim=hide`). */
  hideSim?: boolean;
  onHideSim?(hide: boolean): void;
  /** Drawn right under the tiles (Simulations: its machines). */
  belowTiles?: ReactNode;
}

export function SpaceDashboard(props: SpaceDashboardProps) {
  const gate = useOsGate();
  if (gate.state === "signed-out") return <SignedOut />;
  if (!gate.show) return <Delayed><DashSkeleton /></Delayed>;
  return <Live {...props} kind={dashKind(props.space)} status={gate.status} />;
}

function SignedOut() {
  return (
    <section aria-label="Sign in" className="dash-out">
      <span aria-hidden="true" className="os-dot out" />
      <span>Sign in to see this space's live numbers, what needs you and what changed.</span>
      <button type="button" className="btn" onClick={openAccountSettings}>
        Sign in
      </button>
    </section>
  );
}

function DashSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading Omega Star data" className="dash-tiles">
      {[0, 1, 2, 3].map((i) => (
        <div className="card dash-tile dash-tile-sk" key={i}>
          <div className="os-sk" style={{ width: "50%", height: 12 }} />
          <div className="os-sk" style={{ width: "30%", height: 26 }} />
        </div>
      ))}
    </div>
  );
}

function useTables(): Tables {
  const work_orders = useTable("work_orders");
  const ncrs = useTable("ncrs");
  const lots = useTable("lots");
  const stock_levels = useTable("stock_levels");
  const parts = useTable("parts");
  const sites = useTable("sites");
  const commissionings = useTable("commissionings");
  const faults = useTable("faults");
  const installed_assets = useTable("installed_assets");
  const ems_links = useTable("ems_links");
  const machines = useTable("machines");
  return useMemo(
    () => ({ work_orders, ncrs, lots, stock_levels, parts, sites, commissionings, faults, installed_assets, ems_links, machines }),
    [work_orders, ncrs, lots, stock_levels, parts, sites, commissionings, faults, installed_assets, ems_links, machines],
  );
}

/** Changes written by simulation agents in the last hour (null while counting), every 5 min. */
function useSimChanges(on: boolean, agents: readonly { id: string; kind: string }[]): number | null {
  const [n, setN] = useState<number | null>(null);
  const simIds = useMemo(() => new Set(agents.filter((a) => a.kind === "sim").map((a) => a.id)), [agents]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setTick((k) => k + 1), 5 * 60_000);
    return () => clearInterval(t);
  }, [on]);
  useEffect(() => {
    if (!on || !simIds.size) return;
    let alive = true;
    const now = Date.now();
    loadAudit(dataCall({ page: "The Overview", maxAgeMs: 60_000 }), now, 10).then(
      (w) => alive && setN(w.rows.filter((r) => r.agent_id && simIds.has(r.agent_id) && r.action !== "machine.heartbeat" && now - Date.parse(r.occurred_at) <= 3_600_000).length),
      () => alive && setN(null),
    );
    return () => {
      alive = false;
    };
  }, [on, simIds, tick]);
  return n;
}

const FLEET_KINDS = new Set<DashKind>(["deployment", "operations", "generic"]);

function Live({ space, kind, open, status, hideSim, onHideSim, belowTiles }: SpaceDashboardProps & { kind: DashKind; status: OsStatus }) {
  const t = useTables();
  const now = useNow();
  const agents = useTable("agents");
  const operating = useOperatingSerials(FLEET_KINDS.has(kind));
  const simChanges = useSimChanges(kind === "sims", agents);
  const extra = useMemo(() => ({ operating, simChanges, spaceId: space.id }), [operating, simChanges, space.id]);
  const full = useMemo(() => buildDash(kind, t, now, extra), [kind, t, now, extra]);
  const dash = useMemo(() => (hideSim && full.sim?.sim ? buildDash(kind, realOnly(t), now, extra) : full), [hideSim, full, kind, t, now, extra]);
  const listFirst = !dash.tiles.length;
  return (
    <section aria-label="This space now" className="dash">
      {/* R&D has no numbers of its own yet: nothing to say "updated" about. */}
      {(kind !== "rnd" || (full.sim?.sim ?? 0) > 0) && (
        <div className="dash-top">
          {full.sim && full.sim.sim > 0 ? <SimBanner share={full.sim} hidden={!!hideSim} onToggle={full.sim.note || full.sim.sim === full.sim.total ? undefined : onHideSim} /> : <span />}
          <SyncNote status={status} />
        </div>
      )}
      {dash.tiles.length > 0 && (
        <div className="dash-tiles">
          {dash.tiles.map((x) => (
            <StatTile key={x.id} tile={x} open={open} />
          ))}
        </div>
      )}
      {belowTiles}
      {kind !== "rnd" && <Needs dash={dash} open={open} />}
      {(dash.list || dash.breakdown) && (
        <div className="dash-grid">
          {dash.list && <ListCard list={dash.list} open={open} wide={!dash.breakdown} />}
          {dash.breakdown && <BreakdownCard b={dash.breakdown} open={open} />}
        </div>
      )}
      <Activity kind={kind} open={open} hideSim={!!hideSim} quiet={listFirst} />
      <DueSoon spaceId={space.id} open={open} now={now} />
    </section>
  );
}

/** "Updated 18:24", or "Offline · last updated 18:24": one quiet line. */
function SyncNote({ status }: { status: OsStatus }) {
  const tone = syncTone(status);
  const text = tone === "offline" ? `Offline · last updated ${clock(status.lastSyncAt)}` : status.syncing ? "Updating…" : `Updated ${clock(status.lastSyncAt)}`;
  return (
    <span className="dash-sync muted" title="Live from Omega Star">
      <span aria-hidden="true" className={"os-dot " + tone} /> {text}
    </span>
  );
}

// ---------- simulated data ----------

function SimBanner({ share, hidden, onToggle }: { share: SimShare; hidden: boolean; onToggle?(hide: boolean): void }) {
  return (
    <div className="h-simnote dash-sim" role="note">
      <FlaskConical size={14} aria-hidden />
      <span>
        <b>Simulated data</b> · {hidden ? `${share.sim.toLocaleString("en-US")} simulated ${share.noun} hidden; showing only real ones.` : simSentence(share)}
      </span>
      {onToggle && (
        <button type="button" className="btn ghost h-simnote-btn" aria-pressed={hidden} onClick={() => onToggle(!hidden)}>
          {hidden ? "Show simulated" : "Hide simulated"}
        </button>
      )}
    </div>
  );
}

// ---------- tiles ----------

const fmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function StatTile({ tile, open }: { tile: Tile; open: Open }) {
  const tone = tile.value ? tile.tone : "";
  const body = (
    <>
      <span className="dash-tile-label">
        {tone ? <span aria-hidden="true" className={"dash-dot " + tone} /> : null}
        {tile.label}
      </span>
      <span className={"dash-tile-value" + (tile.value === null ? " none" : "")}>{tile.value === null ? "—" : fmt.format(tile.value)}</span>
      <span className="dash-tile-sub muted">{tile.sub}</span>
      {tile.trend ? <Spark trend={tile.trend} /> : null}
      {tile.to || tile.anchor ? <ArrowRight aria-hidden="true" className="dash-go" size={14} /> : null}
    </>
  );
  const go = tile.to ? () => open(tile.to!) : tile.anchor ? () => document.getElementById(tile.anchor!)?.scrollIntoView?.({ behavior: "smooth", block: "start" }) : null;
  if (!go)
    return (
      <div className="card dash-tile static" title={tile.hint}>
        {body}
      </div>
    );
  return (
    <button type="button" className="card dash-tile" onClick={go} title={tile.hint}>
      {body}
    </button>
  );
}

const DAY_FMT = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

const SPARK_W = 98;
const SPARK_H = 22;
const SPARK_GAP = 2;
const VIEWBOX = "0 0 " + SPARK_W + " " + SPARK_H;

/** 14 daily bars: older days recede, today in the space colour. */
export function Spark({ trend }: { trend: Trend }) {
  const bars = sparkBars(trend.days, SPARK_W, SPARK_H, SPARK_GAP);
  const day0 = Date.now() - (trend.days.length - 1) * 86_400_000;
  return (
    <svg aria-label={trendSummary(trend)} className="dash-spark" role="img" width={SPARK_W} height={SPARK_H} viewBox={VIEWBOX}>
      <title>{trendSummary(trend)}</title>
      {bars.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={1} className={r.cls}>
          <title>{DAY_FMT.format(day0 + i * 86_400_000) + ": " + r.v + " " + trend.what}</title>
        </rect>
      ))}
    </svg>
  );
}

// ---------- rows ----------

function Row({ r, open }: { r: ListRow; open: Open }) {
  return (
    <li {...rowLinkProps(() => open(r.to), { className: "dash-row" })}>
      <span className="dash-row-text">
        <span className="dash-row-title">
          <RowLink onOpen={() => open(r.to)}>{r.title}</RowLink>
          {r.sim && <SimBadge compact scenario={r.scenario} />}
          {r.code && <Code value={r.code} className="dash-row-code" />}
        </span>
        <span className="dash-row-meta muted">{r.meta}</span>
      </span>
      {r.badge &&
        (r.badge.entity ? (
          <Status entity={r.badge.entity} value={r.badge.value} field={r.badge.field} className="dash-row-badge" />
        ) : r.badge.hint ? (
          <Tip content={r.badge.hint}>
            <span className={"pill h-status dash-row-badge" + (r.badge.tone ? " " + r.badge.tone : "")} tabIndex={0}>
              <span className="h-dot" aria-hidden />
              {r.badge.label}
            </span>
          </Tip>
        ) : (
          <Status value={r.badge.label} label={r.badge.label} tone={r.badge.tone || "neutral"} className="dash-row-badge" />
        ))}
    </li>
  );
}

function Needs({ dash, open }: { dash: Dash; open: Open }) {
  if (!dash.needs.length)
    return (
      <p className="dash-calm" role="status">
        <CheckCircle2 size={15} aria-hidden /> {dash.calm}
      </p>
    );
  const n = dash.needs.length + dash.needsMore;
  return (
    <section className="card dash-card dash-needs" aria-labelledby="dash-needs-h">
      <div className="home-section-head">
        <h3 className="home-h" id="dash-needs-h">
          Needs you <span className="dash-n">({n})</span>
        </h3>
        <button type="button" className="btn ghost dash-more" onClick={() => open(dash.needsTo)}>
          {dash.needsMore ? `${dash.needsMore} more` : "Open"} <ArrowRight aria-hidden="true" size={14} />
        </button>
      </div>
      <ul className="dash-rows">
        {dash.needs.map((r) => (
          <Row key={r.id} r={r} open={open} />
        ))}
      </ul>
    </section>
  );
}

function ListCard({ list, open, wide }: { list: DashList; open: Open; wide: boolean }) {
  return (
    <section className={wide ? "card dash-card dash-wide" : "card dash-card"}>
      <div className="home-section-head">
        <h3 className="home-h">{list.title}</h3>
        <button type="button" className="btn ghost dash-more" onClick={() => open(list.to)}>
          {list.more ? `${list.more} more` : "Open"} <ArrowRight aria-hidden="true" size={14} />
        </button>
      </div>
      {list.rows.length === 0 ? (
        <p className="muted dash-empty">{list.empty}</p>
      ) : (
        <ul className="dash-rows">
          {list.rows.map((r) => (
            <Row key={r.id} r={r} open={open} />
          ))}
        </ul>
      )}
    </section>
  );
}

function BreakdownCard({ b, open }: { b: Breakdown; open: Open }) {
  const max = Math.max(1, ...b.bars.map((x) => x.value));
  return (
    <section className="card dash-card">
      <h3 className="home-h">{b.title}</h3>
      <ul className="dash-bars">
        {b.bars.map((x) => (
          <li key={x.key}>
            <BarRow bar={x} max={max} open={open} />
          </li>
        ))}
      </ul>
      {b.note && <p className="muted dash-bars-note">{b.note}</p>}
    </section>
  );
}

function BarRow({ bar, max, open }: { bar: Bar; max: number; open: Open }) {
  return (
    <button aria-label={bar.label + ": " + bar.value} type="button" className={"dash-bar " + bar.tone} onClick={() => open(bar.to)}>
      <span className="dash-bar-label">{bar.label}</span>
      <span aria-hidden="true" className="dash-bar-track">
        <span style={{ width: (100 * bar.value) / max + "%" }} />
      </span>
      <span className="dash-bar-value num">{bar.value}</span>
      <ChevronRight aria-hidden="true" size={13} className="dash-bar-go" />
    </button>
  );
}

// ---------- what changed (GET /audit) ----------

/** The last good answer, kept while a newer key loads (the window moves every 50 seqs). */
function useSticky<T>(v: T | undefined): T | undefined {
  const last = useRef(v);
  if (v !== undefined) last.current = v;
  return last.current;
}

function useLookups() {
  const sites = useTable("sites");
  const lots = useTable("lots");
  const parts = useTable("parts");
  const work_orders = useTable("work_orders");
  const commissionings = useTable("commissionings");
  const ems_links = useTable("ems_links");
  const faults = useTable("faults");
  const machines = useTable("machines");
  const locations = useTable("locations");
  const functional_locations = useTable("functional_locations");
  const people = useTable("people");
  const agents = useTable("agents");
  return useMemo(
    () => lookups({ sites, lots, parts, work_orders, commissionings, ems_links, faults, machines, locations, functional_locations, people, agents }),
    [sites, lots, parts, work_orders, commissionings, ems_links, faults, machines, locations, functional_locations, people, agents],
  );
}

function Activity({ kind, open, hideSim, quiet }: { kind: DashKind; open: Open; hideSim: boolean; quiet: boolean }) {
  const { seq } = useOsStatus();
  const types = ACTIVITY_TYPES[kind];
  const on = types.length > 0 && seq > 0;
  const q = useQuery<{ items: AuditEvent[] }>(on ? "/audit" : null, { after_seq: activityFrom(seq), limit: 200 }, { types: ACTIVITY_DEPS, maxAgeMs: 30_000 });
  const recent = useSticky(q.data?.items);
  const L = useLookups();
  const keep = useMemo(() => {
    const sims = kind === "sims";
    return (e: AuditEvent) =>
      types.includes(e.entity_type) && e.action !== "machine.heartbeat" && (!sims || (!!e.agent_id && L.agents.get(e.agent_id)?.kind === "sim"));
  }, [types, kind, L]);
  const none = !!recent && !recent.some(keep);
  const older = useQuery<{ items: AuditEvent[] }>(none && kind !== "sims" ? "/audit" : null, { entity_type: ACTIVITY_MAIN[kind], limit: 20 }, { types: ACTIVITY_DEPS, maxAgeMs: 60_000 });
  const events = none ? (older.data?.items ?? (older.loading ? undefined : recent)) : recent;
  const rows = useMemo(() => {
    const all = activityRows(events ?? [], keep, L, hideSim || kind === "rnd" ? 20 : 6);
    return (hideSim || kind === "rnd" ? all.filter((r) => !r.sim) : all).slice(0, 6);
  }, [events, keep, L, hideSim, kind]);
  if (!events || !on) return null;
  if (!rows.length && (kind === "rnd" || quiet)) return null;
  return (
    <section className="card dash-card dash-acts" aria-labelledby="dash-act-h">
      <div className="home-section-head">
        <h3 className="home-h" id="dash-act-h">
          {kind === "sims" ? "What the sims wrote" : "What changed"}
        </h3>
        <button type="button" className="btn ghost dash-more" onClick={() => open({ kind: "changewatch" })}>
          All changes <ArrowRight aria-hidden="true" size={14} />
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="muted dash-empty">Nothing changed here lately.</p>
      ) : (
        <ul className="dash-activity">
          {rows.map((r) => (
            <ActivityLine key={r.id} r={r} open={open} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ActivityLine({ r, open }: { r: ActivityRow; open: Open }) {
  const more = foldedText(r);
  const text = (
    <>
      {r.text}
      {more && <span className="muted"> · {more}</span>}
    </>
  );
  const meta = (
    <span className="dash-act-meta">
      <Who actor={r.actor} compact />
      <When ts={r.at} sim={r.sim} />
      {r.sim && r.actor.agentKind !== "sim" && <SimBadge compact scenario={r.scenario} />}
      {r.code && <Code value={r.code} />}
    </span>
  );
  if (!r.to)
    return (
      <li className="dash-act">
        <span className="dash-act-text">{text}</span>
        {meta}
      </li>
    );
  const to = r.to;
  return (
    <li {...rowLinkProps(() => open(to), { className: "dash-act" })}>
      <span className="dash-act-text">
        <RowLink onOpen={() => open(to)}>{text}</RowLink>
      </span>
      {meta}
    </li>
  );
}

// ---------- due in Tuesday (this space's boards only) ----------

interface TuesdayStatus {
  enabled?: boolean;
  identity?: string;
}

const DUE_MAX = 4;

function DueSoon({ spaceId, open, now }: { spaceId: string; open: Open; now: number }) {
  const mapped = spaceHasBoards(spaceId);
  const st = useQuery<TuesdayStatus>(mapped ? "/tuesday/status" : null, undefined, { maxAgeMs: 300_000 });
  const on = mapped && st.data?.enabled === true && st.data.identity !== "off";
  const due = isoDay(now, 14);
  const q = useQuery<{ items: TuesdayItem[] }>("/tuesday/my-items", { due_before: due }, { enabled: on, types: ["tuesday_links"], maxAgeMs: 120_000 });
  const linkable = useMemo(() => new Set(["lot", "work_order", "serial", "ncr", "fault", "site", "commissioning", "installed_asset", "part"]), []);
  const rows = useMemo(() => dueRows(q.data?.items ?? [], now, spaceId, linkable), [q.data, now, spaceId, linkable]);
  if (!on || !q.data || !rows.length) return null;
  const overdue = rows.filter((r) => r.overdue).length;
  const mine = () => open({ kind: "tuesday.mine" });
  const go = (r: (typeof rows)[number]) => (r.to ? open(r.to) : r.url ? void openInWindow(r.url, r.title, isDesktop) : mine());
  const shown = rows.slice(0, DUE_MAX);
  return (
    <section aria-labelledby="dash-due-h" className="dash-due">
      <div className="home-section-head">
        <h3 className={"home-h" + (overdue ? " dash-due-overdue" : "")} id="dash-due-h">
          <CalendarClock aria-hidden="true" size={15} /> {overdue
            ? `Overdue (${overdue})${overdue < rows.length ? ` · ${rows.length - overdue} due soon` : ""}`
            : `Due in the next 2 weeks (${rows.length})`}
        </h3>
        <button type="button" className="btn ghost dash-more" onClick={mine}>
          {rows.length > DUE_MAX ? `${rows.length - DUE_MAX} more in My Tuesday` : "My Tuesday"} <ArrowRight aria-hidden="true" size={14} />
        </button>
      </div>
      <ul className="dash-due-row">
        {shown.map((r) => (
          <li key={r.key}>
            <button type="button" className="card dash-due-card" onClick={() => go(r)} title={r.to ? "Open the linked record" : "Open in Tuesday"}>
              <span className={"dash-due-when " + r.tone}>{r.due}</span>
              <span className="dash-due-title">{r.title}</span>
              <span className="dash-due-meta muted">{[r.board, r.status].filter(Boolean).join(" · ")}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
