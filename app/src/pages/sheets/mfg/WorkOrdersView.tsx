// Live: Work orders — every work order from the mirror with its part, station, status and
// progress; the selected one shows its recorded steps (fetched on demand).

import { useMemo, useState } from "react";
import { ListChecks, X } from "lucide-react";
import { useQuery, useTable, type Page, type WorkOrderStatus } from "../../../omega/data";
import type { PageRef } from "../../../omega/types";
import { DataTable, nextSort, sortRows, type Column, type SortState } from "../live/DataTable";
import { entityPage, fmtQty, fmtSpan, fmtStamp, relTime } from "../live/format";
import { SerialNo } from "../live/labels";
import { LiveBar, SearchBox, type ViewProps } from "./LiveView";
import { countWos, filterWos, LIVE_NAME, travelerSummary, WO_LABEL, WO_STATUSES, WO_TONE, woRows, woTable, type StepExecution, type WoRow } from "./model";
import { useMfgData } from "./useMfgData";

// With the side panel open the table drops what the panel shows, so it fits without scrolling.
const PANEL_HIDES = ["notes", "updated"];
const STAGE_OF: Record<WorkOrderStatus, number> = { open: 0, in_progress: 1, complete: 2, cancelled: -1 };

/** Open → started → complete as three segments, with how long it has been running. */
function Progress({ r }: { r: WoRow }) {
  const at = STAGE_OF[r.wo.status];
  const span = r.wo.started_at ? fmtSpan(r.wo.started_at, r.wo.completed_at) : "";
  return (
    <span className="mfg-prog" title={span ? `${WO_LABEL[r.wo.status]} · ${span}` : WO_LABEL[r.wo.status]}>
      <span className={`mfg-prog-bar st-${r.wo.status}`} aria-hidden>
        {[0, 1, 2].map((i) => (
          <i key={i} className={i <= at ? "on" : ""} />
        ))}
      </span>
      <span className="muted">{span}</span>
    </span>
  );
}

function columns(open: (p: PageRef) => void): Column<WoRow>[] {
  return [
    {
      key: "wo",
      label: "Work order",
      width: "130px",
      sort: (r) => r.wo.wo_number,
      cell: (r) => (
        <button type="button" className="lt-link mono" onClick={(e) => (e.stopPropagation(), open(entityPage("work_order", r.wo.id)))}>
          {r.wo.wo_number}
        </button>
      ),
    },
    { key: "pn", label: "Part no.", width: "120px", sort: (r) => r.part?.part_number ?? null, cell: (r) => <span className="mono">{r.part?.part_number ?? "—"}</span> },
    { key: "rev", label: "Rev", width: "52px", cell: (r) => r.rev?.rev ?? "—" },
    { key: "part", label: "Part", width: "minmax(160px, 1fr)", sort: (r) => r.part?.name ?? null, cell: (r) => r.part?.name ?? <span className="muted">Unknown revision</span> },
    { key: "station", label: "Station", width: "110px", sort: (r) => r.station?.code ?? null, cell: (r) => <span className="mono">{r.station?.code ?? "—"}</span>, title: (r) => r.station?.name },
    { key: "status", label: "Status", width: "112px", sort: (r) => STAGE_OF[r.wo.status], cell: (r) => <span className={`pill ${WO_TONE[r.wo.status]} mfg-st`}>{WO_LABEL[r.wo.status]}</span> },
    { key: "progress", label: "Progress", width: "150px", sort: (r) => r.wo.started_at, cell: (r) => <Progress r={r} /> },
    { key: "notes", label: "Notes", width: "minmax(180px, 1.2fr)", cell: (r) => <span className="muted">{r.wo.notes}</span>, title: (r) => r.wo.notes },
    { key: "updated", label: "Last change", width: "104px", sort: (r) => r.wo.updated_at, cell: (r) => <span className="muted">{relTime(r.wo.updated_at)}</span> },
  ];
}

