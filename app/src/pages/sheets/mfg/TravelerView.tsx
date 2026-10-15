// Live: Traveler — one work order's recorded steps (fetched on demand), with who performed and
// verified each, the tool's calibration and the performer's qualification as they stood then.

import { useMemo } from "react";
import { useQuery, useTable, type Page, type Station, type Tool } from "../../../omega/data";
import { DataTable, type Column } from "../live/DataTable";
import { fmtDate, fmtStamp, fmtQty } from "../live/format";
import { SerialNo, Who } from "../live/labels";
import { LiveBar, type ViewProps } from "./LiveView";
import { travelerRows, travelerSummary, travelerTable, WO_LABEL, woRows, type CalibrationSnapshot, type MfgData, type QualificationSnapshot, type StepExecution, type WoRow } from "./model";
import { useMfgData } from "./useMfgData";

const RESULT_TONE: Record<string, string> = { pass: "ok", fail: "bad" };
const MAX_OPTIONS = 500;

function Snap({ valid, label, title }: { valid: boolean | undefined; label: string; title: string }) {
  if (valid === undefined) return <span className="muted">—</span>;
  return (
    <span className={"mfg-snap" + (valid ? "" : " bad")} title={title}>
      <span className={`lt-dot ${valid ? "ok" : "bad"}`} /> {label}
    </span>
  );
}

const calTitle = (c: CalibrationSnapshot | null) => (c ? `Calibrated ${fmtStamp(c.calibrated_at)} · due ${fmtStamp(c.due_at)} · ${c.result ?? ""}` : "");
const qualTitle = (q: QualificationSnapshot | null) => (q ? `${q.skill ?? ""} granted ${fmtStamp(q.granted_at)} · expires ${q.expires_at ? fmtStamp(q.expires_at) : "never"}` : "");

function ToolCell({ s, tools }: { s: StepExecution; tools: Map<string, Tool> }) {
  if (!s.tool_id) return <span className="muted">—</span>;
  const c = s.calibration_snapshot;
  return (
    <span className="mfg-tool">
      <span className="mono">{tools.get(s.tool_id)?.asset_tag ?? "?"}</span>
      <Snap valid={c?.valid} label={c?.valid === false ? "cal. expired" : `due ${fmtDate(c?.due_at)}`} title={calTitle(c)} />
    </span>
  );
}

function QualCell({ s }: { s: StepExecution }) {
  const q = s.qualification_snapshot;
  if (!s.skill) return <span className="muted">—</span>;
  return <Snap valid={q?.valid} label={q?.valid === false ? `${s.skill} not valid` : s.skill} title={qualTitle(q)} />;
}

function columns(d: MfgData): Column<StepExecution>[] {
  return [
    { key: "step", label: "Step", width: "minmax(130px, 0.8fr)", cell: (s) => <b className="mono">{s.step_code}</b> },
    { key: "serial", label: "Serial", width: "150px", cell: (s) => <span className="mono">{s.serial_id ? <SerialNo id={s.serial_id} /> : "—"}</span> },
    { key: "result", label: "Result", width: "72px", cell: (s) => <span className={`pill ${RESULT_TONE[s.result] ?? ""}`}>{s.result}</span> },
    { key: "by", label: "Performed by", width: "minmax(130px, 0.8fr)", cell: (s) => <Who personId={s.performed_by} /> },
    { key: "verified", label: "Verified by", width: "minmax(120px, 0.7fr)", cell: (s) => (s.verified_by ? <Who personId={s.verified_by} /> : <span className="muted">—</span>) },
    { key: "qual", label: "Qualification", width: "130px", cell: (s) => <QualCell s={s} /> },
    { key: "tool", label: "Tool · calibration", width: "160px", cell: (s) => <ToolCell s={s} tools={d.tools} /> },
    { key: "station", label: "Station", width: "150px", cell: (s) => <span className="mono">{stationCode(d.stations, s.station_id)}</span> },
    { key: "done", label: "Done", width: "130px", cell: (s) => <span className="muted">{fmtStamp(s.occurred_at)}</span> },
    { key: "notes", label: "Notes", width: "minmax(200px, 1.4fr)", cell: (s) => <span className="muted">{s.notes}</span>, title: (s) => s.notes },
  ];
}

