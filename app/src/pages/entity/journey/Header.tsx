// The journey's top (DESIGN §3c): the serial record's header (title · status · Sim, [Change unit] + the next
// step), the six-step lifetime and one Now line. No eyebrow, code, lede or fact cards: those are tips and sections.

import { Radio } from "lucide-react";
import type { ReactNode } from "react";
import { Lifetime, PageHeader } from "../../../ui/flow";
import { Status } from "../../../ui/human";
import { StatusHook } from "../frame/Header";
import { NowLine } from "../frame/Now";
import { KindIcon, useEntityNav } from "../parts";
import { lifeOf, nowOf } from "./life";
import { nextStep, type Next, type Provenance } from "./model";
import type { Journey } from "./types";
import { unitTitle } from "./words";

const TIP = "One P3's whole life, from its parts to running at its site. Open a step to see what happened in it.";

export function JourneyHeader({ j, p, actions }: { j: Journey; p: Provenance; actions?: ReactNode }) {
  const title = unitTitle(j.serial_no, j.part_name);
  return (
    <div className="ent-head" data-present="header">
      <PageHeader
        title={<span title={j.serial_no}>{title}</span>}
        icon={<KindIcon type="serial" size={18} />}
        sim={p.sim ? (p.scenario ?? true) : null}
        badges={<StatusHook type="serial" status={j.journey_status} />}
        actions={<>{actions}<NextAction j={j} /></>}
        tip={p.simClock ? `${TIP} Times are the simulation's clock, in UTC.` : TIP}
      />
    </div>
  );
}

/** The one thing to do next, as the header's second action (live view, follow the truck, commissioning). */
function NextAction({ j }: { j: Journey }) {
  const nav = useEntityNav();
  const n = nextStep(j);
  const go = n ? goTo(j, n, nav) : null;
  if (!n?.action || !go) return null;
  const live = n.action.to === "unit";
  return (
    <button type="button" className="btn" onClick={go} title={n.text}>
      {live && <Radio aria-hidden />} {n.action.label}
    </button>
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

/** Parts → Build → Ship → Install → Commission → Operate, a date (or "Done") under each reached step. */
export function JourneyLife({ j }: { j: Journey }) {
  const life = lifeOf(j);
  return <Lifetime className="ent-life jr-life" stages={life.steps} current={life.current} label={`Life of ${unitTitle(j.serial_no, j.part_name)}`} />;
}

export function JourneyNow({ j, p }: { j: Journey; p: Provenance }) {
  const n = nowOf(j, p);
  return <NowLine text={n.text} at={n.at} badge={n.badge} tip={n.tip} />;
}

/** The current stage's pill for compact places. */
export const StagePill = ({ j }: { j: Journey }) => <Status entity="serial" value={j.journey_status} />;
