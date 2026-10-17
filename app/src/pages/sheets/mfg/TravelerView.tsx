// Traveler: one work order's recorded steps (fetched on demand) in words: the step, the result,
// who did it (the person, or the simulation and who it ran for), the station, how long it took.
// Verifier, qualification, tool and serial columns appear only when some step has them. A step
// opens in a side panel (`step` param) with its codes and snapshots.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { useQuery, useTable, type Page, type Serial } from "../../../omega/data";
import { Code, describeActor, duration, Empty, explainCode, MoreDetails, noteText, parseSimNote, Problem, scenarioInfo, SimBadge, skillName, Status, statusWord, stepLabel, When } from "../../../ui/human";
import { DataTable, visibleColumns, type Column } from "../live/DataTable";
import { fmtDate, fmtStamp } from "../live/format";
import { SerialNo, Who as IdWho } from "../live/labels";
import { LiveBar, type ViewProps } from "./LiveView";
import {
  plainName,
  routeTemplate,
  stationWords,
  stepActor,
  stepDurations,
  travelerRows,
  travelerSheetTable,
  travelerSpan,
  travelerSummary,
  unitOfWo,
  woElapsed,
  woIsSim,
  woRows,
  type CalibrationSnapshot,
  type MfgData,
  type QualificationSnapshot,
  type StepExecution,
  type WoRow,
} from "./model";
import { useMfgData } from "./useMfgData";

const MAX_OPTIONS = 60;

/** "Passed" / "Failed": the kit's step_execution wording. */
function Result({ s }: { s: StepExecution }) {
  return <Status entity="step_execution" value={s.result} />;
}

/**
 * Who did a step, in words; the simulation's own worker ("Technician C") leads when its note names one,
 * over the simulation and who it ran for. `simMarked`: the page already says it's a simulation (the
 * header badge), so rows say only who it ran for ("for Puranjay Prashanth"); the tooltip has it all.
 */
export function whoWords(s: StepExecution, d: Pick<MfgData, "people" | "agents">, simMarked = false): { top: string; sub: string; title: string; known: boolean } {
  const actor = stepActor(s, d);
  const a = actor ? describeActor(actor) : null;
  const worker = parseSimNote(s.notes)?.actor;
  if (worker) return { top: worker, sub: (simMarked && a?.kind === "sim" ? a.via : a?.text) ?? "Simulation", title: a?.title ?? `${worker} (made-up data)`, known: true };
  if (a) return { top: a.primary, sub: a.via, title: a.title, known: true };
  return { top: "", sub: "", title: "", known: false };
}

function WhoCell({ s, d, simMarked }: { s: StepExecution; d: MfgData; simMarked: boolean }) {
  const w = whoWords(s, d, simMarked);
  if (!w.known) {
    const personId = s.performed_by ?? s.person_id ?? null;
    const agentId = s.performed_by_agent_id ?? s.agent_id ?? null;
    // Ids the mirror doesn't hold yet: the short id, never a blank.
    return personId || agentId ? <IdWho personId={personId} agentId={agentId} /> : <span className="muted">Not recorded</span>;
  }
  return (
    <span className="mfg-two" title={w.title}>
      <span className="mfg-two-top mfg-ell">{w.top}</span>
      {w.sub && <span className="mfg-two-sub">{w.sub}</span>}
    </span>
  );
}

const day = (iso: string) => iso.slice(0, 10);
const timeFmt = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
/** "Oct 16, 18:02" for a step on a new day, "18:03" for the next ones that day. */
const stepTime = (s: StepExecution, prev: StepExecution | undefined) => (prev && day(prev.occurred_at) === day(s.occurred_at) ? timeFmt.format(new Date(s.occurred_at)) : fmtStamp(s.occurred_at));

const calWords = (c: CalibrationSnapshot | null) =>
  !c ? "" : c.valid === false ? `Calibration expired ${fmtDate(c.due_at)}` : `Calibrated · due ${fmtDate(c.due_at)}`;
const qualWords = (s: StepExecution) => {
  const q: QualificationSnapshot | null = s.qualification_snapshot;
  const skill = skillName(s.skill ?? q?.skill);
  return q?.valid === false ? `${skill} · expired` : skill;
};

function ToolCell({ s, d }: { s: StepExecution; d: MfgData }) {
  if (!s.tool_id) return null;
  const c = s.calibration_snapshot;
  const tag = d.tools.get(s.tool_id)?.asset_tag;
  return (
    <span className="mfg-two">
      <span className={"mfg-two-top" + (c?.valid === false ? " neg" : "")}>{calWords(c) || "No calibration recorded"}</span>
      <span className="mfg-two-sub">{tag ? <span className="mono">{tag}</span> : "Unknown tool"}</span>
    </span>
  );
}


