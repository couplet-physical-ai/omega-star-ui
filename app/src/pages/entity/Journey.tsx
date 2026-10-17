// A P3's journey from GET /serials/{id}/journey: raw lots → sub-assemblies → black box → P3 + lens
// panels → shipped → in transit → deployment site → operating. Read-only. The pieces live in ./journey/.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "../../omega/data";
import { BuildSection, MeasurementsSection, PeopleSection, realTests } from "./journey/Build";
import { JourneyHeader, StageRail } from "./journey/Header";
import { provenance, stagesOf } from "./journey/model";
import { useWithLoose } from "./journey/data";
import { PartsSection } from "./journey/Parts";
import { hasShipping, hasSite, RawDetails, ShippingSection, SiteSection } from "./journey/Site";
import type { TlFilter, TlView } from "./journey/timeline";
import { TimelineSection } from "./journey/TimelineSection";
import type { Journey } from "./journey/types";
import { setSimClock } from "./journey/words";
import { Section, StatusPill } from "./parts";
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

/** The sections, in reading order (the `section` param scrolls to one). */
export const SECTIONS = [
  { id: "parts", label: "Parts" },
  { id: "build", label: "How it was built" },
  { id: "people", label: "People" },
  { id: "checks", label: "Measurements" },
  { id: "shipping", label: "Shipping" },
  { id: "site", label: "At the site" },
  { id: "timeline", label: "Timeline" },
] as const;

const FILTERS: readonly TlFilter[] = ["all", "factory", "site", "status", "steps"];

/** The view state a link can carry: section, the open sub-unit, the timeline's filter, sub-units and length. */
export function viewOf(params: Record<string, string>): { section: string; unit: string; tl: TlView } {
  const f = params.tl as TlFilter;
  return { section: params.section ?? "", unit: params.unit ?? "", tl: { filter: FILTERS.includes(f) ? f : "all", sub: params.tlsub === "1", all: params.tlall === "1" } };
}

export function JourneyView({ j: served, params = {}, setParams = () => {}, actions }: { j: Journey; params?: Record<string, string>; setParams?(p: Record<string, string>): void; actions?: ReactNode }) {
  // A planned unit's parts that are built but not fitted yet (its lens panels) show as such, not as nothing.
  const j = useWithLoose(served);
  const p = useMemo(() => provenance(j), [j]);
  setSimClock(p.simClock);
  const stages = useMemo(() => stagesOf(j), [j]);
  const v = viewOf(params);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!v.section) return;
    ref.current?.querySelector(`#jr-${CSS.escape(v.section)}`)?.scrollIntoView?.({ block: "start" });
  }, [v.section]);
  const shown: Record<string, boolean> = { people: !!j.people?.length, checks: realTests(j.tests).length > 0, shipping: hasShipping(j), site: hasSite(j) };
  const present = SECTIONS.filter((s) => shown[s.id] ?? true);
  return (
    <div className="jr" ref={ref}>
      <JourneyHeader j={j} p={p} actions={actions} />
      <StageRail j={j} stages={stages} />
      <nav className="jr-toc" aria-label="On this page">
        {present.map((s) => (
          <button key={s.id} type="button" className="jr-link" aria-current={v.section === s.id ? "true" : undefined} onClick={() => (v.section === s.id ? ref.current?.querySelector(`#jr-${s.id}`)?.scrollIntoView?.({ block: "start" }) : setParams({ section: s.id }))}>
            {s.label}
          </button>
        ))}
      </nav>
      <PartsSection j={j} />
      <BuildSection j={j} open={v.unit} onOpen={(unit) => setParams({ unit })} />
      <PeopleSection j={j} />
      <MeasurementsSection j={j} sim={p.sim} />
      <ShippingSection j={j} />
      <SiteSection j={j} p={p} />
      <TimelineSection
        j={j} p={p} view={v.tl}
        setView={(x) => setParams({ ...(x.filter !== undefined ? { tl: x.filter === "all" ? "" : x.filter } : {}), ...(x.sub !== undefined ? { tlsub: x.sub ? "1" : "" } : {}), ...(x.all !== undefined ? { tlall: x.all ? "1" : "" } : {}) })}
      />
      <RawDetails j={j} />
    </div>
  );
}

/** The rail alone, for a serial page that wants the journey at a glance. */
export function SerialJourney({ serialId }: { serialId: string }) {
  const q = useJourney(serialId);
  const j = isJourney(q.data) ? q.data : null;
  if (!j) return q.loading && !q.data ? <Section title="Journey"><div className="ent-loading" aria-busy="true" /></Section> : null;
  return (
    <Section title="Journey" aside={<StatusPill status={j.journey_status} entity="serial" />}>
      <div className="jr">
        <StageRail j={j} stages={stagesOf(j)} />
      </div>
    </Section>
  );
}
