// Work orders: every work order from the mirror, unit first ("P3 #0094 · Run X04R1"), with what
// it builds, status, how long it took, the station by name; the selected one says where the build
// stands ("Now: … · Next: …"). Filters, search and sort live in the tab params.

import { useEffect, useMemo, useState } from "react";
import { Route, X } from "lucide-react";
import { useQuery, useTable, type Page, type Serial, type WorkOrderStatus } from "../../../omega/data";
import type { PageRef } from "../../../omega/types";
import { Code, duration, Empty, MoreDetails, NoMatches, noteText, Segmented, SimBadge, SimNotice, Status, statusWord, stepLabel, When } from "../../../ui/human";
import { DataTable, sortRows, type Column, type SortState } from "../live/DataTable";
import { entityPage, fmtQty } from "../live/format";
import { LiveBar, SearchBox, type ViewProps } from "./LiveView";
import {
  countWos,
  filterWos,
  plainName,
  routePosition,
  routeTemplate,
  stationWords,
  travelerRows,
  travelerSummary,
  unitOfWo,
  WO_STATUSES,
  woElapsed,
  woIsSim,
  woRows,
  woSheetTable,
  type StepExecution,
  type WoRow,
} from "./model";
import { useMfgData } from "./useMfgData";

const STAGE_OF: Record<WorkOrderStatus, number> = { open: 0, in_progress: 1, complete: 2, cancelled: -1 };
const woWord = (s: WorkOrderStatus) => statusWord("work_order", s).label;
type StatusChoice = WorkOrderStatus | "all";
const CHIP_ORDER: WorkOrderStatus[] = ["in_progress", "open", "complete", "cancelled"];

/** "Built in 21 min", "12 min so far", "Not started". */
export function progressWords(r: WoRow, now = Date.now()): string {
  const t = woElapsed(r.wo, now);
  if (r.wo.status === "open") return "Not started";
  if (r.wo.status === "cancelled") return t === null ? "Called off" : `Stopped after ${duration(t)}`;
  if (t === null) return r.wo.status === "complete" ? "Done" : "Started";
  return r.wo.status === "complete" ? `Built in ${duration(t)}` : `${duration(t)} so far`;
}

/** Open → started → complete as three pips, then the time in words. */
function Progress({ r }: { r: WoRow }) {
  const at = STAGE_OF[r.wo.status];
  return (
    <span className="mfg-prog">
      <span className={`mfg-prog-bar st-${r.wo.status}`} aria-hidden>
        {[0, 1, 2].map((i) => (
          <i key={i} className={i <= at ? "on" : ""} />
        ))}
      </span>
      <span className={r.wo.status === "open" ? "muted" : ""}>{progressWords(r)}</span>
    </span>
  );
}

/** "P3 #0094 · Run X04R1 [sim]" over the work order number (muted), the unit opening the work order. */
function UnitCell({ r, open, narrow, badge }: { r: WoRow; open(p: PageRef): void; narrow?: boolean; badge: boolean }) {
  const u = unitOfWo(r.wo.wo_number);
  return (
    <span className="mfg-two">
      <span className="mfg-two-top">
        <button type="button" className={"lt-link" + (u.named ? "" : " mono")} onClick={(e) => (e.stopPropagation(), open(entityPage("work_order", r.wo.id)))} title="Open the work order">
          {u.title}
        </button>
        {u.run && <span className="muted">· {u.run}</span>}
        {badge && woIsSim(r) && <SimBadge compact scenario={u.runCode} />}
      </span>
      <span className="mfg-two-sub">
        {narrow ? (
          <>
            {plainName(r.part?.name) || "Unknown part"} · {progressWords(r)}
          </>
        ) : u.named ? (
          <span className="mono">{r.wo.wo_number}</span>
        ) : (
          ""
        )}
      </span>
    </span>
  );
}

/** "P3 unit · rev A" over the part number (muted). */
function WhatCell({ r }: { r: WoRow }) {
  return (
    <span className="mfg-two" title={r.part?.description || undefined}>
      <span className="mfg-two-top">
        {r.part ? <span className="mfg-ell">{plainName(r.part.name) || r.part.part_number}</span> : <span className="muted">Unknown part</span>}
        {r.rev && <span className="muted">· rev {r.rev.rev}</span>}
      </span>
      {r.part && <span className="mfg-two-sub mono">{r.part.part_number}</span>}
    </span>
  );
}

