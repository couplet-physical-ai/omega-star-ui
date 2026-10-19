// The journey's body: one collapsible section per life step (the current one open), each with its sub-steps,
// what was recorded in it and its own events; header badges say why to open it ("4 of 4 passed", "On the road").

import { Check, Circle } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Badge, type Tone } from "../../../ui/flow";
import { Section } from "../parts";
import { BuildBody, buildBadge, failedSteps, MeasurementsBlock, PeopleBlock, realTests } from "./Build";
import { lifeOf, rowsByStep, type LifeStep, type StepKey } from "./life";
import { commissioning, ems, partsTree, where, type Provenance } from "./model";
import { PartsBody, partsBadge } from "./Parts";
import { CommissioningBlock, EmsBlock, hasShipping, InstallBody, scanCount, ShippingBody } from "./Site";
import { timelineRows, type TlRow } from "./timeline";
import { EventLines } from "./TimelineSection";
import type { Journey } from "./types";
import { fullTime, shortDay } from "./words";

interface StepProps {
  j: Journey;
  p: Provenance;
  /** The open sub-unit in Build (`params.unit`). */
  unit: string;
  onUnit(serial: string): void;
}

type B = { text: string; tone?: Tone; count?: number; tip?: string };
// "1 event" says nothing the open section doesn't: a step's badges are its state, never a count of its lines.
const eventsBadge = (_rows: readonly TlRow[]): B | null => null;

/** What each step holds (null = nothing recorded) and its ≤ 2 header badges. */
const STEP: Record<StepKey, { has(j: Journey): boolean; body(x: StepProps): ReactNode; badges(j: Journey, rows: readonly TlRow[]): (B | null)[]; skip?(r: TlRow): boolean }> = {
  procure: {
    has: (j) => partsTree(j).length > 0 || !!j.bom?.length,
    body: ({ j }) => <PartsBody j={j} />,
    badges: (j, rows) => {
      const b = partsBadge(j);
      return [b ? { text: b.text, tone: b.tone } : null, eventsBadge(rows)];
    },
  },
  build: {
    has: (j) => j.steps.length > 0 || j.units.length > 1 || !!j.people?.length || realTests(j.tests).length > 0,
    body: ({ j, p, unit, onUnit }) => (
      <>
        <BuildBody j={j} open={unit} onOpen={onUnit} />
        <PeopleBlock j={j} />
        <MeasurementsBlock j={j} sim={p.sim} />
      </>
    ),
    badges: (j, rows) => {
      const bad = failedSteps(j);
      const steps = buildBadge(j);
      return [steps ? { text: steps } : eventsBadge(rows), bad ? { count: bad, text: "failed", tone: "bad" } : null];
    },
  },
  ship: {
    has: hasShipping,
    body: ({ j }) => <ShippingBody j={j} />,
    badges: (j, rows) => [j.in_transit ? { text: "On the road", tone: "info" } : null, eventsBadge(rows)],
  },
  deploy: {
    has: (j) => {
      const d = j.deployment;
      return !!(d?.site || d?.installs.length || d?.cables.length || scanCount(j)) || where(j).kind === "yard";
    },
    body: ({ j, p }) => <InstallBody j={j} p={p} />,
    // The scans are the place line's hover; the install's own event is the place line.
    badges: () => [],
    skip: (r) => r.kind === "site_install" || r.kind === "scan",
  },
  commission: {
    has: (j) => !!commissioning(j),
    body: ({ j, p }) => <CommissioningBlock j={j} simClock={p.simClock} />,
    badges: (j, rows) => {
      const c = commissioning(j);
      if (!c) return [eventsBadge(rows)];
      const verdict: B = c.failed ? { count: c.failed, text: "failed", tone: "bad" } : { text: `${c.passed} of ${c.checks.length} passed`, tone: c.latest.status === "complete" ? "good" : "info" };
      return [verdict, c.attempts > 1 ? { count: c.attempts, text: "runs" } : eventsBadge(rows)];
    },
  },
  operate: {
    // The badge says Linked and the Now line the power; only an unlinked unit needs the EMS line.
    has: (j) => !!ems(j) && !ems(j)!.link,
    body: ({ j }) => <EmsBlock j={j} />,
    badges: (j, rows) => {
      const e = ems(j);
      return [e ? { text: e.label, tone: e.tone === "ok" ? "good" : "neutral" } : null, eventsBadge(rows)];
    },
  },
};

function Badges({ list }: { list: readonly (B | null)[] }) {
  const shown = list.filter((b): b is B => !!b).slice(0, 2);
  if (!shown.length) return null;
  return <>{shown.map((b, i) => <Badge key={i} plain tone={b.tone} count={b.count} tip={b.tip} dot={false}>{b.text}</Badge>)}</>;
}

/** Worth listing: more than one sub-step and at least one of them on record. */
const subsWorth = (step: LifeStep) => step.subs.length > 1 && step.subs.some((s) => s.state !== "pending" && !s.unrecorded);

/** A step's sub-steps (Final assembly, In transit…) as one-line rows. */
function SubSteps({ step }: { step: LifeStep }) {
  if (!subsWorth(step)) return null;
  return (
    <ul className="jr-subs" aria-label={`${step.label} steps`}>
      {step.subs.map((s) => (
        <li key={s.key} className={`jr-sub ${s.state}`}>
          <span className="jr-sub-mark" aria-hidden>{s.state === "done" ? <Check size={12} strokeWidth={2.5} /> : <Circle size={10} strokeWidth={2.5} />}</span>
          <span className="jr-sub-label">{s.label}</span>
          <span className="jr-sub-when">
            {s.unrecorded ? "" : s.at && s.state !== "pending" ? <time dateTime={s.at} title={fullTime(s.at)}>{shortDay(s.at)}</time> : s.state === "current" ? "now" : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function StepSection({ step, rows: all, x }: { step: LifeStep; rows: readonly TlRow[]; x: StepProps }) {
  const def = STEP[step.key];
  const has = def.has(x.j);
  // What the body already says (the install's place and scans) isn't a line again.
  const rows = has && def.skip ? all.filter((r) => !def.skip!(r)) : all;
  const reached = step.state !== "upcoming";
  const content = has || rows.length > 0 || subsWorth(step);
  if (!content && !reached) return null;
  const badges = def.badges(x.j, rows).filter(Boolean);
  // Nothing on record for this step: absent (the stepper already says it was done), unless its badges say something.
  if (!content) {
    if (!badges.length) return null;
    return <Section title={step.label} id={step.id} collapsible={false} badges={<Badges list={badges} />} className="jr-step is-empty" />;
  }
  const open = step.state === "current" || step.state === "problem";
  return (
    <Section title={step.label} id={step.id} defaultOpen={open} badges={<Badges list={badges} />} className="jr-step">
      <SubSteps step={step} />
      {has && def.body(x)}
      <EventLines rows={rows} />
    </Section>
  );
}

export function StepSections(x: StepProps) {
  const life = useMemo(() => lifeOf(x.j), [x.j]);
  const rows = useMemo(() => rowsByStep(timelineRows(x.j, x.p)), [x.j, x.p]);
  return <>{life.steps.map((s) => <StepSection key={s.key} step={s} rows={rows.get(s.key) ?? []} x={x} />)}</>;
}
