// The journey's first screen: the human title with its code, status and Simulated badge, one lede sentence,
// six key facts, the next step and the stage rail (Factory → Delivery & site).

import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { Callout, EntityTitle, Facts, Lede, NextStep, Status, type Fact } from "../../../ui/human";
import { useEntityNav } from "../parts";
import { commissioning, ems, lede, leadTime, lineSeconds, nextStep, partsCount, partsText, vehicleName, where, type Next, type Provenance, type Where } from "./model";
import type { Journey, JourneyStage } from "./types";
import { fullTime, shortDay, slotWords, stageLabel, took, unitTitle } from "./words";

export function JourneyHeader({ j, p, actions }: { j: Journey; p: Provenance; actions?: ReactNode }) {
  const w = where(j);
  return (
    <div className="jr-head">
      <EntityTitle
        className="ent-head"
        title={unitTitle(j.serial_no, j.part_name)}
        kindLabel="P3 journey"
        code={j.serial_no}
        status={{ entity: "serial", value: j.journey_status }}
        sim={p.sim}
        scenario={p.scenario}
        actions={actions}
      >
        <Lede>{lede(j, p)}</Lede>
      </EntityTitle>
      <Facts className="jr-facts" facts={keyFacts(j, w)} max={6} />
      <Next j={j} />
    </div>
  );
}

function keyFacts(j: Journey, w: Where): Fact[] {
  const parts = partsCount(j.bom);
  const lead = leadTime(j);
  const line = lineSeconds(j.steps);
  const c = commissioning(j);
  const e = ems(j);
  const ok = (on: boolean, text: string) => (on ? <span className="jr-ok"><Check size={13} aria-hidden /> {text}</span> : text);
  return [
    { key: "where", label: "Where", value: w.text || (j.journey_status === "planned" ? "Not started" : ""), tier: "core" },
    { key: "parts", label: "Parts", value: parts ? ok(parts.expected > 0 && !parts.missing, partsText(parts)) : "", tier: "core" },
    { key: "lead", label: "Built in", value: lead ? <span title={`${fullTime(lead.from)} → ${fullTime(lead.to)}: first part received → ${lead.to_what}`}>{took(lead.ms / 1000)}</span> : "", tier: "core" },
    { key: "line", label: "Line time", value: line > 0 ? <span title="Time the line spent on this unit and its parts (overlapping steps counted once)">{took(line)}</span> : "", tier: "core" },
    { key: "comm", label: "Commissioning", value: c ? ok(c.latest.status === "complete" && !c.failed, `${c.passed} of ${c.checks.length} passed`) : "", tier: "core" },
    { key: "ems", label: "Site EMS", value: e ? ok(e.tone === "ok", e.label) : "", tier: "core" },
  ];
}

function Next({ j }: { j: Journey }) {
  const n = nextStep(j);
  const nav = useEntityNav();
  if (!n) return null;
  const go = goTo(j, n, nav);
  if (n.tone === "bad") return <Callout tone="bad" title={n.text} action={go && n.action ? <button type="button" className="btn" onClick={go}>{n.action.label}</button> : undefined} />;
  return (
    <NextStep className="jr-next" action={go ? n.action?.label : undefined} onClick={go ?? undefined}>
      {n.text}
    </NextStep>
  );
}

function goTo(j: Journey, n: Next, nav: ReturnType<typeof useEntityNav>): (() => void) | null {
  const to = n.action?.to;
  if (to === "unit" && nav.openUnit) return () => nav.openUnit!(j.serial_no);
  if (to === "transit" && nav.openTransit && j.in_transit?.tracking) return () => nav.openTransit!(j.in_transit!.tracking!.shipment.id);
  if (to === "commission" && nav.openPage) return () => nav.openPage!({ kind: "deploy.commission", params: j.deployment?.qr ? { qr: j.deployment.qr } : {} });
  if (to === "serial") return () => nav.open("serial", j.serial_id);
  return null;
}

// ---------- the stage rail ----------

const PHASE: Record<string, string> = { manufacturing: "Factory", deployment: "Delivery & site" };
const STATE_WORD: Record<string, string> = { done: "Done", current: "Now", pending: "Not yet" };