type Layout = "full" | "mid" | "panel" | "narrow";

/** `badge`: mark simulated rows (only when some aren't: when all are, the notice above says it once). */
function columns(open: (p: PageRef) => void, layout: Layout, badge: boolean): Column<WoRow>[] {
  const unit: Column<WoRow> = { key: "unit", label: "Unit", width: layout === "narrow" ? "minmax(0, 1fr)" : "minmax(160px, 1fr)", sort: (r) => r.wo.wo_number, cell: (r) => <UnitCell r={r} open={open} narrow={layout === "narrow"} badge={badge} /> };
  const status: Column<WoRow> = { key: "status", label: "Status", width: "112px", sort: (r) => STAGE_OF[r.wo.status], cell: (r) => <Status entity="work_order" value={r.wo.status} /> };
  if (layout === "narrow") return [unit, status];
  const what: Column<WoRow> = { key: "what", label: "What", width: "minmax(120px, 0.8fr)", sort: (r) => plainName(r.part?.name) || null, cell: (r) => <WhatCell r={r} /> };
  // Beside the panel (which says where the selected build stands): who, what, status.
  if (layout === "panel") return [unit, what, status];
  const cols: Column<WoRow>[] = [
    unit,
    what,
    status,
    { key: "progress", label: "Progress", width: "minmax(172px, 0.8fr)", sort: (r) => woElapsed(r.wo), cell: (r) => <Progress r={r} /> },
  ];
  if (layout === "mid") return cols;
  return [
    ...cols,
    {
      key: "station",
      label: "Station",
      width: "minmax(130px, 0.9fr)",
      sort: (r) => stationWords(r.station) || null,
      cell: (r) => (r.station ? stationWords(r.station) : <span className="muted">No station</span>),
      title: (r) => (r.station ? `${stationWords(r.station)} (${r.station.code})` : undefined),
    },
    { key: "updated", label: "Last change", width: "104px", sort: (r) => r.wo.updated_at, cell: (r) => <When ts={r.wo.updated_at} className="muted" /> },
  ];
}

const parseSort = (v: string | undefined): SortState | null => {
  if (!v) return null;
  const desc = v.startsWith("-");
  return { key: desc ? v.slice(1) : v, dir: desc ? -1 : 1 };
};
const sortParam = (s: SortState | null) => (s ? `${s.dir === -1 ? "-" : ""}${s.key}` : "");
const nextSortOf = (s: SortState | null, key: string): SortState | null => (s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null);
const statusOf = (v: string | undefined): StatusChoice => (WO_STATUSES.includes(v as WorkOrderStatus) ? (v as WorkOrderStatus) : "all");