function useWoView(open: (p: PageRef) => void) {
  const d = useMfgData();
  const wos = useTable("work_orders");
  const all = useMemo(() => woRows(wos, d), [wos, d]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<WorkOrderStatus | "">("");
  const [sort, setSort] = useState<SortState | null>(null);
  const cols = useMemo(() => columns(open), [open]);
  const filtered = useMemo(() => filterWos(all, q, status), [all, q, status]);
  const rows = useMemo(() => (sort ? sortRows(filtered, cols.find((c) => c.key === sort.key), sort.dir) : filtered), [filtered, sort, cols]);
  const counts = useMemo(() => countWos(all), [all]);
  return { all, rows, cols, counts, q, setQ, status, setStatus, sort, setSort };
}

type WoView = ReturnType<typeof useWoView>;

function StatusChips({ v }: { v: WoView }) {
  const chip = (s: WorkOrderStatus | "", label: string, n: number) => (
    <button key={s || "all"} type="button" className={"lt-chip" + (v.status === s ? " on" : "")} aria-pressed={v.status === s} onClick={() => v.setStatus(s)}>
      {s && <span className={`lt-dot ${WO_TONE[s]}`} />} {label} <span className="muted">{fmtQty(n)}</span>
    </button>
  );
  return (
    <div className="lt-chips" role="group" aria-label="Status">
      {chip("", "All", v.all.length)}
      {WO_STATUSES.map((s) => chip(s, WO_LABEL[s], v.counts[s]))}
    </div>
  );
}

export function WorkOrdersView({ params, setParams, open, onSnapshot, flash }: ViewProps) {
  const v = useWoView(open);
  const sel = v.all.find((r) => r.key === params.wo);
  return (
    <>
      <LiveBar name={LIVE_NAME.wo} table={() => woTable(v.rows)} rows={v.rows.length} onSnapshot={onSnapshot} flash={flash}>
        <SearchBox label="Search work orders" placeholder="Search WO, part, station, notes…" value={v.q} onChange={v.setQ} />
        <StatusChips v={v} />
      </LiveBar>
      <div className="lt-main">
        <DataTable
          label="Work orders"
          rows={v.rows}
          columns={sel ? v.cols.filter((c) => !PANEL_HIDES.includes(c.key)) : v.cols}
          rowKey={(r) => r.key}
          selected={params.wo || null}
          onSelect={(r) => setParams({ wo: r.key })}
          onOpen={(r) => open(entityPage("work_order", r.wo.id))}
          sort={v.sort}
          onSort={(k) => v.setSort((s) => nextSort(s, k))}
          minWidth={sel ? 880 : 1100}
          empty={<WoEmpty any={v.all.length > 0} />}
        />
        {sel && <WoPanel r={sel} open={open} onTraveler={() => setParams({ live: "traveler", wo: sel.key })} onClose={() => setParams({ wo: "" })} />}
      </div>
      <div className="lt-foot">
        <span>
          {fmtQty(v.rows.length)} of {fmtQty(v.all.length)} work orders
        </span>
        <span>
          <span className="lt-dot warn" /> {v.counts.in_progress} in progress · <span className="lt-dot pending" /> {v.counts.open} open
        </span>
        <span className="spacer" />
        <span className="muted lt-hint">
          Live from Omegastar · read-only · <kbd>Enter</kbd> opens the work order
        </span>
      </div>
    </>
  );
}

function WoEmpty({ any }: { any: boolean }) {
  return (
    <div className="empty">
      <h2>{any ? "No work orders match" : "No work orders yet"}</h2>
      <p>{any ? "Try another search or status." : "Work orders created in Omegastar show up here as they are opened, started and completed."}</p>
    </div>
  );
}

function WoPanel({ r, open, onTraveler, onClose }: { r: WoRow; open(p: PageRef): void; onTraveler(): void; onClose(): void }) {
  const q = useQuery<Page<StepExecution>>("/step-executions", { work_order_id: r.wo.id, limit: 200 }, { maxAgeMs: 30_000, types: ["step_executions"] });
  const sum = q.data ? travelerSummary(q.data.items) : null;
  return (
    <aside className="lt-panel" aria-label={`Work order ${r.wo.wo_number}`}>
      <div className="lt-panel-head">
        <button type="button" className="lt-link mono" onClick={() => open(entityPage("work_order", r.wo.id))}>
          {r.wo.wo_number}
        </button>
        <span className={`pill ${WO_TONE[r.wo.status]}`}>{WO_LABEL[r.wo.status]}</span>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      <h2>{r.part?.name ?? "Unknown part"}</h2>
      <p className="sub">{r.wo.notes}</p>
      <dl className="lt-kv">
        <dt>Part</dt>
        <dd>{r.part ? <PartLink id={r.part.id} pn={r.part.part_number} open={open} /> : "—"} {r.rev && <span className="muted">rev {r.rev.rev}</span>}</dd>
        <dt>Serial</dt>
        <dd className="mono">{r.wo.serial_id ? <SerialNo id={r.wo.serial_id} /> : "—"}</dd>
        <dt>Station</dt>
        <dd>{r.station ? `${r.station.code} — ${r.station.name}` : "—"}</dd>
        <dt>Started</dt>
        <dd>{fmtStamp(r.wo.started_at)}</dd>
        <dt>Completed</dt>
        <dd>{fmtStamp(r.wo.completed_at)}</dd>
      </dl>
      <section className="lt-sec">
        <span className="eyebrow">Steps recorded</span>
        <StepsLine sum={sum} loading={q.loading} error={q.error?.message} more={!!q.data?.next_cursor} />
        <div>
          <button type="button" className="btn" onClick={onTraveler}>
            <ListChecks /> Traveler
          </button>
        </div>
      </section>
    </aside>
  );
}

const PartLink = ({ id, pn, open }: { id: string; pn: string; open(p: PageRef): void }) => (
  <button type="button" className="lt-link mono" onClick={() => open(entityPage("part", id))}>
    {pn}
  </button>
);

function StepsLine({ sum, loading, error, more }: { sum: ReturnType<typeof travelerSummary> | null; loading: boolean; error?: string; more: boolean }) {
  if (!sum) return <p className="lt-none">{error ? `Couldn't load the steps: ${error}` : loading ? "Loading…" : "—"}</p>;
  if (!sum.steps) return <p className="lt-none">No steps recorded yet.</p>;
  return (
    <p className="mfg-steps">
      <b>{sum.steps}{more ? "+" : ""}</b> steps · <span className="ok">{sum.pass} pass</span> · <span className={sum.fail ? "bad" : "muted"}>{sum.fail} fail</span>
      {sum.flags > 0 && <span className="warn"> · {sum.flags} with an expired calibration or qualification</span>}
    </p>
  );
}