const clip = (s: string, words = 4) => {
  const w = s.split(/\s+/).filter(Boolean);
  return w.length > words ? `${w.slice(0, words).join(" ")}…` : s;
};

/** A stage's detail in a few words, from the journey's records (none on a pending stage). */
function stageDetail(s: JourneyStage, j: Journey, w: Where): string {
  if (s.state === "pending") return "";
  const n = (role: string) => j.units.filter((u) => u.role === role).length;
  switch (s.key) {
    case "received": {
      const lots = new Set(j.materials.map((m) => m.lot_id)).size;
      return lots ? `${lots} lots in` : "";
    }
    case "subassemblies":
      return n("subassembly") ? `${n("subassembly")} built` : "";
    case "black_box":
      return n("black_box") ? "Built" : "";
    case "final_assembly":
      return /tested/.test(s.detail) ? "Tested" : n("lens_panel") ? `${n("lens_panel")} lens panels` : "";
    case "shipped": {
      const ship = (j.moves ?? []).find((m) => m.kind === "ship");
      const on = ship?.to ?? j.in_transit?.vehicle;
      return on ? clip(vehicleName(on)) : s.state === "current" ? "Waiting to ship" : "";
    }
    case "commissioning":
      return s.detail ? s.detail.charAt(0).toUpperCase() + s.detail.slice(1) : "";
    case "fitted":
      return s.detail ? `Into ${unitTitle(s.detail)}` : "";
    case "in_deployment":
      return w.site ? clip(w.site.name) : "";
    case "installed": {
      const slot = j.deployment?.installs.find((i) => !i.until)?.slot_code;
      return slot ? slotWords(slot) : "";
    }
    default:
      return "";
  }
}

export function StageRail({ j, stages }: { j: Journey; stages: readonly JourneyStage[] }) {
  const w = where(j);
  const firstOf = (i: number) => i === 0 || stages[i - 1].section !== stages[i].section;
  const anyCurrent = stages.some((s) => s.state === "current");
  const nextIdx = anyCurrent ? -1 : stages.findIndex((s) => s.state === "pending");
  const phases = stages.reduce<{ section: string; n: number }[]>((acc, s, i) => (firstOf(i) ? [...acc, { section: s.section, n: 1 }] : (acc[acc.length - 1].n++, acc)), []);
  return (
    <div className="jr-rail-wrap">
      <div className="jr-phases" aria-hidden style={{ gridTemplateColumns: phases.map((ph) => `${ph.n}fr`).join(" ") }}>
        {phases.map((ph) => <span key={ph.section}>{PHASE[ph.section] ?? ph.section}</span>)}
      </div>
      <ol className="jr-rail" aria-label="Journey stages">
        {stages.map((s, i) => {
          const implied = s.state === "done" && s.evidenced === false;
          const detail = stageDetail(s, j, w);
          return (
            <li key={s.key} className={`jr-stage ${s.state}${implied ? " implied" : ""}${i === nextIdx ? " next" : ""}`} aria-current={s.state === "current" ? "step" : undefined}>
              {firstOf(i) && <span className="jr-phase">{PHASE[s.section] ?? s.section}</span>}
              <span className="jr-dot" aria-hidden title={implied ? "No record of this stage; the unit's later status implies it" : undefined}>
                {s.state === "done" && <Check size={12} strokeWidth={2.5} />}
              </span>
              <span className="jr-stage-text">
                <span className="jr-stage-label">
                  {stageLabel(s.key, s.label)}
                  <span className="h-sr"> — {STATE_WORD[s.state] ?? s.state}{implied ? ", no record" : ""}</span>
                </span>
                {s.state === "current" && <span className="jr-now" aria-hidden>Now</span>}
                {i === nextIdx && <span className="jr-now next" aria-hidden>Next</span>}
                {s.at && s.state !== "pending" && <time dateTime={s.at} title={fullTime(s.at)}>{shortDay(s.at)}</time>}
                {implied && <span className="jr-stage-detail">No record</span>}
                {detail && <span className="jr-stage-detail">{detail}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The current stage's pill for compact places (serial page). */
export const StagePill = ({ j }: { j: Journey }) => <Status entity="serial" value={j.journey_status} />;
