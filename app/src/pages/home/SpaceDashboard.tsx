// The space's live dashboard: counts, a breakdown and a to-look-at list from the mirror (no fetch);
// Tuesday "due soon" and recent activity are queries that stay quiet when absent. Everything opens.

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CalendarClock } from "lucide-react";
import { isDesktop } from "../../omega";
import { useOsStatus, useQuery, useTable, type OsStatus } from "../../omega/data";
import type { Space } from "../../omega/types";
import { Delayed, useOsGate } from "../../shell/SignInGate";
import { clock, openAccountSettings, syncLabel, syncTone } from "../../shell/osFormat";
import { openInWindow } from "../embed/embed";
import {
  ACTIVITY_DEPS, ACTIVITY_MAIN, ACTIVITY_TYPES, activityFrom, activityRows, buildDash, dashKind, dueRows, entityLabels, isoDay, sparkBars, trendSummary,
  type AuditEvent, type Namer, type Bar, type Breakdown, type DashKind, type DashList, type Target, type Tile, type Trend, type TuesdayItem,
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

export function SpaceDashboard({ space, open }: { space: Pick<Space, "id" | "name">; open: Open }) {
  const gate = useOsGate();
  if (gate.state === "signed-out" || gate.state === "skipped") return <SignedOut />;
  if (!gate.show) return <Delayed><DashSkeleton /></Delayed>;
  return <Live kind={dashKind(space)} open={open} status={gate.status} />;
}

function SignedOut() {
  return (
    <section aria-label="Omegastar" className="dash-out">
      <span aria-hidden="true" className="os-dot out" />
      <span>Sign in to Omegastar to see this space's live numbers, what's due and what changed.</span>
      <button type="button" className="btn" onClick={openAccountSettings}>
        Sign in
      </button>
    </section>
  );
}

function DashSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading Omegastar data" className="dash-tiles">
      {[0, 1, 2, 3].map((i) => (
        <div className="card dash-tile dash-tile-sk" key={i}>
          <div className="os-sk" style={{ width: "50%", height: 12 }} />
          <div className="os-sk" style={{ width: "30%", height: 26 }} />
        </div>
      ))}
    </div>
  );
}

function useTables() {
  return {
    work_orders: useTable("work_orders"),
    ncrs: useTable("ncrs"),
    lots: useTable("lots"),
    stock_levels: useTable("stock_levels"),
    parts: useTable("parts"),
    sites: useTable("sites"),
    commissionings: useTable("commissionings"),
    faults: useTable("faults"),
    installed_assets: useTable("installed_assets"),
  };
}

function Live({ kind, open, status }: { kind: DashKind; open: Open; status: OsStatus }) {
  const t = useTables();
  const now = useNow();
  const { work_orders, ncrs, lots, stock_levels, parts, sites, commissionings, faults, installed_assets } = t;
  const dash = useMemo(
    () => buildDash(kind, { work_orders, ncrs, lots, stock_levels, parts, sites, commissionings, faults, installed_assets }, now),
    [kind, now, work_orders, ncrs, lots, stock_levels, parts, sites, commissionings, faults, installed_assets],
  );
  const labels = useMemo(
    () => entityLabels({ ncrs, lots, work_orders, faults, sites, parts, commissionings }),
    [ncrs, lots, work_orders, faults, sites, parts, commissionings],
  );
  return (
    <section aria-label="Live from Omegastar" className="dash">
      <div className="home-section-head">
        <h2 className="home-h">Live from Omegastar</h2>
        <SyncNote status={status} />
      </div>
      <div className="dash-tiles">
        {dash.tiles.map((x) => (
          <StatTile key={x.id} tile={x} open={open} />
        ))}
      </div>
      <DueSoon open={open} now={now} />
      <div className="dash-grid">
        <ListCard list={dash.list} open={open} wide={!dash.breakdown} />
        {dash.breakdown && <BreakdownCard b={dash.breakdown} open={open} />}
        <Activity kind={kind} open={open} now={now} labels={labels} />
      </div>
    </section>
  );
}