/** "Harness sub-assembly" for a step done on another serial than the work order's (" · P3 #0017" dropped when it's this unit). */
function otherUnit(serialNo: string | null | undefined, unitTitle: string | undefined): string {
  if (!serialNo) return "";
  const short = explainCode(serialNo)?.short ?? serialNo;
  return unitTitle ? short.replace(` · ${unitTitle}`, "") : short;
}

/** A step's own serial, when it isn't the work order's: the sub-assembly it was done on. */
function StepUnit({ s, cur, full }: { s: StepExecution; cur: WoRow | undefined; full?: boolean }) {
  const q = useQuery<Serial>(s.serial_id ? `/serials/${s.serial_id}` : null, undefined, { maxAgeMs: 600_000 });
  if (!s.serial_id || s.serial_id === cur?.wo.serial_id) return null;
  const no = q.data?.serial_no;
  if (!no) return <SerialNo id={s.serial_id} />;
  const name = otherUnit(no, cur ? unitOfWo(cur.wo.wo_number).title : undefined);
  // "Build harness sub-assembly · step 1" already says where: nothing to add (the step's panel has the serial).
  if (!full && stepLabel(s.step_code).toLowerCase().includes(name.toLowerCase())) return null;
  return full ? (
    <>
      {name} <Code value={no} truncate="middle" />
    </>
  ) : (
    <span title={no}>on {name}</span>
  );
}

type Layout = "full" | "panel" | "narrow";

function columns(d: MfgData, steps: readonly StepExecution[], cur: WoRow | undefined, layout: Layout): Column<StepExecution>[] {
  const took = stepDurations(steps);
  const idx = new Map(steps.map((s, i) => [s.id, i]));
  const num: Column<StepExecution> = { key: "n", label: "#", width: "44px", num: true, cell: (s) => <span className="muted">{(idx.get(s.id) ?? 0) + 1}</span> };
  // A step done on a sub-assembly's serial says so under its name (the unit itself is in the header).
  const other = (s: StepExecution) => !!s.serial_id && !!cur?.wo.serial_id && s.serial_id !== cur.wo.serial_id;
  const step: Column<StepExecution> = {
    key: "step",
    label: "Step",
    width: "minmax(220px, 1.6fr)",
    cell: (s) =>
      layout === "narrow" || other(s) ? (
        <span className="mfg-two">
          <span className="mfg-two-top mfg-ell">{stepLabel(s.step_code)}</span>
          <span className="mfg-two-sub">{layout === "narrow" ? whoWords(s, d).top || " " : <StepUnit s={s} cur={cur} />}</span>
        </span>
      ) : (
        <span className="mfg-ell">{stepLabel(s.step_code)}</span>
      ),
    title: (s) => `${stepLabel(s.step_code)} (${s.step_code})`,
  };
  const result: Column<StepExecution> = { key: "result", label: "Result", width: "96px", cell: (s) => <Result s={s} /> };
  if (layout === "narrow") return [num, step, result];
  const simMarked = !!cur && woIsSim(cur);
  const who: Column<StepExecution> = { key: "who", label: "Who", width: "minmax(190px, 1.3fr)", cell: (s) => <WhoCell s={s} d={d} simMarked={simMarked} /> };
  const tookCol: Column<StepExecution> = {
    key: "took",
    label: "Took",
    width: "92px",
    num: true,
    // Steps recorded in the same second (simulations do this) read "<1 s", not "0 s".
    cell: (s) => {
      const t = took.get(s.id);
      return t == null ? null : t < 1000 ? <span className="muted">&lt;1 s</span> : duration(t);
    },
    title: (s) => (took.get(s.id) == null ? "No start time recorded" : "From the step's start (or the step before) to when it was done"),
  };
  if (layout === "panel") return [num, step, result, who, tookCol];
  const out: Column<StepExecution>[] = [num, step, result, who];
  // Columns nobody filled in on this traveler drop out (TR-6): DataTable's hideEmpty.
  out.push({ key: "verified", label: "Verified by", width: "minmax(120px, 0.7fr)", hideEmpty: (s) => s.verified_by, cell: (s) => (s.verified_by ? d.people.get(s.verified_by)?.name ?? <IdWho personId={s.verified_by} /> : null) });
  out.push({
    key: "qual",
    label: "Qualification",
    width: "minmax(130px, 0.8fr)",
    hideEmpty: (s) => s.skill || s.qualification_snapshot,
    cell: (s) => (s.skill || s.qualification_snapshot ? <span className={s.qualification_snapshot?.valid === false ? "neg" : ""}>{qualWords(s)}</span> : null),
    title: (s) => (s.skill ? `${s.skill}` : undefined),
  });
  out.push({ key: "tool", label: "Tool", width: "minmax(150px, 0.9fr)", hideEmpty: (s) => s.tool_id, cell: (s) => <ToolCell s={s} d={d} /> });
  out.push({ key: "station", label: "Station", width: "minmax(120px, 0.8fr)", cell: (s) => (s.station_id ? stationWords(d.stations.get(s.station_id)) || <span className="muted">Unknown station</span> : null), title: (s) => (s.station_id ? d.stations.get(s.station_id)?.code : undefined) });
  out.push(tookCol);
  out.push({ key: "when", label: "When", width: "104px", cell: (s) => <time className="muted" dateTime={s.occurred_at} title={fmtStamp(s.occurred_at)}>{stepTime(s, steps[(idx.get(s.id) ?? 0) - 1])}</time> });
  // Notes people wrote (not the simulations' provenance, which is in the step's details).
  out.push({ key: "notes", label: "Notes", width: "minmax(160px, 1fr)", hideEmpty: (s) => s.notes && !noteText(s.notes).producer, cell: (s) => (noteText(s.notes).producer ? null : <span className="muted">{s.notes}</span>), title: (s) => s.notes });
  return out;
}

