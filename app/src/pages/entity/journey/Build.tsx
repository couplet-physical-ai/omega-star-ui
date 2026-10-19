// The Build step: the P3, then its black box, lens panels and sub-assemblies, each with its steps and a
// time-ordered step bar; who worked on it and for how long; the measurements with real limits.

import { Bot, Check, ChevronRight, Cog, HardHat, Truck, User, X, type LucideIcon } from "lucide-react";
import { measureLabel, MoreDetails, personName, Status, statusWord, stepParts } from "../../../ui/human";
import { lineSeconds, rootOf, unitsTopDown } from "./model";
import { measureValue } from "../serial/words";
import { RecordLink } from "./links";
import type { Journey, JourneyStep, JourneyTest, JourneyUnit, JourneyWorker } from "./types";
import { cell, fullTime, listText, placeName, roleWord, shortDay, stepTitle, stepWho, nameText, subName, took } from "./words";

const ms = (ts: string | null | undefined) => (ts ? Date.parse(ts) : NaN);
const isPass = (r: string | undefined) => !r || /^(pass|ok|done)$/i.test(r);
/** 0 s from a simulation means "not recorded", not "instant". */
const tookText = (s: number | null | undefined) => (s ? took(s) : "—");

// ---------- how it was built ----------

/** The P3, its black box, lens panels and sub-assemblies, each with its steps; null when no build was recorded. */
export function BuildBody({ j, open, onOpen }: { j: Journey; open: string; onOpen(serial: string): void }) {
  const units = unitsTopDown(j.units);
  const root = rootOf(j)?.serial_no;
  if (!units.length || (!j.steps.length && units.length < 2)) return null;
  return (
    <div className="jr-units">
      {units.map((u) => <UnitRow key={u.serial_id} u={u} j={j} isRoot={u.serial_no === root} open={u.serial_no === root ? open !== "-" : open === u.serial_no} onOpen={onOpen} />)}
    </div>
  );
}

/** "12 steps · 3 h 20 min" for the Build step's header badge. */
export function buildBadge(j: Journey): string {
  if (!j.steps.length) return "";
  const line = lineSeconds(j.steps);
  return `${j.steps.length} steps${line > 0 ? ` · ${took(line)}` : ""}`;
}

/** Steps that did not pass, for an attention badge. */
export const failedSteps = (j: Journey) => j.steps.filter((s) => !isPass(s.result)).length;

function fittedLine(u: JourneyUnit, j: Journey): string {
  if (!u.installed_at || !u.parent_serial_no) return "";
  const fill = j.bom?.flatMap((l) => l.fills).find((f) => f.code === u.serial_no);
  const parent = u.parent_serial_no === j.serial_no ? "the P3" : subName(u.parent_serial_no);
  return `Fitted to ${parent} on ${shortDay(u.installed_at)}${fill?.by ? ` by ${personName(fill.by)}` : ""}`;
}

function UnitRow({ u, j, isRoot, open, onOpen }: { u: JourneyUnit; j: Journey; isRoot: boolean; open: boolean; onOpen(serial: string): void }) {
  const steps = j.steps.filter((s) => s.serial_no === u.serial_no).sort((a, b) => ms(a.started_at ?? a.occurred_at) - ms(b.started_at ?? b.occurred_at));
  const who = [...new Set(steps.map((s) => stepWho(s).text).filter(Boolean))];
  const first = steps[0]?.started_at ?? steps[0]?.occurred_at;
  const fitted = fittedLine(u, j);
  const summary = [steps.length ? `${steps.length} ${steps.length === 1 ? "step" : "steps"}` : "", who.length > 2 ? `${who.length} workers` : listText(who), first ? shortDay(first) : ""].filter(Boolean).join(" · ");
  const name = isRoot ? "The P3" : subName(u.serial_no, u.part_name);
  return (
    <details className="jr-unit" open={open} onToggle={(e) => (e.currentTarget.open !== open ? onOpen(e.currentTarget.open ? u.serial_no : isRoot ? "-" : "") : undefined)}>
      <summary>
        <ChevronRight size={14} aria-hidden className="jr-unit-chev" />
        <span className="jr-unit-name">{name}</span>
        {!name.toLowerCase().includes(roleWord(u.role).toLowerCase()) && <span className="jr-role">{roleWord(u.role)}</span>}
        <span className="jr-unit-sum">{summary || fitted || "No steps recorded"}</span>
      </summary>
      <div className="jr-unit-body">
        <p className="jr-unit-meta">
          {!isRoot && <RecordLink type="serial" id={u.serial_id} title={`${u.serial_no} · open the unit`}>Open {name.toLowerCase()}</RecordLink>}
          {fitted && <span>{fitted}.</span>}
        </p>
        {steps.length > 1 && <StepBar steps={steps} />}
        {steps.length > 0 ? <StepTable steps={steps} /> : null}
      </div>
    </details>
  );
}

