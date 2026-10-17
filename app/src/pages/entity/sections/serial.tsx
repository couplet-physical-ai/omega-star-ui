// A serial's Record page. A top-level unit: what's in it, its commissioning (current run, earlier
// runs folded), quality (or one positive line), people & time, then the timeline. A component
// (black box, lens panel, sub-assembly): what's in it, quality, people & time, timeline; its rail
// tells the "built → fitted into P3 #0088" story and its unit carries the rest. The one rail is
// the frame's LifecycleRail; the timeline's stage filter is `?phase=` in the tab's params.

import { useEffect, useMemo, useRef } from "react";
import { CircleCheck } from "lucide-react";
import type { Serial } from "../../../omega/data";
import { useAsOf, useCommissioningsAt, useInstallsAt } from "../../../omega/replay/context";
import { Empty } from "../../../ui/human";
import { faultCols, installedCols, ncrCols, without, workOrderCols } from "../cols";
import { Callout } from "../frame/Callout";
import { BuildTree } from "../Genealogy";
import { PHASES, type Phase } from "../lifecycle";
import { EntityChip, type Col } from "../parts";
import { SerialTimeline } from "../SerialTimeline";
import { PeopleAndTime } from "../serial/People";
import { PresentCard } from "../serial/PresentCard";
import { useRole } from "../serial/role";
import { CommissioningRuns } from "../serial/Runs";
import { madeFor, serialFactValues, serialLede, serialNext } from "../serial/state";
import { componentWords, moment, siteName, slotName, unitWords } from "../serial/words";
import { useMilestones, useTrail } from "../trail";
import { by, Rel, useRelated } from "./common";
import type { SectionView, TypeModule } from "./types";
import "../serial/serial.css";

const installedOfSerial = without(installedCols, "Serial");
const workOrdersOfSerial = without(workOrderCols, "Serial");
const isPhase = (p: string | undefined): p is Phase => !!p && PHASES.some((x) => x.id === p);

