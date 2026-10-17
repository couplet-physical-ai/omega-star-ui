// A commissioning: one run of the on-site checks for a unit (QR scan, position, EMS enrolment,
// online). Its checks read as words with who did them; a unit commissioned many times (a soak test)
// shows which run this is and folds the others.

import type { Commissioning } from "../../../omega/data";
import { checkName, Section } from "../../../ui/human";
import { Checklist, EarlierRuns, runOutcome, runsOf } from "../serial/Runs";
import { commissioningsOf, placeWords } from "../serial/state";
import { between, moment } from "../serial/words";
import { by, useRelated } from "./common";
import { SerialChip } from "../serial/SerialChip";
import { relabel } from "../serial/state";
import type { TypeModule } from "./types";
import { mirror, type FunctionalLocation, type Site } from "../../../omega/data";

const slotName = (id: string | null) => ((mirror.row("functional_locations", id) as FunctionalLocation | null)?.name ?? null);
const passed = (r: Commissioning) => r.checklist.filter((c) => c.status === "pass").length;

/** "Run 35 of 35" when the unit has been commissioned more than once. */
function runOf(r: Commissioning): string | null {
  const runs = runsOf(commissioningsOf(r.serial_id));
  const me = runs.find((x) => x.c.id === r.id);
  return me && me.of > 1 ? `Run ${me.n} of ${me.of}` : null;
}

export function commissioningLede(r: Commissioning): string {
  const where = placeWords({
    install: null,
    site: mirror.row("sites", r.site_id) as Site | null,
    slot: mirror.row("functional_locations", r.functional_location_id) as FunctionalLocation | null,
  });
  const at = where ? ` at ${where}` : "";
  const run = runOf(r);
  const tail = run ? ` ${run}.` : "";
  if (r.status === "open") {
    const next = r.checklist.find((c) => c.status !== "pass" && c.status !== "na");
    return `In progress${at}: ${passed(r)} of ${r.checklist.length} checks done${next ? `, next “${next.title || checkName(next.code)}”` : ""}.${tail}`;
  }
  if (r.status === "failed") {
    const f = r.checklist.find((c) => c.status === "fail");
    return `Failed${at}${f ? ` at “${f.title || checkName(f.code)}”` : ""}.${tail}`;
  }
  const took = between(r.created_at, r.completed_at);
  return `Passed all ${r.checklist.length} checks on ${moment(r.completed_at)}${took ? ` (took ${took})` : ""}${at}.${tail}`;
}

function Sections({ row }: { row: Commissioning }) {
  const all = useRelated("commissionings", by.serial, row.serial_id);
  const others = runsOf(all).filter((r) => r.c.id !== row.id);
  const soak = others.length >= 3;
  return (
    <>
      <Section title="Checks" count={row.checklist.length} className="ent-section es-sec" action={<span className="es-muted es-num">{runOutcome(row)}</span>}>
        <Checklist items={row.checklist} />
      </Section>
      {others.length > 0 && (
        <Section title="Other runs on this unit" count={others.length} className="ent-section es-sec">
          <EarlierRuns runs={others} label={`Show the ${others.length} other ${soak ? "soak-test " : ""}run${others.length === 1 ? "" : "s"}`} />
        </Section>
      )}
    </>
  );
}

export const module: TypeModule<Commissioning> = {
  Sections,
  lede: commissioningLede,
  nextStep: (r) => {
    if (r.status !== "open") return null;
    const next = r.checklist.find((c) => c.status !== "pass" && c.status !== "na");
    return next ? { label: `Next check: ${next.title || checkName(next.code)}`, detail: "Done on site, from the commissioning app." } : null;
  },
  keyFields: ["serial_id", "site_id", "functional_location_id", "checklist", "created_at", "completed_at"],
  hiddenFields: ["classification", "simulated", "scenario"],
  facts: (r) => [
    { key: "serial_id", label: "Unit", value: <SerialChip id={r.serial_id} /> },
    { key: "functional_location_id", label: "Position", value: slotName(r.functional_location_id), tier: "core" },
    { key: "created_at", label: "Opened", value: r.created_at },
    relabel("completed_at", "Finished"),
    { key: "took", label: "Took", value: between(r.created_at, r.completed_at) || null, tier: "secondary" },
  ],
};