function SyncNote({ status }: { status: OsStatus }) {
  const tone = syncTone(status);
  const lead = tone === "offline" ? "Offline · data from" : syncLabel(status) + " ·";
  return (
    <span className="dash-sync muted">
      <span aria-hidden="true" className={"os-dot " + tone} /> {lead} {clock(status.lastSyncAt)}
    </span>
  );
}

// ---------- tiles ----------

const fmt = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

function StatTile({ tile, open }: { tile: Tile; open: Open }) {
  const tone = tile.value > 0 ? tile.tone : "";
  return (
    <button type="button" className="card dash-tile" onClick={() => open(tile.to)}>
      <span className="dash-tile-label">
        {tone ? <span aria-hidden="true" className={"dash-dot " + tone} /> : null}
        {tile.label}
      </span>
      <span className="dash-tile-value">{fmt.format(tile.value)}</span>
      <span className="dash-tile-sub muted">{tile.sub}</span>
      {tile.trend ? <Spark trend={tile.trend} /> : null}
      <ArrowRight aria-hidden="true" className="dash-go" size={14} />
    </button>
  );
}

const DAY_FMT = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

const SPARK_W = 98;
const SPARK_H = 26;
const SPARK_GAP = 2;
const VIEWBOX = "0 0 " + SPARK_W + " " + SPARK_H;

/** 14 daily bars: older days recede, today in the space colour. */
export function Spark({ trend }: { trend: Trend }) {
  const bars = sparkBars(trend.days, SPARK_W, SPARK_H, SPARK_GAP);
  const day0 = Date.now() - (trend.days.length - 1) * 86_400_000;
  return (
    <svg aria-label={trendSummary(trend)} className="dash-spark" role="img" width={SPARK_W} height={SPARK_H} viewBox={VIEWBOX}>
      {bars.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={1} className={r.cls}>
          <title>{DAY_FMT.format(day0 + i * 86_400_000) + ": " + r.v + " " + trend.what}</title>
        </rect>
      ))}
    </svg>
  );
}

// ---------- the list and the breakdown ----------

