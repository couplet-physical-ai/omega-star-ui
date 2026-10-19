// Traveler: one build's life, station by station. One line says where it is ("P3 #0100 · Middle East ·
// Station 4 of 7 · 2 h so far"), the stepper shows the route, and the steps (fetched on demand) group
// under the station they belong to: the current station and any with a failed step open. A step opens
// in a side panel (`step` param) with who, where, how long, its codes and snapshots.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { useQuery, useTable, type Page, type Serial } from "../../../omega/data";
import { Code, describeActor, duration, explainCode, MoreDetails, noteText, parseSimNote, scenarioInfo, skillName, Status, stepLabel, When, type MenuItemDef } from "../../../ui/human";
import { Badge, ErrorLine, GroupedList, Lifetime, type GroupDef, type LifeStage, type Mix } from "../../../ui/flow";
import { entityPage, fmtDate, fmtStamp } from "../live/format";
import { SerialNo, Who as IdWho } from "../live/labels";
import { ViewHead, type ViewProps } from "./LiveView";
import { buildPosition, isStationStep, routeFor, runOf, shortDay, STAGE_BADGE, positionWords, stationLegs, stationRoute, stationShort, unitTitle } from "./build";
import {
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
import "../live/DataTable.css";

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


const calWords = (c: CalibrationSnapshot | null) =>
  !c ? "" : c.valid === false ? `Calibration expired ${fmtDate(c.due_at)}` : `Calibrated · due ${fmtDate(c.due_at)}`;
const qualWords = (s: StepExecution) => {
  const q: QualificationSnapshot | null = s.qualification_snapshot;
  const skill = skillName(s.skill ?? q?.skill);
  return q?.valid === false ? `${skill} · expired` : skill;
};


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

/** "P3 #0017 · Middle East · Built · Oct 16": a work order as the picker lists it. */
const woOption = (r: WoRow) => {
  const u = unitOfWo(r.wo.wo_number);
  const when = r.wo.completed_at ?? r.wo.started_at ?? r.wo.created_at;
  const run = runOf(r);
  return [u.title, run.detail ?? run.label, STAGE_BADGE[r.wo.status]?.label ?? r.wo.status, shortDay(when)].filter(Boolean).join(" · ");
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
      <label className="sr-only" htmlFor={id}>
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


const expired = (s: StepExecution) => s.calibration_snapshot?.valid === false || s.qualification_snapshot?.valid === false;

export function TravelerView(p: ViewProps) {
  const [retry, setRetry] = useState(0);
  return <TravelerBody key={retry} {...p} onRetry={() => setRetry((n) => n + 1)} />;
}

function TravelerBody({ onRetry, ...view }: ViewProps & { onRetry(): void }) {
  const { params, setParams, open, width } = view;
  const d = useMfgData();
  const comboId = useId();
  const wos = useTable("work_orders");
  const all = useMemo(() => woRows(wos, d), [wos, d]);
  const chosen = all.find((r) => r.key === params.wo);
  // No work order in the link: the most recent one in progress (rows sort in-progress first, newest first),
  // written back so the link keeps showing the same one.
  const cur = chosen ?? (params.wo ? undefined : all[0]);
  useEffect(() => {
    if (!params.wo && all[0]) setParams({ wo: all[0].key });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.wo, all[0]?.key]);

  const q = useQuery<Page<StepExecution>>(cur ? "/step-executions" : null, { work_order_id: cur?.key ?? "", limit: 200 }, { maxAgeMs: 30_000, types: ["step_executions"] });
  const steps = useMemo(() => travelerRows(q.data?.items ?? []), [q.data]);
  // The route: the stations of the newest finished build of the same revision (this one's own once it's built).
  const building = !!cur && cur.wo.status !== "complete";
  const tpl = cur && building ? routeFor(all, cur) : null;
  const tq = useQuery<Page<StepExecution>>(tpl ? "/step-executions" : null, { work_order_id: tpl?.key ?? "", limit: 200 }, { maxAgeMs: 300_000, types: ["step_executions"] });
  const tplSteps = useMemo(() => (tq.data ? travelerRows(tq.data.items) : null), [tq.data]);
  // The stations it passed, in its own order, then the ones still ahead of it on the route.
  const route = useMemo(() => {
    const own = stationRoute(steps);
    const ahead = (tplSteps ? stationRoute(tplSteps) : []).filter((c) => !own.includes(c));
    return own.length + ahead.length ? [...own, ...ahead] : null;
  }, [steps, tplSteps]);
  const pos = buildPosition(steps, route, d);
  const inBuild = cur?.wo.status === "in_progress";
  const legs = useMemo(() => stationLegs(steps, d, inBuild ? pos.station : null), [steps, d, inBuild, pos.station]);
  const sum = travelerSummary(steps);
  // Built in (start → finish), or how long it has been running (start → now).
  const span = inBuild ? (woElapsed(cur!.wo) ?? travelerSpan(cur!.wo, steps)) : travelerSpan(cur?.wo, steps);
  const sel = params.step ? steps.find((s) => s.id === params.step) : undefined;
  const u = cur ? unitOfWo(cur.wo.wo_number) : null;
  const serial = useQuery<Serial>(cur?.wo.serial_id ? `/serials/${cur.wo.serial_id}` : null, undefined, { maxAgeMs: 600_000 });
  const serialNo = serial.data?.serial_no ?? null;
  const words = { step: stepLabel, who: (s: StepExecution) => { const w = whoWords(s, d); return [w.top, w.sub].filter(Boolean).join(" · "); }, note: (s: StepExecution) => noteText(s.notes).text };
  const scenario = steps.find((s) => typeof s.scenario === "string")?.scenario as string | undefined;
  const simMarked = !!cur && woIsSim(cur);

  // The route as a stepper: stations passed (with when), the one it's at, any with a failed step.
  const doneAt = new Map(steps.filter((s) => isStationStep(s.step_code)).map((s) => [s.step_code, s.occurred_at]));
  const failedAt = new Set(legs.filter((l) => l.steps.some((s) => s.result === "fail")).map((l) => l.code ?? l.key));
  const life: LifeStage[] = (route ?? []).map((code) => ({
    key: code,
    label: stationShort(code),
    date: doneAt.get(code) ?? null,
    note: !doneAt.has(code) && code === pos.station && inBuild ? "Now" : undefined,
    state: failedAt.has(code) ? "problem" : doneAt.has(code) ? "done" : code === pos.station && inBuild ? "current" : "upcoming",
  }));

  const groups: GroupDef[] = useMemo(
    () =>
      legs.map((leg): GroupDef => {
        const fails = leg.steps.filter((s) => s.result === "fail").length;
        const flags = leg.steps.filter(expired).length;
        const now = leg.code === null && inBuild;
        const mix: Mix[] = [
          { label: "failed", count: fails, tone: "bad" },
          { label: "expired", count: flags, tone: "warn", tip: "Done with an expired calibration or qualification" },
        ];
        return {
          key: `${cur?.key}:${leg.key}`,
          label: leg.label,
          mix,
          fact: now ? "Now" : leg.doneAt ? fmtStamp(leg.doneAt) : undefined,
          attention: fails + flags > 0,
          open: now || legs.length <= 2,
          rows: leg.steps.map((s) => {
            const w = whoWords(s, d, simMarked);
            return {
              key: s.id,
              title: stepLabel(s.step_code),
              badge: s.result === "fail" ? <Badge tone="bad" plain>Failed</Badge> : expired(s) ? <Badge tone="warn" plain tip={s.calibration_snapshot?.valid === false ? calWords(s.calibration_snapshot) : `${qualWords(s)}`}>Expired</Badge> : undefined,
              fact: w.known ? w.top : undefined,
              hint: `${s.step_code} · ${fmtStamp(s.occurred_at)}${w.title ? ` · ${w.title}` : ""}`,
              selected: params.step === s.id,
              onOpen: () => setParams({ step: params.step === s.id ? "" : s.id }),
            };
          }),
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [legs, cur?.key, inBuild, d, simMarked, params.step],
  );

  const more: MenuItemDef[] = [
    ...(serialNo ? [{ key: "journey", label: "Unit journey", onSelect: () => open({ kind: "mfg.journey", params: { serial: serialNo } }) }] : []),
    ...(cur ? [{ key: "record", label: "Work order record", onSelect: () => open(entityPage("work_order", cur.key)) }] : []),
  ];
  const where = cur ? (route?.length ? positionWords(pos) : steps.length ? progressLine(sum, cur.wo.status === "complete", null, !!q.data?.next_cursor) : "") : "";
  const narrow = !!width && width < 760;
  const empty = !all.length
    ? "No work orders yet"
    : !cur
      ? "That work order isn't here. Pick another above."
      : q.loading && !steps.length
        ? "Getting this traveler's steps"
        : cur.wo.status === "open"
          ? "Not started: the first step shows up when the unit reaches a station"
          : "No steps recorded yet";

  return (
    <>
      <ViewHead
        view={view}
        title="Traveler"
        sim={simMarked ? (scenario ?? u?.runCode ?? true) : null}
        badge={sum.fail ? <Badge tone="bad" count={sum.fail} tip="Steps on this traveler that failed">failed</Badge> : cur ? <Badge tone={STAGE_BADGE[cur.wo.status].tone}>{STAGE_BADGE[cur.wo.status].label}</Badge> : null}
        tip="One build, station by station: each step, who did it and when. Steps done on a sub-assembly count toward the unit."
        more={more}
        exp={{
          name: u ? `Traveler ${u.title}` : "Traveler",
          short: u ? [`${u.title} traveler`, u.title] : [],
          what: u ? `Traveler of ${u.title}` : "Traveler",
          table: () => travelerSheetTable(steps, d, words),
          rows: steps.length,
        }}
        tools={
          <WoCombobox
            id={comboId}
            all={all}
            cur={cur}
            onPick={(wo) => setParams({ wo, step: "" })}
          />
        }
      />
      {cur && u && (
        <p className="mfg-trav-line">
          <b>{unitTitle(cur, true)}</b>
          {where && <span>{where}</span>}
          {span !== null && <span>{cur.wo.status === "complete" ? `Built in ${duration(span)}` : `${duration(span)} so far`}</span>}
        </p>
      )}
      {life.length > 1 && life.length <= 9 && <Lifetime label={u ? `Stations of ${u.title}` : "Stations"} stages={life} current={inBuild ? pos.station : null} />}
      <div className={"mfg-split" + (sel ? " has-panel" : "") + (sel && narrow ? " narrow" : "")}>
        {!(sel && narrow) && (
          <div className="mfg-split-main">
            {q.error && !steps.length ? (
              <ErrorLine error={q.error} what="this traveler" onRetry={onRetry} />
            ) : (
              <GroupedList groups={groups} persistKey="mfg.sheet.traveler" label="Steps by station" empty={empty} />
            )}
          </div>
        )}
        {sel && cur && <StepPanel s={sel} i={steps.indexOf(sel)} n={steps.length} d={d} cur={cur} took={stepDurations(steps).get(sel.id) ?? null} onClose={() => setParams({ step: "" })} />}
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
        <span className="mfg-panel-count">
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