/** The unit's steps as one time-ordered bar: each segment's width is its time (steps without time get a sliver). */
function StepBar({ steps }: { steps: readonly JourneyStep[] }) {
  const total = steps.reduce((n, s) => n + (s.duration_s ?? 0), 0);
  if (total <= 0) return null;
  const label = steps.map((s) => `${stepTitle(s.step_code, buildTotal(steps, s))} ${tookText(s.duration_s)}`).join(", ");
  return (
    <div className="jr-stepbar" role="img" aria-label={`Time per step: ${label}`}>
      {steps.map((s, i) => (
        <span key={s.step_id ?? `${s.step_code}${i}`} className={`jr-seg${isPass(s.result) ? "" : " bad"}`} style={{ flexGrow: Math.max(s.duration_s ?? 0, total / 200) }} title={`${stepTitle(s.step_code, buildTotal(steps, s))} · ${tookText(s.duration_s)}`} />
      ))}
    </div>
  );
}

const buildTotal = (steps: readonly JourneyStep[], s: JourneyStep) => (s.step_code.startsWith("build/") ? steps.filter((x) => x.step_code.startsWith("build/")).length : undefined);

function StepTable({ steps }: { steps: readonly JourneyStep[] }) {
  return (
    <div className="h-stack-wrap">
      <table className="table h-stack jr-steps">
        <thead>
          <tr><th>Step</th><th>Where</th><th>Who</th><th>When</th><th className="num">Took</th><th>Result</th></tr>
        </thead>
        <tbody>
          {steps.map((s, i) => {
            const who = stepWho(s);
            const at = s.started_at ?? s.occurred_at;
            return (
              <tr key={s.step_id ?? `${s.step_code}${i}`}>
                <td data-label="Step">{stepTitle(s.step_code, buildTotal(steps, s))}</td>
                <td data-label="Where">{placeName(s.station) || "—"}</td>
                <td data-label="Who" title={who.title}>{who.text || "—"}</td>
                <td data-label="When"><time dateTime={at} title={fullTime(at)}>{cell(at)}</time></td>
                <td data-label="Took" className="num" title={s.duration_s ? `${s.duration_s} s` : "No time recorded"}>{tookText(s.duration_s)}</td>
                <td data-label="Result">{isPass(s.result) ? <span className="jr-ok"><Check size={13} aria-hidden /> Passed</span> : <span className="jr-bad"><X size={13} aria-hidden /> {statusWord("checklist", s.result).label}</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------- people and time ----------

const KIND_ICON: Record<string, LucideIcon> = { person: User, technician: HardHat, operator: HardHat, robot: Bot, vehicle: Truck, equipment: Cog };
const KIND_WORD: Record<string, string> = { person: "Person", technician: "Technician", operator: "Operator", robot: "Robot", vehicle: "Vehicle", equipment: "Equipment" };

export function PeopleBlock({ j }: { j: Journey }) {
  const people = j.people ?? [];
  if (!people.length) return null;
  const max = Math.max(...people.map((p) => p.total_s), 0);
  const unitsOf = (w: JourneyWorker) => w.serials.map((s) => (s === j.serial_no ? "the P3" : subName(s)));
  return (
    <div className="jr-block" id="jr-people">
      <h3 className="jr-block-h" title="Labour recorded for each step; without it, the time the step took">People <span className="h-count">{people.length}</span></h3>
      <ul className="jr-people">
        {people.map((w) => {
          const agent = /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(w.name);
          const Icon = agent ? Bot : (KIND_ICON[w.kind] ?? User);
          const kindWord = agent ? "Agent" : (KIND_WORD[w.kind] ?? w.kind);
          return (
            <li key={`${w.kind}:${w.name}`} className="jr-person">
              <span className="jr-person-icon" title={kindWord}><Icon size={14} aria-hidden /><span className="h-sr">{kindWord}</span></span>
              <span className="jr-person-name">{nameText(w.name)}</span>
              <span className="jr-person-what">{w.steps.length} {w.steps.length === 1 ? "step" : "steps"} on {w.serials.length === 1 ? unitsOf(w)[0] : `${w.serials.length} units`}</span>
              <span className="jr-person-bar" aria-hidden><span style={{ width: `${max > 0 ? (w.total_s / max) * 100 : 0}%` }} /></span>
              <span className={`jr-person-time num${w.total_s ? "" : " none"}`}>{w.total_s ? took(w.total_s) : "No time recorded"}</span>
              <span className="jr-person-when" title={w.first_at ? `${fullTime(w.first_at)} → ${fullTime(w.last_at)}` : undefined}>{dayRange(w.first_at, w.last_at)}</span>
            </li>
          );
        })}
      </ul>
      <MoreDetails label="Steps by worker">
        <dl className="jr-dl">
          {people.map((w) => (
            <div key={`${w.kind}:${w.name}`}>
              <dt>{nameText(w.name)}</dt>
              <dd>{listText([...new Set(w.steps.map(stepGroup))])} · {listText([...new Set(w.stations.map((s) => placeName(s)))])} · {listText(unitsOf(w))}</dd>
            </div>
          ))}
        </dl>
      </MoreDetails>
    </div>
  );
}

/** Build steps by what they built ("Build harness sub-assembly"), station steps by what was done. */
function stepGroup(code: string): string {
  const p = stepParts(code);
  return p.type === "build" ? p.label.replace(/ · step \d+$/, "") : stepTitle(code);
}

function dayRange(a: string | null, b: string | null): string {
  if (!a) return "";
  const x = shortDay(a);
  const y = shortDay(b);
  return !y || x === y ? x : `${x} – ${y}`;
}

// ---------- measurements ----------

/** Cycle times are the steps' own durations (shown there); this keeps readings that have limits or a verdict. */
export const realTests = (tests: readonly JourneyTest[] | undefined) => (tests ?? []).filter((t) => t.name !== "station_cycle_time" && (t.pass !== null || t.lower_limit !== null || t.upper_limit !== null));

/** The kit's measurement label with the plant's acronyms kept ("TES heater power", "HTF loop pressure decay"). */
const measureText = (name: string) => measureLabel(name).replace(/\b(Tes|Htf|Pcu|Ems|Eol|Bb)\b/g, (w) => w.toUpperCase());

// Readings and limits in the serial page's words: "1,450 MΩ", "96.4%", "0.8 kPa per 10 min".
const reading = (v: number | string | null | undefined, unit: string | null | undefined) => (v === null || v === undefined ? "" : measureValue(v, unit) || String(v));
const limits = (t: JourneyTest) =>
  t.lower_limit !== null && t.upper_limit !== null ? `${reading(t.lower_limit, null)}–${reading(t.upper_limit, t.unit)}` : t.lower_limit !== null ? `≥ ${reading(t.lower_limit, t.unit)}` : t.upper_limit !== null ? `≤ ${reading(t.upper_limit, t.unit)}` : "—";

export function MeasurementsBlock({ j, sim }: { j: Journey; sim: boolean }) {
  const tests = realTests(j.tests);
  if (!tests.length) return null;
  const source = (s: string) => (s === "sim" ? "Simulation" : sim && s === "rig" ? "Test rig (simulated)" : statusWord("measurement_source", s).label);
  return (
    <div className="jr-block" id="jr-checks">
      <h3 className="jr-block-h">Measurements <span className="h-count">{tests.length}</span></h3>
      <div className="h-stack-wrap">
        <table className="table h-stack">
          <thead>
            <tr><th>Measurement</th><th>On</th><th className="num">Reading</th><th className="num">Limit</th><th>Result</th><th>From</th></tr>
          </thead>
          <tbody>
            {tests.map((t, i) => (
              <tr key={`${t.serial_no}/${t.name}/${i}`}>
                <td data-label="Measurement">{measureText(t.name)}</td>
                <td data-label="On">{t.serial_no === j.serial_no ? "The P3" : subName(t.serial_no)}</td>
                <td data-label="Reading" className="num">{reading(t.value, t.unit) || "—"}</td>
                <td data-label="Limit" className="num">{limits(t)}</td>
                <td data-label="Result">{t.pass === null ? "—" : <Status entity="checklist" value={t.pass ? "pass" : "fail"} />}</td>
                <td data-label="From" title={fullTime(t.at)}>{source(t.source)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
