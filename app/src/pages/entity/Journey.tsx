// A P3's journey from GET /serials/{id}/journey, read as its six-step life (Parts → … → Operate): header,
// lifetime, Now, one section per step, then Timeline and Details. Read-only. The pieces live in ./journey/.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "../../omega/data";
import { JourneyHeader, JourneyLife, JourneyNow } from "./journey/Header";
import { sectionOf, STEPS } from "./journey/life";
import { provenance } from "./journey/model";
import { useWithLoose } from "./journey/data";
import { RawDetails } from "./journey/Site";
import { StepSections } from "./journey/Steps";
import { timelineRows, type TlFilter, type TlView } from "./journey/timeline";
import { TimelineBody } from "./journey/TimelineSection";
import type { Journey } from "./journey/types";
import { setSimClock } from "./journey/words";
import { FoldContext, Section, useEntityNav, useFold } from "./parts";
import "./journey.css";

export type * from "./journey/types";

/** Any of these changing can move a stage, so the query refetches on their sync events. */
export const JOURNEY_TYPES = [
  "serials", "stock_moves", "genealogy_edges", "genealogy_events", "step_executions", "installed_assets", "scans", "lots",
  "provisionings", "commissionings", "ems_links",
];
/** Only a unit on the road follows GPS fixes, so other journeys don't refetch on every fix. */
export const JOURNEY_TRANSIT_TYPES = [...JOURNEY_TYPES, "shipments", "vehicle_positions", "sites"];

/** A server without the endpoint (or a proxy) can answer something else; render only a journey. */
export const isJourney = (d: unknown): d is Journey => Array.isArray((d as Journey | undefined)?.stages);

export function useJourney(serialId: string | null) {
  const [moving, setMoving] = useState(false);
  const types = moving ? JOURNEY_TRANSIT_TYPES : JOURNEY_TYPES;
  const q = useQuery<Journey>(serialId ? `/serials/${encodeURIComponent(serialId)}/journey` : null, undefined, { types, maxAgeMs: 5000 });
  const inTransit = isJourney(q.data) && !!q.data.in_transit;
  useEffect(() => setMoving(inTransit), [inTransit]);
  return q;
}

/** The sections, in reading order (the `section` param opens and scrolls to one; older ids still work). */
export const SECTIONS = [
  ...STEPS.map((s) => ({ id: s.id, label: s.label })),
  { id: "timeline", label: "Timeline" },
  { id: "details", label: "Details" },
] as const;

const FILTERS: readonly TlFilter[] = ["all", "factory", "site", "status", "steps"];

/** The view state a link can carry: section, the open sub-unit, the timeline's filter, sub-units and length. */
export function viewOf(params: Record<string, string>): { section: string; unit: string; tl: TlView } {
  const f = params.tl as TlFilter;
  return { section: sectionOf(params.section), unit: params.unit ?? "", tl: { filter: FILTERS.includes(f) ? f : "all", sub: params.tlsub === "1", all: params.tlall === "1" } };
}

export function JourneyView({ j: served, params = {}, setParams = () => {}, actions }: { j: Journey; params?: Record<string, string>; setParams?(p: Record<string, string>): void; actions?: ReactNode }) {
  // A planned unit's parts that are built but not fitted yet (its lens panels) show as such, not as nothing.
  const j = useWithLoose(served);
  const p = useMemo(() => provenance(j), [j]);
  setSimClock(p.simClock);
  const v = viewOf(params);
  const outer = useFold();
  const fold = useMemo(() => ({ openAll: outer.openAll, target: v.section || null }), [outer.openAll, v.section]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!v.section) return;
    ref.current?.querySelector(`#ent-${CSS.escape(v.section)}`)?.scrollIntoView?.({ block: "start" });
  }, [v.section]);
  const tlCount = useMemo(() => timelineRows(j, p).filter((r) => v.tl.sub || !r.sub).length, [j, p, v.tl.sub]);
  return (
    <FoldContext.Provider value={fold}>
      <div className="jr" ref={ref}>
        <JourneyHeader j={j} p={p} actions={actions} />
        <JourneyLife j={j} />
        <JourneyNow j={j} p={p} />
        <div className="ent-main jr-main">
          <StepSections j={j} p={p} unit={v.unit} onUnit={(unit) => setParams({ unit })} />
          {tlCount > 0 && (
            <Section title="Timeline" id="timeline" count={tlCount} defaultOpen={!!(params.tl || params.tlsub || params.tlall)}>
              <TimelineBody
                j={j} p={p} view={v.tl}
                setView={(x) => setParams({ ...(x.filter !== undefined ? { tl: x.filter === "all" ? "" : x.filter } : {}), ...(x.sub !== undefined ? { tlsub: x.sub ? "1" : "" } : {}), ...(x.all !== undefined ? { tlall: x.all ? "1" : "" } : {}) })}
              />
            </Section>
          )}
          <Section title="Details" id="details" aside={<UnitRecord j={j} />}>
            <RawDetails j={j} />
          </Section>
        </div>
      </div>
    </FoldContext.Provider>
  );
}

/** The serial record, from the Details row (the journey is that record's life, expanded). */
function UnitRecord({ j }: { j: Journey }) {
  const nav = useEntityNav();
  return <button type="button" className="btn jr-record" onClick={() => nav.open("serial", j.serial_id)}>Open unit record</button>;
}

/** The six-step lifetime alone, for a page that wants the journey at a glance. */
export function SerialJourney({ serialId }: { serialId: string }) {
  const q = useJourney(serialId);
  const j = isJourney(q.data) ? q.data : null;
  if (!j) return null;
  return <JourneyLife j={j} />;
}