const stationCode = (m: Map<string, Station>, id: string | null) => (id ? (m.get(id)?.code ?? "?") : "—");

/** The work order shown: the tab's choice, else the first in progress (or the newest). */
function pickWo(rows: readonly WoRow[], id: string | undefined): WoRow | undefined {
  return rows.find((r) => r.key === id) ?? rows[0];
}

function useTraveler(woId: string | undefined) {
  const d = useMfgData();
  const wos = useTable("work_orders");
  const all = useMemo(() => woRows(wos, d), [wos, d]);
  const cur = pickWo(all, woId);
  const q = useQuery<Page<StepExecution>>(cur ? "/step-executions" : null, { work_order_id: cur?.key ?? "", limit: 200 }, { maxAgeMs: 30_000, types: ["step_executions"] });
  const steps = useMemo(() => travelerRows(q.data?.items ?? []), [q.data]);
  return { d, all, cur, q, steps };
}

function WoPicker({ all, cur, onPick }: { all: readonly WoRow[]; cur: WoRow | undefined; onPick(id: string): void }) {
  const options = useMemo(() => optionsFor(all, cur), [all, cur]);
  return (
    <label className="mfg-inline">
      Work order
      <select className="field mfg-asm" aria-label="Work order" value={cur?.key ?? ""} onChange={(e) => onPick(e.target.value)} disabled={!all.length}>
        {options.map((r) => (
          <option key={r.key} value={r.key}>
            {r.wo.wo_number} · {r.part?.part_number ?? "?"} · {WO_LABEL[r.wo.status]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function TravelerView({ params, setParams, onSnapshot, flash }: ViewProps) {
  const { d, all, cur, q, steps } = useTraveler(params.wo);
  const sum = travelerSummary(steps);
  const cols = useMemo(() => columns(d), [d]);
  const serial = cur?.wo.serial_id;
  return (
    <>
      <LiveBar name={`Traveler ${cur?.wo.wo_number ?? ""}`.trim()} table={() => travelerTable(steps, d)} rows={steps.length} onSnapshot={onSnapshot} flash={flash}>
        <WoPicker all={all} cur={cur} onPick={(wo) => setParams({ wo })} />
        {serial && (
          <span className="muted mfg-inline">
            Serial <b className="mono"><SerialNo id={serial} /></b>
          </span>
        )}
      </LiveBar>
      <div className="lt-main">
        <DataTable label="Traveler" rows={steps} columns={cols} rowKey={(s) => s.id} rowClass={(s) => (s.result === "fail" ? "mfg-fail" : "")} minWidth={1200} empty={<TravelerEmpty loading={q.loading} error={q.error?.message} hasWo={!!cur} />} />
      </div>
      <div className="lt-foot">
        <span>
          {fmtQty(sum.steps)}
          {q.data?.next_cursor ? "+" : ""} steps · {sum.pass} pass · <span className={sum.fail ? "neg" : ""}>{sum.fail} fail</span>
        </span>
        {sum.flags > 0 && <span className="neg">{sum.flags} done with an expired calibration or qualification</span>}
        <span className="spacer" />
        <span className="muted lt-hint">Calibration and qualification as they stood when each step was done</span>
      </div>
    </>
  );
}

/** At most 500 work orders in the picker, always including the current one. */
function optionsFor(all: readonly WoRow[], cur: WoRow | undefined): readonly WoRow[] {
  if (all.length <= MAX_OPTIONS) return all;
  const head = all.slice(0, MAX_OPTIONS);
  return cur && !head.includes(cur) ? [cur, ...head] : head;
}

function emptyText(loading: boolean, error: string | undefined, hasWo: boolean): [string, string] {
  if (!hasWo) return ["No work orders yet", "Pick a work order to see its traveler."];
  if (error) return ["Couldn't load the traveler", error];
  if (loading) return ["Loading the traveler…", "Fetching this work order's steps from Omegastar."];
  return ["No steps recorded yet", "Steps recorded against this work order show up here."];
}

function TravelerEmpty({ loading, error, hasWo }: { loading: boolean; error?: string; hasWo: boolean }) {
  const [title, body] = emptyText(loading, error, hasWo);
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p>{body}</p>
    </div>
  );
}