/** "P3 #0017 · Run X04R1 · Done · 16 Oct": a work order as the picker lists it. */
const woOption = (r: WoRow) => {
  const u = unitOfWo(r.wo.wo_number);
  const when = r.wo.completed_at ?? r.wo.started_at ?? r.wo.created_at;
  return [u.title, u.run ?? "", statusWord("work_order", r.wo.status).label, when ? fmtDate(when) : ""].filter(Boolean).join(" · ");
};

/** A searchable work-order picker (ARIA combobox): type a unit, part or run; ↑↓ Enter picks. */
function WoCombobox({ all, cur, onPick, id }: { all: readonly WoRow[]; cur: WoRow | undefined; onPick(id: string): void; id: string }) {
  const [q, setQ] = useState<string | null>(null);
  const [hi, setHi] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const openList = q !== null;
  const matches = useMemo(() => {
    if (q === null) return [];
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hits = all.filter((r) => words.every((w) => (r.text + "\u0001" + woOption(r).toLowerCase()).includes(w)));
    return hits.slice(0, MAX_OPTIONS);
  }, [all, q]);
  const pick = (r: WoRow | undefined) => {
    if (r) onPick(r.key);
    setQ(null);
  };
  return (
    <div className="mfg-combo">
      <label className="mfg-inline" htmlFor={id}>
        Work order
      </label>
      <div className="mfg-combo-box">
        <input
          id={id}
          ref={input}
          className="field mfg-combo-input"
          role="combobox"
          aria-expanded={openList}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={openList && matches[hi] ? `${id}-${matches[hi].key}` : undefined}
          placeholder="Search units, parts, runs…"
          disabled={!all.length}
          value={q ?? (cur ? woOption(cur) : "")}
          onFocus={(e) => {
            setQ("");
            setHi(0);
            e.currentTarget.select();
          }}
          onBlur={() => window.setTimeout(() => setQ(null), 120)}
          onChange={(e) => {
            setQ(e.target.value);
            setHi(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setHi((h) => Math.min(h + 1, matches.length - 1)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setHi((h) => Math.max(h - 1, 0)));
            else if (e.key === "Enter") (e.preventDefault(), pick(matches[hi]), input.current?.blur());
            else if (e.key === "Escape") (setQ(null), input.current?.blur());
          }}
        />
        <ChevronDown className="mfg-combo-chev" aria-hidden />
        {openList && (
          <ul className="mfg-combo-list" id={`${id}-list`} role="listbox" aria-label="Work orders">
            {matches.length ? (
              matches.map((r, i) => (
                <li
                  key={r.key}
                  id={`${id}-${r.key}`}
                  role="option"
                  aria-selected={i === hi}
                  className={(i === hi ? "hi" : "") + (r.key === cur?.key ? " cur" : "")}
                  onMouseDown={(e) => (e.preventDefault(), pick(r))}
                  onMouseEnter={() => setHi(i)}
                >
                  <span>{woOption(r)}</span>
                  <span className="muted mono">{r.wo.wo_number}</span>
                </li>
              ))
            ) : (
              <li className="mfg-combo-none" role="presentation">
                No work order matches “{q}”
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}

export function TravelerView(p: ViewProps) {
  const [retry, setRetry] = useState(0);
  return <TravelerBody key={retry} {...p} onRetry={() => setRetry((n) => n + 1)} />;
}

function TravelerBody({ params, setParams, open, onSnapshot, flash, width, onRetry }: ViewProps & { onRetry(): void }) {
  const d = useMfgData();
  const comboId = useId();
  const wos = useTable("work_orders");
  const all = useMemo(() => woRows(wos, d), [wos, d]);
  const chosen = all.find((r) => r.key === params.wo);
  // No work order in the link: the most recent one in progress (rows sort in-progress first, newest first),
  // written back so the link keeps showing the same one.
  const [auto, setAuto] = useState(false);
  const cur = chosen ?? (params.wo ? undefined : all[0]);
  useEffect(() => {
    if (!params.wo && all[0]) {
      setAuto(true);
      setParams({ wo: all[0].key });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.wo, all[0]?.key]);

  const q = useQuery<Page<StepExecution>>(cur ? "/step-executions" : null, { work_order_id: cur?.key ?? "", limit: 200 }, { maxAgeMs: 30_000, types: ["step_executions"] });
  const steps = useMemo(() => travelerRows(q.data?.items ?? []), [q.data]);
  // The route (the newest finished build of the same revision), so an open build says "25 of 26 steps done",
  // as its work-order panel does, not "25 of 25 passed" (R1 #12).
  const tpl = cur && cur.wo.status !== "complete" ? routeTemplate(all, cur) : null;
  const tq = useQuery<Page<StepExecution>>(tpl ? "/step-executions" : null, { work_order_id: tpl?.key ?? "", limit: 200 }, { maxAgeMs: 300_000, types: ["step_executions"] });
  const routeTotal = tq.data ? Math.max(travelerRows(tq.data.items).length, steps.length) : null;
  const sel = params.step ? steps.find((s) => s.id === params.step) : undefined;
  // With a step open, the table keeps what the panel (380 px, at most 45%) leaves: under ~600 px, three columns.
  // Under ~880 px (or beside the panel) the station and time move to the step's panel.
  const layout: Layout = width && (width < 640 || (sel && width - Math.min(380, width * 0.45) < 600)) ? "narrow" : sel || (width && width < 880) ? "panel" : "full";
  const cols = useMemo(() => columns(d, steps, cur, layout), [d, steps, cur, layout]);
  const sum = travelerSummary(steps);
  // Built in (start → finish), or how long it has been running (start → now, as the Work orders panel says).
  const span = cur?.wo.status === "in_progress" ? (woElapsed(cur.wo) ?? travelerSpan(cur.wo, steps)) : travelerSpan(cur?.wo, steps);
  const u = cur ? unitOfWo(cur.wo.wo_number) : null;
  const serial = useQuery<Serial>(cur?.wo.serial_id ? `/serials/${cur.wo.serial_id}` : null, undefined, { maxAgeMs: 600_000 });
  const serialNo = serial.data?.serial_no ?? null;
  const words = { step: stepLabel, who: (s: StepExecution) => { const w = whoWords(s, d); return [w.top, w.sub].filter(Boolean).join(" · "); }, note: (s: StepExecution) => noteText(s.notes).text };
  const scenario = steps.find((s) => typeof s.scenario === "string")?.scenario as string | undefined;

  return (
    <>
      <LiveBar
        name={u ? `Traveler ${u.title}` : "Traveler"}
        short={u ? [`${u.title} traveler`, u.title] : []}
        what={u ? `Traveler of ${u.title}` : "Traveler"}
        table={() => travelerSheetTable(steps, d, words)}
        rows={steps.length}
        onSnapshot={onSnapshot}
        flash={flash}
      >
        <WoCombobox
          id={comboId}
          all={all}
          cur={cur}
          onPick={(wo) => {
            setAuto(false);
            setParams({ wo, step: "" });
          }}
        />
      </LiveBar>
      {cur && u && (
        <div className="mfg-trav-head">
          <div className="mfg-trav-title">
            <h2>
              {u.title}
              {u.run && <span className="muted"> · {u.run}</span>}
            </h2>
            {woIsSim(cur) && <SimBadge scenario={scenario ?? u.runCode} />}
            <Status entity="work_order" value={cur.wo.status} />
            {serialNo && (
              <button type="button" className="btn ghost mfg-journey" onClick={() => open({ kind: "mfg.journey", params: { serial: serialNo } })}>
                Unit journey →
              </button>
            )}
          </div>
          <div className="mfg-trav-sum">
            <span>{plainName(cur.part?.name) || "Unknown part"}{cur.rev ? ` · rev ${cur.rev.rev}` : ""}</span>
            {steps.length > 0 && <span className={sum.fail ? "neg" : ""}>{progressLine(sum, cur.wo.status === "complete", routeTotal, !!q.data?.next_cursor)}</span>}
            {span !== null && <span>{cur.wo.status === "complete" ? `Built in ${duration(span)}` : `${duration(span)} so far`}</span>}
            {sum.flags > 0 && <span className="warn-text">{sum.flags} done with an expired calibration or qualification</span>}
          </div>
          {auto && params.wo === cur.key && (
            <p className="mfg-auto" role="note">
              Showing the most recent work order {cur.wo.status === "in_progress" ? "in progress" : ""}.{" "}
              <button type="button" className="lt-link" onClick={() => document.getElementById(comboId)?.focus()}>
                Pick another
              </button>
            </p>
          )}
        </div>
      )}
      <div className="lt-main">
        {q.error && !steps.length ? (
          <div className="mfg-problem">
            <Problem error={q.error} what="this traveler" title="Couldn't load this traveler" onRetry={onRetry} />
          </div>
        ) : (
          <DataTable
            label="Traveler"
            rows={steps}
            columns={cols}
            rowKey={(s) => s.id}
            selected={params.step || null}
            onSelect={(s) => setParams({ step: s.id })}
            rowClass={(s) => (s.result === "fail" ? "mfg-fail" : "")}
            rowHeight={layout === "narrow" || cols.some((c) => c.key === "who" || c.key === "tool") ? 46 : 36}
            minWidth={layout === "full" ? 860 : undefined}
            empty={<TravelerEmpty loading={q.loading} cur={cur} any={all.length > 0} />}
          />
        )}
        {sel && cur && <StepPanel s={sel} i={steps.indexOf(sel)} n={steps.length} d={d} cur={cur} took={stepDurations(steps).get(sel.id) ?? null} onClose={() => setParams({ step: "" })} />}
      </div>
      <div className="lt-foot">
        <span>
          {steps.length} step{steps.length === 1 ? "" : "s"}
        </span>
        <span className="spacer" />
        {steps.length > 0 && <span className="muted lt-hint">{snapshotHint(visibleColumns(cols, steps).map((c) => c.key))}</span>}
      </div>
    </>
  );
}

/** "25 of 26 steps done · all passed" while building; "All 25 steps passed" / "24 of 25 passed · 1 failed" once built. */
export function progressLine(sum: { steps: number; pass: number; fail: number }, complete: boolean, route: number | null, more = false): string {
  const n = `${sum.steps}${more ? "+" : ""}`;
  const verdict = sum.fail ? `${sum.fail} failed` : sum.pass === sum.steps ? "all passed" : `${sum.pass} passed`;
  if (complete) return sum.fail ? `${sum.pass} of ${n} passed · ${sum.fail} failed` : sum.pass === sum.steps ? `All ${n} steps passed` : `${n} steps · ${sum.pass} passed`;
  return `${route && route > sum.steps ? `${n} of ${route}` : n} step${sum.steps === 1 && !route ? "" : "s"} done · ${verdict}`;
}

/** The footer hint names only the snapshot columns the table shows (DataTable hides empty ones) (R1 #13). */
export function snapshotHint(visible: readonly string[]): string {
  const tool = visible.includes("tool");
  const qual = visible.includes("qual");
  if (tool && qual) return "Calibration and qualification as they stood when each step was done";
  if (tool) return "Tool calibration as it stood when each step was done";
  if (qual) return "Qualification as it stood when each step was done";
  return "Select a step for its details";
}

function TravelerEmpty({ loading, cur, any }: { loading: boolean; cur: WoRow | undefined; any: boolean }) {
  if (!any) return <Empty title="No work orders yet">Work orders created in Omega Star appear here.</Empty>;
  if (!cur) return <Empty title="That work order isn't here">It may have been removed. Pick another above.</Empty>;
  if (loading) return <Empty title="Loading the traveler…">Fetching this work order's steps from Omega Star.</Empty>;
  if (cur.wo.status === "open") return <Empty title="Not started: no steps recorded">The first step appears here when the unit reaches a station.</Empty>;
  return <Empty title="No steps recorded yet">Steps appear here as they're recorded against this work order.</Empty>;
}

/** One step in full: who, where, how long, the snapshots; codes and the simulation's reference under More details. */
function StepPanel({ s, i, n, d, cur, took, onClose }: { s: StepExecution; i: number; n: number; d: MfgData; cur: WoRow; took: number | null; onClose(): void }) {
  const w = whoWords(s, d);
  const sim = parseSimNote(s.notes);
  const note = noteText(s.notes);
  const scen = typeof s.scenario === "string" ? s.scenario : sim?.scenario ?? note.scenario;
  const info = scen ? scenarioInfo(scen) : null;
  const station = s.station_id ? d.stations.get(s.station_id) : undefined;
  const verifier = s.verified_by ? d.people.get(s.verified_by)?.name : null;
  return (
    <aside className="lt-panel mfg-panel" aria-label={`Step ${i + 1}: ${stepLabel(s.step_code)}`}>
      <div className="lt-panel-head">
        <span className="eyebrow">
          Step {i + 1} of {n}
        </span>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close panel" onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      <div className="mfg-panel-title">
        <h2>{stepLabel(s.step_code)}</h2>
        <div className="mfg-panel-tags">
          <Result s={s} />
        </div>
      </div>
      <dl className="lt-kv">
        <dt>Who</dt>
        <dd title={w.title}>{w.known ? [w.top, w.sub].filter(Boolean).join(" · ") : <IdWho personId={s.performed_by ?? s.person_id ?? null} agentId={s.performed_by_agent_id ?? s.agent_id ?? null} />}</dd>
        {s.verified_by && (
          <>
            <dt>Verified by</dt>
            <dd>{verifier ?? <IdWho personId={s.verified_by} />}</dd>
          </>
        )}
        {s.serial_id && s.serial_id !== cur.wo.serial_id && (
          <>
            <dt>Done on</dt>
            <dd>
              <StepUnit s={s} cur={cur} full />
            </dd>
          </>
        )}
        {s.station_id && (
          <>
            <dt>Station</dt>
            <dd title={station?.code}>{stationWords(station) || "Unknown station"}</dd>
          </>
        )}
        {s.started_at && (
          <>
            <dt>Started</dt>
            <dd>
              <When ts={s.started_at} />
            </dd>
          </>
        )}
        <dt>Done</dt>
        <dd>
          <When ts={s.occurred_at} />
        </dd>
        {took !== null && (
          <>
            <dt>Took</dt>
            <dd>{took < 1000 ? "Under a second" : duration(took)}</dd>
          </>
        )}
        {(s.skill || s.qualification_snapshot) && (
          <>
            <dt>Qualification</dt>
            <dd className={s.qualification_snapshot?.valid === false ? "neg" : ""}>{qualWords(s)}</dd>
          </>
        )}
        {s.tool_id && (
          <>
            <dt>Tool</dt>
            <dd className={s.calibration_snapshot?.valid === false ? "neg" : ""}>
              {d.tools.get(s.tool_id)?.name || d.tools.get(s.tool_id)?.asset_tag || "Unknown tool"}
              {s.calibration_snapshot ? ` · ${calWords(s.calibration_snapshot)}` : ""}
            </dd>
          </>
        )}
        {note.text && !note.producer && (
          <>
            <dt>Notes</dt>
            <dd>{note.text}</dd>
          </>
        )}
      </dl>
      <MoreDetails>
        <dl className="lt-kv">
          <dt>Step code</dt>
          <dd>
            <Code value={s.step_code} />
          </dd>
          {(sim?.step || info) && (
            <>
              <dt>Simulation</dt>
              <dd>{[sim?.step ? `Simulation step ${sim.step}` : "", info ? `${info.name}${info.run ? `, run ${info.run}` : ""}` : ""].filter(Boolean).join(" · ")}</dd>
            </>
          )}
          {note.producer && note.text && (
            <>
              <dt>Recorded note</dt>
              <dd>{note.text}</dd>
            </>
          )}
          {station && (
            <>
              <dt>Station code</dt>
              <dd>
                <Code value={station.code} />
              </dd>
            </>
          )}
          <dt>Recorded</dt>
          <dd>
            <When ts={s.recorded_at} />
          </dd>
          <dt>Record id</dt>
          <dd>
            <Code value={s.id} truncate="middle" />
          </dd>
        </dl>
      </MoreDetails>
    </aside>
  );
}
