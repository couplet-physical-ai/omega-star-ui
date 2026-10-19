// Work orders: where every build is, and which ones need someone. The strip is the build process
// (Not started → In build → Built, with stuck and open-NCR badges); the list below groups builds by
// their run (Show all), by the station they're at (In build), by run (Not started) or by the week
// they were built (Built). One line per unit; the work order number is its hover; a unit opens its traveler.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useTable, type Page, type WorkOrderStatus } from "../../../omega/data";
import { duration, NoMatches } from "../../../ui/human";
import { Badge, GroupedList, Meter, mixOf, StageStrip, stageParam, type GroupDef, type ListRow, type Mix, type Tone } from "../../../ui/flow";
import { ViewHead, type ViewProps } from "./LiveView";
import { BUILD_STAGES, buildPosition, routeFor, STAGE_BADGE, isStuck, positionWords, runOf, shortDay, stationRoute, stationShort, STAGE_KEYS, unitTitle, weekOf, type Position } from "./build";
import { filterWos, travelerRows, woElapsed, woIsSim, woRows, woSheetTable, type StepExecution, type WoRow } from "./model";
import { useMfgData } from "./useMfgData";

/** In-progress builds whose steps are fetched to say which station they're at (the rest say how long). */
const MAX_PROBES = 40;
/** A list this short opens every group (§1.4: ≤ 15 rows may be flat). */
const SMALL = 15;

/** "Built in 21 min", "2 h so far", "Opened Oct 16", "Called off". */
export function progressWords(r: WoRow, now = Date.now()): string {
  const t = woElapsed(r.wo, now);
  if (r.wo.status === "open") return r.wo.created_at ? `Opened ${shortDay(r.wo.created_at)}` : "Not started";
  if (r.wo.status === "cancelled") return t === null ? "Called off" : `Stopped after ${duration(t)}`;
  if (t === null) return r.wo.status === "complete" ? (r.wo.completed_at ? `Built ${shortDay(r.wo.completed_at)}` : "Built") : "Started";
  if (r.wo.status === "complete") return t < 1000 ? "Built in under a second" : `Built in ${duration(t)}`;
  return `${duration(t)} so far`;
}

interface Flag {
  label: string;
  tone: Tone;
  tip: string;
}

/** Fetches one build's steps (cached, refreshed when steps are recorded) and hands them up. */
function StepsProbe({ id, onSteps }: { id: string; onSteps(id: string, steps: StepExecution[]): void }) {
  const q = useQuery<Page<StepExecution>>("/step-executions", { work_order_id: id, limit: 200 }, { maxAgeMs: 30_000, types: ["step_executions"] });
  useEffect(() => {
    if (q.data) onSteps(id, travelerRows(q.data.items));
  }, [q.data, id, onSteps]);
  return null;
}

/** Rows bucketed by `key`, buckets in first-seen order, rows in input order. */
function bucket<T>(items: readonly T[], key: (t: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const b = out.get(k);
    if (b) b.push(it);
    else out.set(k, [it]);
  }
  return out;
}