function ListCard({ list, open, wide }: { list: DashList; open: Open; wide: boolean }) {
  const more = list.more ? list.more + " more" : "Open";
  return (
    <section className={wide ? "card dash-card dash-wide" : "card dash-card"}>
      <div className="home-section-head">
        <h3 className="home-h">{list.title}</h3>
        <button type="button" className="btn ghost dash-more" onClick={() => open(list.to)}>
          {more} <ArrowRight aria-hidden="true" size={14} />
        </button>
      </div>
      {list.rows.length === 0 ? (
        <p className="muted dash-empty">{list.empty}</p>
      ) : (
        <ul className="dash-rows">
          {list.rows.map((r) => (
            <li key={r.id}>
              <button type="button" className="dash-row" onClick={() => open(r.to)}>
                {r.badge ? <span className={"dash-badge " + r.badge.tone}>{r.badge.label}</span> : null}
                <span className="dash-row-text">
                  <span className="dash-row-title">{r.title}</span>
                  <span className="dash-row-meta muted">{r.meta}</span>
                </span>
              </button>
            </li>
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
    </button>
  );
}

// ---------- recent activity (GET /audit) ----------

/** The last good answer, kept while a newer key loads (the window moves every 50 seqs). */
function useSticky<T>(v: T | undefined): T | undefined {
  const last = useRef(v);
  if (v !== undefined) last.current = v;
  return last.current;
}

function useNamer(labels: Map<string, string>): Namer {
  const people = useTable("people");
  const agents = useTable("agents");
  return useMemo(() => {
    const p = new Map(people.map((x) => [x.id, x.name || x.email]));
    const a = new Map(agents.map((x) => [x.id, x.name]));
    const who = (pid: string | null, aid: string | null) => {
      const person = (pid && p.get(pid)) || "";
      const via = (aid && a.get(aid)) || "";
      if (person && via) return `${person} via ${via}`;
      return person || via || "Omegastar";
    };
    return { who, label: (type: string, id: string) => labels.get(`${type}:${id}`) ?? "" };
  }, [people, agents, labels]);
}

function Activity({ kind, open, now, labels }: { kind: DashKind; open: Open; now: number; labels: Map<string, string> }) {
  const { seq } = useOsStatus();
  const q = useQuery<{ items: AuditEvent[] }>("/audit", { after_seq: activityFrom(seq), limit: 200 }, { types: ACTIVITY_DEPS, maxAgeMs: 30_000, enabled: seq > 0 });
  const recent = useSticky(q.data?.items);
  const quiet = !!recent && !recent.some((e) => ACTIVITY_TYPES[kind].includes(e.entity_type));
  const older = useQuery<{ items: AuditEvent[] }>(quiet ? "/audit" : null, { entity_type: ACTIVITY_MAIN[kind], limit: 6 }, { types: ACTIVITY_DEPS, maxAgeMs: 60_000 });
  const events = quiet ? (older.data?.items ?? (older.loading ? undefined : recent)) : recent;
  const names = useNamer(labels);
  const rows = useMemo(() => activityRows(events ?? [], ACTIVITY_TYPES[kind], names, now), [events, kind, names, now]);
  if (!events) return null;
  return (
    <section className="card dash-card dash-wide">
      <h3 className="home-h">Recent activity</h3>
      {rows.length === 0 ? (
        <p className="muted dash-empty">Nothing recent here.</p>
      ) : (
        <ul className="dash-activity">
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" className="dash-act" disabled={!r.to} onClick={() => r.to && open(r.to)}>
                <span className="dash-act-text">
                  <span className="muted">{r.what}</span> {r.name && <b>{r.name}</b>} {r.detail}
                </span>
                <span className="dash-act-meta muted">
                  {r.who} · {r.when}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- due soon (Tuesday) ----------

interface TuesdayStatus {
  enabled?: boolean;
  identity?: string;
}

function DueSoon({ open, now }: { open: Open; now: number }) {
  const st = useQuery<TuesdayStatus>("/tuesday/status", undefined, { maxAgeMs: 300_000 });
  const on = st.data?.enabled === true && st.data.identity !== "off";
  const due = isoDay(now, 14);
  const q = useQuery<{ items: TuesdayItem[] }>("/tuesday/my-items", { due_before: due }, { enabled: on, types: ["tuesday_links"], maxAgeMs: 120_000 });
  const rows = useMemo(() => dueRows(q.data?.items ?? [], now), [q.data, now]);
  if (!on || !q.data) return null;
  const mine = () => open({ kind: "tuesday.mine" });
  const go = (r: (typeof rows)[number]) => (r.to ? open(r.to) : r.url ? void openInWindow(r.url, r.title, isDesktop) : mine());
  return (
    <section aria-label="Due soon in Tuesday" className="dash-due">
      <div className="home-section-head">
        <h3 className="home-h">
          <CalendarClock aria-hidden="true" size={15} /> Due soon
        </h3>
        <button type="button" className="btn ghost dash-more" onClick={mine}>
          My Tuesday <ArrowRight aria-hidden="true" size={14} />
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="muted dash-empty">Nothing of yours is due in Tuesday in the next two weeks.</p>
      ) : (
        <ul className="dash-due-row">
          {rows.map((r) => (
            <li key={r.key}>
              <button type="button" className="card dash-due-card" onClick={() => go(r)} title={r.to ? "Open the linked record" : "Open in Tuesday"}>
                <span className={"dash-due-when " + r.tone}>{r.due}</span>
                <span className="dash-due-title">{r.title}</span>
                <span className="dash-due-meta muted">{[r.board, r.status].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