export function WorkOrdersView({ params, setParams, open, onSnapshot, flash, width }: ViewProps) {
  const d = useMfgData();
  const wos = useTable("work_orders");
  const all = useMemo(() => woRows(wos, d), [wos, d]);
  const status = statusOf(params.status);
  const sort = parseSort(params.sort);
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

  const sel = all.find((r) => r.key === params.wo);
  // With the panel open the table gets what the panel (380 px, at most 45%) leaves: below ~460 px that's two columns.
  const layout: Layout = width && (width < 640 || (sel && width - Math.min(380, width * 0.45) < 460)) ? "narrow" : sel ? "panel" : width && width < 860 ? "mid" : "full";
  const simCount = useMemo(() => all.filter(woIsSim).length, [all]);
  const badge = simCount > 0 && simCount < all.length;
  const cols = useMemo(() => columns(open, layout, badge), [open, layout, badge]);
  const filtered = useMemo(() => filterWos(hideSim ? all.filter((r) => !woIsSim(r)) : all, q, status === "all" ? "" : status), [all, q, status, hideSim]);
  const rows = useMemo(() => (sort ? sortRows(filtered, cols.find((c) => c.key === sort.key), sort.dir) : filtered), [filtered, sort?.key, sort?.dir, cols]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => countWos(all), [all]);
  const filteredOut = all.length > 0 && rows.length === 0;

  return (
    <>
      <LiveBar name="Work orders" what="Work orders" table={() => woSheetTable(rows)} rows={rows.length} onSnapshot={onSnapshot} flash={flash}>
        <Segmented
          size="sm"
          label="Status"
          value={status}
          onChange={(v) => setParams({ status: v === "all" ? "" : v })}
          options={[...CHIP_ORDER.map((s) => ({ value: s as StatusChoice, label: woWord(s), count: counts[s], hint: statusWord("work_order", s).meaning })), { value: "all" as StatusChoice, label: "All", count: all.length }]}
        />
        <SearchBox label="Search work orders" placeholder="Search units, parts, stations…" value={q} onChange={setQ} />
      </LiveBar>
      <SimNotice className="mfg-simnote" count={simCount} total={all.length} noun="work order" hidden={hideSim} onToggle={(h) => setParams({ sim: h ? "hide" : "" })} />
      <div className="lt-main">
        <DataTable
          label="Work orders"
          rows={rows}
          columns={cols}
          rowKey={(r) => r.key}
          selected={params.wo || null}
          onSelect={(r) => setParams({ wo: r.key })}
          onOpen={(r) => open(entityPage("work_order", r.wo.id))}
          sort={sort}
          onSort={(k) => setParams({ sort: sortParam(nextSortOf(sort, k)) })}
          rowHeight={48}
          minWidth={layout === "full" ? 860 : layout === "mid" ? 600 : layout === "panel" ? 460 : undefined}
          empty={
            filteredOut ? (
              <NoMatches what="No work order" hidden={all.length} onClear={() => (setQ(""), setParams({ q: "", status: "", sim: "" }))} />
            ) : (
              <Empty title="No work orders yet">Work orders created in Omega Star appear here as they're opened, started and finished.</Empty>
            )
          }
        />
        {sel && <WoPanel r={sel} all={all} open={open} onTraveler={() => setParams({ live: "traveler", wo: sel.key, step: "" })} onClose={() => setParams({ wo: "" })} />}
      </div>
      <div className="lt-foot">
        <span>
          {fmtQty(rows.length)} of {fmtQty(all.length)} work orders
        </span>
        <span>
          {fmtQty(counts.in_progress)} in progress · {fmtQty(counts.open)} not started
        </span>
        <span className="spacer" />
        <span className="muted lt-hint">
          <kbd>Enter</kbd> opens the work order
        </span>
      </div>
    </>
  );
}

function useSteps(woId: string | null) {
  return useQuery<Page<StepExecution>>(woId ? "/step-executions" : null, { work_order_id: woId ?? "", limit: 200 }, { maxAgeMs: 30_000, types: ["step_executions"] });
}