export function WorkOrdersView(view: ViewProps) {
  const { params, setParams, go } = view;
  const d = useMfgData();
  const wos = useTable("work_orders");
  const ncrs = useTable("ncrs");
  const all = useMemo(() => woRows(wos, d), [wos, d]);
  const now = Date.now();
  // `status=` is the old links' name for the stage (it still works; picking a stage drops it).
  const [rawStage] = stageParam(params, setParams, STAGE_KEYS.includes(params.status ?? "") ? params.status : null);
  const setStage = (v: string | null) => setParams({ stage: v ?? "", status: "" });
  const stage = rawStage && STAGE_KEYS.includes(rawStage) ? (rawStage as WorkOrderStatus) : null;
  const hideSim = params.sim === "hide";

  // Search types into local state; the tab params follow after a pause.
  const [q, setQ] = useState(params.q ?? "");
  useEffect(() => setQ(params.q ?? ""), [params.q]);
  useEffect(() => {
    if ((params.q ?? "") === q) return;
    const t = window.setTimeout(() => setParams({ q }), 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const simCount = useMemo(() => all.filter(woIsSim).length, [all]);
  const mixed = simCount > 0 && simCount < all.length;
  const base = useMemo(() => (hideSim && mixed ? all.filter((r) => !woIsSim(r)) : all), [all, hideSim, mixed]);

  // Where the builds in progress are: their steps, and the route of a finished build of the same revision.
  const [stepsBy, setStepsBy] = useState<ReadonlyMap<string, StepExecution[]>>(new Map());
  const onSteps = useCallback((id: string, s: StepExecution[]) => setStepsBy((m) => (m.get(id) === s ? m : new Map(m).set(id, s))), []);
  const building = useMemo(() => base.filter((r) => r.wo.status === "in_progress").slice(0, MAX_PROBES), [base]);
  const templates = useMemo(() => {
    const out = new Map<string, WoRow>();
    for (const r of building) {
      const t = routeFor(all, r);
      if (t) out.set(r.key, t);
    }
    return out;
  }, [building, all]);
  const probeIds = useMemo(() => [...new Set([...building.map((r) => r.key), ...[...templates.values()].map((t) => t.key)])], [building, templates]);
  const positions = useMemo(() => {
    const out = new Map<string, Position>();
    for (const r of building) {
      const steps = stepsBy.get(r.key);
      if (!steps) continue;
      const tpl = templates.get(r.key);
      const tsteps = tpl ? stepsBy.get(tpl.key) : undefined;
      out.set(r.key, buildPosition(steps, tsteps ? stationRoute(tsteps) : null, d));
    }
    return out;
  }, [building, templates, stepsBy, d]);

  // What needs someone: stuck builds, a failed step while building, an open quality report on a built unit.
  const openNcr = useMemo(() => new Set(ncrs.filter((n) => n.status !== "closed" && n.serial_id).map((n) => n.serial_id!)), [ncrs]);
  const flag = (r: WoRow): Flag | null => {
    if (isStuck(r.wo, now)) return { label: "Stuck", tone: "warn", tip: "Nothing has moved for 2 days" };
    if (r.wo.status === "in_progress" && stepsBy.get(r.key)?.some((s) => s.result === "fail")) return { label: "Failed check", tone: "bad", tip: "A step on its traveler failed" };
    if (r.wo.status === "complete" && r.wo.serial_id && openNcr.has(r.wo.serial_id)) return { label: "Open NCR", tone: "warn", tip: "An open quality report on this unit" };
    return null;
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = { open: 0, in_progress: 0, complete: 0, stuck: 0, ncr: 0 };
    for (const r of base) {
      c[r.wo.status] = (c[r.wo.status] ?? 0) + 1;
      if (isStuck(r.wo, now)) c.stuck++;
      if (r.wo.status === "complete" && r.wo.serial_id && openNcr.has(r.wo.serial_id)) c.ncr++;
    }
    return c;
    // `now` moves every render; the counts follow the data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, openNcr]);

  const filtered = useMemo(() => filterWos(base, q, stage ?? ""), [base, q, stage]);

  const row = (r: WoRow, withRun: boolean, fact: "station" | "time", group?: string): ListRow => {
    const f = flag(r);
    const sb = !stage && r.wo.status !== "complete" ? STAGE_BADGE[r.wo.status] : undefined;
    const pos = positions.get(r.key);
    return {
      key: r.key,
      title: unitTitle(r, withRun, group),
      badge: f ? <Badge tone={f.tone} plain tip={f.tip}>{f.label}</Badge> : sb ? <Badge tone={sb.tone} plain>{sb.label}</Badge> : undefined,
      fact: fact === "station" && r.wo.status === "in_progress" && pos?.total ? <Meter value={pos.passed} max={pos.total} label={positionWords(pos)} /> : progressWords(r, now),
      hint: `${r.wo.wo_number}: opens its traveler`,
      sim: mixed && woIsSim(r),
      onOpen: () => go("traveler", { wo: r.key, step: "" }),
    };
  };
  const mixRuns = (rs: readonly WoRow[]) => {
    const first = runOf(rs[0]).detail;
    return rs.some((r) => runOf(r).detail !== first);
  };
  const attentionMix = (rs: readonly WoRow[], extra?: (r: WoRow) => { label: string; tone?: Tone } | null): Mix[] =>
    mixOf(rs, (r) => {
      const f = flag(r);
      return f ? { label: f.label.toLowerCase(), tone: f.tone } : (extra?.(r) ?? null);
    });

  const groups: GroupDef[] = useMemo(() => {
    let out: GroupDef[];
    if (stage === "in_progress") {
      // Where each build is now: grouped by its station, in route order.
      const key = (r: WoRow) => {
        const p = positions.get(r.key);
        if (!p) return stepsBy.has(r.key) ? "st:none" : "st:?";
        return p.station ? `st:${p.station}` : p.where ? `at:${p.where}` : p.total !== null ? "st:done" : "st:none";
      };
      const b = bucket(filtered, key);
      out = [...b.entries()]
        .map(([k, rs]) => {
          const p = positions.get(rs[0].key);
          const label = k === "st:?" ? "In build" : k === "st:none" ? "No step recorded yet" : k === "st:done" ? "Last station done" : k.startsWith("at:") ? k.slice(3) : stationShort(k.slice(3));
          return { key: k, label, rows: rs.map((r) => row(r, true, "time")), fact: p ? positionWords(p) : undefined, mix: attentionMix(rs), attention: rs.some((r) => !!flag(r)), _at: p?.passed ?? -1 };
        })
        .sort((a, b) => a._at - b._at);
    } else if (stage === "complete") {
      // Built: by the week they were finished, newest first; only this week starts open.
      const sorted = [...filtered].sort((a, b) => (b.wo.completed_at ?? "").localeCompare(a.wo.completed_at ?? ""));
      const b = bucket(sorted, (r) => weekOf(r.wo.completed_at, now).key);
      out = [...b.entries()].map(([k, rs]) => {
        const w = weekOf(rs[0].wo.completed_at, now);
        const times = rs.map((r) => woElapsed(r.wo, now)).filter((t): t is number => t !== null);
        const avg = times.length >= 3 ? times.reduce((s, t) => s + t, 0) / times.length : null;
        return { key: `wk:${k}`, label: w.label, rows: rs.map((r) => row(r, true, "time")), fact: avg !== null ? `Avg ${duration(avg)}` : undefined, mix: attentionMix(rs), attention: rs.some((r) => !!flag(r)), open: w.label === "This week" };
      });
    } else {
      // Show all and Not started: by the run the builds belong to (Middle East, Live demo…).
      const b = bucket(filtered, (r) => runOf(r).key);
      const active = (r: WoRow) => r.wo.status === "in_progress" || r.wo.status === "open";
      const latest = (rs: readonly WoRow[]) => rs.reduce((m, r) => (r.wo.updated_at > m ? r.wo.updated_at : m), "");
      out = [...b.entries()]
        .map(([k, rs]) => {
          const built = rs.filter((r) => r.wo.status === "complete").length;
          const attention = rs.some((r) => !!flag(r));
          const withRun = mixRuns(rs);
          const label = runOf(rs[0]).label;
          return {
            key: `${stage ?? "all"}:${k}`,
            label,
            // The group names the run family: each row says only its run ("Run 6 · P3 #0001").
            rows: rs.map((r) => row(r, withRun, "station", label)),
            mix: attentionMix(rs, stage ? undefined : (r) => (r.wo.status === "in_progress" ? { label: "in build", tone: "info" } : r.wo.status === "open" ? { label: "not started", tone: "neutral" } : null)),
            fact: stage === "open" ? undefined : <Meter value={built} max={rs.length} label={`${built} of ${rs.length} built`} />,
            attention,
            _rank: (attention ? 0 : 2) + (rs.some(active) ? 0 : 1),
            _latest: latest(rs),
          };
        })
        .sort((a, b) => a._rank - b._rank || b._latest.localeCompare(a._latest));
    }
    // Short lists open whole; with nothing to look at, a list of one or two groups opens its first.
    const total = out.reduce((n, g) => n + g.rows.length, 0);
    if (total <= SMALL) out = out.map((g) => ({ ...g, open: true }));
    else if (out.length <= 2 && !out.some((g) => g.attention)) out = out.map((g, i) => (i === 0 ? { ...g, open: true } : g));
    return out;
    // flag/row read stepsBy, positions, openNcr, mixed, go; all listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, stage, positions, stepsBy, openNcr, mixed, go]);

  const allSim = all.length > 0 && simCount === all.length;
  const filteredOut = base.length > 0 && filtered.length === 0;

  return (
    <>
      {probeIds.map((id) => (
        <StepsProbe key={id} id={id} onSteps={onSteps} />
      ))}
      <ViewHead
        view={view}
        title="Work orders"
        sim={allSim}
        badge={counts.stuck > 0 ? <Badge tone="warn" count={counts.stuck} tip="In build, and nothing has moved for 2 days">stuck</Badge> : null}
        tip="Every build from start to done. A build is stuck when nothing has moved for 2 days."
        exp={{ name: "Work orders", what: "Work orders", table: () => woSheetTable(filtered), rows: filtered.length }}
        tools={
          <>
            {mixed && (
              <label className="mfg-check">
                <input type="checkbox" checked={hideSim} onChange={(e) => setParams({ sim: e.target.checked ? "hide" : "" })} /> Hide simulated
              </label>
            )}
            <input className="field mfg-search" type="search" aria-label="Search work orders" placeholder="Search units, runs" value={q} onChange={(e) => setQ(e.target.value)} />
          </>
        }
      />
      <StageStrip
        label="Build stages"
        noun="build"
        value={stage}
        onSelect={setStage}
        stages={BUILD_STAGES.map((s) => ({
          key: s.key,
          label: s.label,
          hint: s.hint,
          count: counts[s.key] ?? 0,
          attention: s.key === "in_progress" ? counts.stuck : s.key === "complete" ? counts.ncr : undefined,
          attentionLabel: s.key === "in_progress" ? "stuck" : counts.ncr === 1 ? "open NCR" : "open NCRs",
        }))}
      />
      {filteredOut ? (
        <NoMatches what="No build" hidden={base.length} onClear={() => (setQ(""), setParams({ q: "", stage: "", sim: "" }))} />
      ) : (
        <GroupedList groups={groups} persistKey="mfg.sheet.wo" label="Builds" empty="No work orders yet" />
      )}
    </>
  );
}