/** The timeline's stage filter lives in the tab's params (`phase`), so a copied link keeps it. */
function usePhaseParam(view: SectionView | undefined) {
  const t = useTrail();
  const adopted = useRef(false);
  const phase = t?.phase ?? null;
  const want = view?.params.phase;
  const setPhase = t?.setPhase;
  const setParams = view?.setParams;
  useEffect(() => {
    if (!setPhase) return;
    if (!adopted.current) {
      adopted.current = true;
      if (isPhase(want) && phase !== want) {
        setPhase(want);
        return;
      }
    }
    if ((phase ?? "") !== (want ?? "")) setParams?.({ phase: phase ?? "" });
    // Only the trail's phase drives the param after the first adopt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, setPhase]);
}

/** Faults and quality reports: tables when there are any, else one positive line; a stub in replay. */
function Quality({ serialId, asOf, noun = "unit" }: { serialId: string; asOf: boolean; noun?: string }) {
  const faults = useRelated("faults", by.serial, serialId);
  const ncrs = useRelated("ncrs", by.serial, serialId);
  if (asOf) return <Empty compact title="Faults and quality reports aren't shown in replay." />;
  if (!faults.length && !ncrs.length) {
    return (
      <p className="es-good-line" role="status">
        <CircleCheck size={16} aria-hidden /> No faults or quality reports on this {noun}.
      </p>
    );
  }
  return (
    <>
      {faults.length > 0 && <Rel title="Faults" rows={faults} cols={faultCols} empty="" />}
      {ncrs.length > 0 && <Rel title="Quality reports" rows={ncrs} cols={ncrCols} empty="" />}
    </>
  );
}

function UnitSections({ row, asOf, params }: { row: Serial; asOf: boolean; params?: SectionView["params"] }) {
  const installs = useInstallsAt(useRelated("installed_assets", by.serial, row.id), row.id);
  const cxs = useCommissioningsAt(useRelated("commissionings", by.serial, row.id), row.id);
  const wos = useRelated("work_orders", by.serial, row.id);
  // One install still in place is in the facts and the lede; a history of moves gets its table.
  // Replay hides the facts, so there the install (as it stood) is its own card.
  const moved = installs.length > 1 || installs.some((i) => i.valid_to);
  return (
    <>
      <PresentCard name="builtfrom"><BuildTree serialId={row.id} /></PresentCard>
      <PresentCard name="commissioning"><CommissioningRuns cxs={cxs} /></PresentCard>
      <PresentCard name="installed">
        {(moved || (asOf && installs.length > 0)) && <Rel title={asOf ? "Installed" : "Where it has been installed"} rows={installs} cols={installedOfSerial as Col<never>[]} empty="" />}
      </PresentCard>
      <PresentCard name="quality"><Quality serialId={row.id} asOf={asOf} /></PresentCard>
      {!asOf && wos.length > 1 && <PresentCard name="workorders"><Rel title="Work orders" rows={wos} cols={workOrdersOfSerial as Col<never>[]} empty="" /></PresentCard>}
      {!asOf && <PresentCard name="people"><PeopleAndTime serialId={row.id} labor={row.attrs?.labor} /></PresentCard>}
      <SerialTimeline serialId={row.id} params={params} />
    </>
  );
}

function ComponentSections({ row, asOf, params }: { row: Serial; asOf: boolean; params?: SectionView["params"] }) {
  return (
    <>
      <PresentCard name="builtfrom"><BuildTree serialId={row.id} title="What went into it" /></PresentCard>
      <PresentCard name="quality"><Quality serialId={row.id} asOf={asOf} noun={componentWords(row.serial_no) ?? "part"} /></PresentCard>
      {!asOf && <PresentCard name="people"><PeopleAndTime serialId={row.id} labor={row.attrs?.labor} /></PresentCard>}
      <SerialTimeline serialId={row.id} params={params} />
    </>
  );
}

function SerialSections({ row, view }: { row: Serial; view?: SectionView }) {
  const asOf = !!useAsOf(row.id);
  const role = useRole(row.id, row.serial_no);
  usePhaseParam(view);
  return role.kind === "component" ? <ComponentSections row={row} asOf={asOf} params={view?.params} /> : <UnitSections row={row} asOf={asOf} params={view?.params} />;
}

/** A component already fitted into a unit while its own status still says Planned (the record lags). */
function SerialCallouts({ row }: { row: Serial }) {
  const role = useRole(row.id, row.serial_no);
  const milestones = useMilestones(row.id);
  const fitted = useMemo(() => milestones?.find((h) => h.kind === "installed_in")?.at ?? null, [milestones]);
  if (role.kind !== "component" || !role.parent || (row.status !== "planned" && row.status !== "in_build")) return null;
  return (
    <Callout title={`Its status still says ${row.status === "planned" ? "Planned" : "Being built"}`}>
      It was fitted into <EntityChip type="serial" id={role.parent.serial_id} label={unitWords(role.parent.serial_no)} />
      {fitted ? ` on ${moment(fitted)}` : ""}, but its own record wasn't updated after that.
    </Callout>
  );
}

const valueFacts = (row: Serial) => {
  const v = serialFactValues(row);
  const made = madeFor(row.serial_no);
  return [
    { key: "made_for", label: "Made for", value: made, hint: "The unit its serial number says it was built for" },
    { key: "built", label: "Built", value: v.wo ? <span className="es-num es-fact-row">{v.builtAt ? moment(v.builtAt) : "Not finished"}<EntityChip type="work_order" id={v.wo.id} /></span> : null },
    { key: "site_now", label: "Site", value: v.place.site ? <EntityChip type="site" id={v.place.site.id} label={siteName(v.place.site)} /> : null },
    {
      key: "position_now", label: "Position",
      value: v.place.install ? <EntityChip type="installed_asset" id={v.place.install.id} label={slotName(v.place.slot) || "Installed"} /> : null,
    },
    // Online shows as the header's badge; the fact only explains a link that isn't live.
    { key: "live_ems", label: "Site EMS", value: v.live && !v.live.startsWith("Online") ? v.live : null },
  ];
};

export const module: TypeModule<Serial> = {
  Sections: SerialSections,
  Callouts: SerialCallouts,
  // The timeline is the serial's history; the generic activity card only repeated it.
  activity: false,
  lede: serialLede,
  nextStep: serialNext,
  facts: valueFacts,
  keyFields: ["part_id", "part_revision_id", "made_for", "built", "site_now", "position_now", "live_ems", "lot_id"],
  hiddenFields: ["labor", "classification", "simulated", "scenario"],
};