/** The selected work order: where the build stands, then what it is; codes and notes under More details. */
function WoPanel({ r, all, open, onTraveler, onClose }: { r: WoRow; all: readonly WoRow[]; open(p: PageRef): void; onTraveler(): void; onClose(): void }) {
  const q = useSteps(r.wo.id);
  const steps = useMemo(() => travelerRows(q.data?.items ?? []), [q.data]);
  // The route: the steps of the newest finished build of the same revision (only needed while building).
  const tpl = r.wo.status === "complete" ? null : routeTemplate(all, r);
  const tq = useSteps(tpl?.key ?? null);
  const route = useMemo(() => (tq.data ? travelerRows(tq.data.items).map((s) => s.step_code) : null), [tq.data]);
  const pos = routePosition(steps, route);
  const sum = q.data ? travelerSummary(steps) : null;
  const u = unitOfWo(r.wo.wo_number);
  const serial = useQuery<Serial>(r.wo.serial_id ? `/serials/${r.wo.serial_id}` : null, undefined, { maxAgeMs: 600_000 });
  const serialNo = serial.data?.serial_no ?? null;
  const note = noteText(r.wo.notes);
  const sim = woIsSim(r);
  const last = steps[steps.length - 1];

  return (
    <aside className="lt-panel mfg-panel" aria-label={`Work order ${r.wo.wo_number}`}>
      <div className="lt-panel-head">
        <span className="eyebrow">Work order</span>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      <div className="mfg-panel-title">
        <h2>
          {u.title}
          {u.run && <span className="muted"> · {u.run}</span>}
        </h2>
        <div className="mfg-panel-tags">
          {sim && <SimBadge scenario={u.runCode} />}
          <Status entity="work_order" value={r.wo.status} />
        </div>
      </div>
      <p className="sub">
        {plainName(r.part?.name) || "Unknown part"}
        {r.rev ? ` · rev ${r.rev.rev}` : ""}
      </p>

      <section className="mfg-where" aria-label="Where the build stands">
        <WhereLine r={r} steps={steps} pos={pos} loading={q.loading} error={q.error} more={!!q.data?.next_cursor} />
        {last && r.wo.status !== "complete" && (
          <dl className="mfg-nownext">
            <dt>Now</dt>
            <dd>
              {stepLabel(last.step_code)} <When ts={last.occurred_at} className="muted" />
            </dd>
            {pos.total !== null && (
              <>
                <dt>Next</dt>
                <dd>{pos.next ? stepLabel(pos.next) : <span className="muted">The last step on the route is done</span>}</dd>
              </>
            )}
          </dl>
        )}
      </section>

      <div className="mfg-panel-actions">
        <button type="button" className="btn primary" onClick={onTraveler}>
          <Route aria-hidden /> Open traveler
        </button>
        {serialNo && (
          <button type="button" className="btn" onClick={() => open({ kind: "mfg.journey", params: { serial: serialNo } })}>
            Open unit journey
          </button>
        )}
      </div>

      <dl className="lt-kv">
        <dt>Building</dt>
        <dd>
          {r.part ? (
            <button type="button" className="lt-link" onClick={() => open(entityPage("part", r.part!.id))}>
              {plainName(r.part.name) || r.part.part_number}
            </button>
          ) : (
            "Unknown part"
          )}{" "}
          {r.part && <Code value={r.part.part_number} truncate="middle" />}
        </dd>
        <dt>Station</dt>
        <dd title={r.station?.code}>{r.station ? stationWords(r.station) : <span className="muted">No station</span>}</dd>
        <dt>Started</dt>
        <dd>{r.wo.started_at ? <When ts={r.wo.started_at} /> : <span className="muted">Not started</span>}</dd>
        {r.wo.completed_at && (
          <>
            <dt>Finished</dt>
            <dd>
              <When ts={r.wo.completed_at} />
            </dd>
          </>
        )}
        {r.wo.started_at && (
          <>
            <dt>{r.wo.status === "complete" ? "Build time" : "Running for"}</dt>
            <dd>{duration(woElapsed(r.wo))}</dd>
          </>
        )}
        {sum && sum.steps > 0 && (
          <>
            <dt>Steps</dt>
            <dd>
              {sum.pass} passed{sum.fail ? <span className="neg"> · {sum.fail} failed</span> : null}
              {sum.flags > 0 && <span className="warn-text"> · {sum.flags} with an expired calibration or qualification</span>}
            </dd>
          </>
        )}
      </dl>

      <MoreDetails>
        <dl className="lt-kv">
          <dt>Work order no.</dt>
          <dd>
            <Code value={r.wo.wo_number} />
          </dd>
          {serialNo && (
            <>
              <dt>Serial no.</dt>
              <dd>
                <Code value={serialNo} />
              </dd>
            </>
          )}
          {note.text && (
            <>
              <dt>Notes</dt>
              <dd>{note.text}</dd>
            </>
          )}
          {r.station && (
            <>
              <dt>Station code</dt>
              <dd>
                <Code value={r.station.code} />
              </dd>
            </>
          )}
          <dt>Record id</dt>
          <dd>
            <Code value={r.wo.id} truncate="middle" />
          </dd>
        </dl>
      </MoreDetails>
    </aside>
  );
}

/** "Step 12 of 26" / "All 26 steps passed" / "Not started: no steps recorded yet". */
function WhereLine({ r, steps, pos, loading, error, more }: { r: WoRow; steps: readonly StepExecution[]; pos: ReturnType<typeof routePosition>; loading: boolean; error: unknown; more: boolean }) {
  if (error && !steps.length) return <p className="lt-none">Couldn't load the steps. They're on the traveler.</p>;
  if (loading && !steps.length) return <p className="lt-none">Loading the steps…</p>;
  if (!steps.length) return <p className="mfg-where-big">{r.wo.status === "open" ? "Not started: no steps recorded yet." : "No steps recorded yet."}</p>;
  const n = `${steps.length}${more ? "+" : ""}`;
  if (r.wo.status === "complete") {
    const s = travelerSummary(steps);
    return <p className="mfg-where-big">{s.fail ? `${s.pass} of ${n} steps passed · ${s.fail} failed` : `All ${n} steps passed`}</p>;
  }
  return <p className="mfg-where-big">{pos.total ? `Step ${pos.at} of ${pos.total}` : `${n} step${steps.length === 1 ? "" : "s"} done`}</p>;
}
