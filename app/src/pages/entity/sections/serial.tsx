// A serial's Record page (DESIGN §5 serial). A top-level unit: History (the timeline), Inside (its build tree),
// Checks (commissioning), faults / quality reports, installs, work orders, people & time. A component (black box,
// lens panel): History, Inside, quality, people; its rail tells "built → fitted into P3 #0088" and its unit
// carries the rest. The stepper is the frame's LifecycleRail; the history's stage filter is `?phase=`.

import { useEffect, useMemo, useRef } from "react";
import { useTypeVersion, type Serial } from "../../../omega/data";
import { useAsOf, useCommissioningsAt, useInstallsAt } from "../../../omega/replay/context";
import { Badge } from "../../../ui/flow";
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
import { componentNow, madeFor, serialFactValues, serialLede, serialNext, serialNow } from "../serial/state";
import { useEntity } from "../useEntity";
import { NowLine } from "../frame/Now";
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

/** Faults and quality reports, each its own section when there are any; open while one is still open. Not in replay. */
function Quality({ serialId, asOf }: { serialId: string; asOf: boolean }) {
  const faults = useRelated("faults", by.serial, serialId);
  const ncrs = useRelated("ncrs", by.serial, serialId);
  if (asOf) return null;
  const openFaults = faults.filter((f) => f.status !== "closed").length;
  const openNcrs = ncrs.filter((n) => n.status !== "closed").length;
  return (
    <>
      {faults.length > 0 && (
        <Rel
          title="Faults" id="faults" rows={faults} cols={faultCols} empty="" defaultOpen={openFaults > 0}
          badges={openFaults ? <Badge tone="warn" plain count={openFaults}>open</Badge> : undefined}
        />
      )}
      {ncrs.length > 0 && (
        <Rel
          title="Quality reports" id="ncrs" rows={ncrs} cols={ncrCols} empty="" defaultOpen={openNcrs > 0}
          badges={openNcrs ? <Badge tone="warn" plain count={openNcrs}>open</Badge> : undefined}
        />
      )}
    </>
  );
}

/** A unit (DESIGN §5 serial): History, Inside (its build tree), Checks, faults, installs, work orders, people. */
function UnitSections({ row, asOf, params }: { row: Serial; asOf: boolean; params?: SectionView["params"] }) {
  const installs = useInstallsAt(useRelated("installed_assets", by.serial, row.id), row.id);
  const cxs = useCommissioningsAt(useRelated("commissionings", by.serial, row.id), row.id);
  const wos = useRelated("work_orders", by.serial, row.id);
  // One install still in place is in Details and the Now line; a history of moves gets its table.
  // Replay hides Details, so there the install (as it stood) is its own card.
  const moved = installs.length > 1 || installs.some((i) => i.valid_to);
  return (
    <>
      <SerialTimeline serialId={row.id} params={params} />
      <PresentCard name="builtfrom"><BuildTree serialId={row.id} /></PresentCard>
      <PresentCard name="commissioning"><CommissioningRuns cxs={cxs} /></PresentCard>
      <PresentCard name="quality"><Quality serialId={row.id} asOf={asOf} /></PresentCard>
      <PresentCard name="installed">
        {(moved || (asOf && installs.length > 0)) && <Rel title={asOf ? "Installed" : "Installs"} id="installs" rows={installs} cols={installedOfSerial as Col<never>[]} empty="" />}
      </PresentCard>
      {!asOf && wos.length > 1 && <PresentCard name="workorders"><Rel title="Work orders" rows={wos} cols={workOrdersOfSerial as Col<never>[]} empty="" /></PresentCard>}
      {!asOf && <PresentCard name="people"><PeopleAndTime serialId={row.id} labor={row.attrs?.labor} /></PresentCard>}
    </>
  );
}

/** A component (black box, lens panel): History, what went into it, quality, people; its unit carries the rest. */
function ComponentSections({ row, asOf, params }: { row: Serial; asOf: boolean; params?: SectionView["params"] }) {
  return (
    <>
      <SerialTimeline serialId={row.id} params={params} />
      <PresentCard name="builtfrom"><BuildTree serialId={row.id} /></PresentCard>
      <PresentCard name="quality"><Quality serialId={row.id} asOf={asOf} /></PresentCard>
      {!asOf && <PresentCard name="people"><PeopleAndTime serialId={row.id} labor={row.attrs?.labor} /></PresentCard>}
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
    <Callout title={`Still marked ${row.status === "planned" ? "Planned" : "Being built"}`} compact>
      Fitted into <EntityChip type="serial" id={role.parent.serial_id} label={unitWords(role.parent.serial_no)} />{fitted ? ` ${moment(fitted)}` : ""}; its own record wasn't updated.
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

/** The Now line: follows the mirror (installs, checks, faults, EMS links) and the unit's milestones. */
function SerialNow({ row }: { row: Serial }) {
  const milestones = useMilestones(row.id);
  const role = useRole(row.id, row.serial_no);
  const parent = role.kind === "component" ? role.parent : null;
  const unit = useEntity<Serial>("serial", parent?.serial_id ?? null).row;
  const v = useTypeVersion("installed_assets") + useTypeVersion("commissionings") + useTypeVersion("faults") + useTypeVersion("ems_links") + useTypeVersion("work_orders");
  const spec = useMemo(() => {
    if (!parent) return serialNow(row, milestones);
    const fitted = milestones?.find((h) => h.kind === "installed_in")?.at ?? null;
    return componentNow(parent.serial_no, parent.site?.site_id ?? null, unit?.status ?? null, fitted);
  }, [row, milestones, parent, unit?.status, v]); // eslint-disable-line react-hooks/exhaustive-deps
  if (role.loading && componentWords(row.serial_no)) return null;
  return spec ? <NowLine {...spec} /> : null;
}

export const module: TypeModule<Serial> = {
  Sections: SerialSections,
  Now: SerialNow,
  tip: "One built thing with a serial number: a P3 unit, or a part of one (a black box, a lens panel). Its life runs from parts to running on site.",
  Callouts: SerialCallouts,
  // The timeline is the serial's history; the generic activity card only repeated it.
  activity: false,
  lede: serialLede,
  nextStep: serialNext,
  facts: valueFacts,
  keyFields: ["part_id", "part_revision_id", "made_for", "built", "site_now", "position_now", "live_ems", "lot_id"],
  hiddenFields: ["labor", "classification", "simulated", "scenario"],
};
