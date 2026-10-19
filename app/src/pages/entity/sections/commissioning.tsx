// A commissioning: one run of the on-site checks for a unit (QR scan, position, EMS enrolment,
// online). Its checks read one line each (who did them in the hover); a unit commissioned many times (a soak test)
// shows which run this is and folds the others.

import type { Commissioning } from "../../../omega/data";
import { Badge } from "../../../ui/flow";
import { checkName } from "../../../ui/human";
import { EntityChip, Section } from "../parts";
import { checksWords, commissioningLife } from "../records/life";
import { siteTitle } from "../records/text";
import { Checklist, EarlierRuns, runsOf } from "../serial/Runs";
import { commissioningsOf, placeWords } from "../serial/state";
import { between, moment, slotName as slotWords } from "../serial/words";
import { by, useRelated } from "./common";
import { SerialChip } from "../serial/SerialChip";
import { relabel } from "../serial/state";
import type { TypeModule } from "./types";
import { mirror, type FunctionalLocation, type Site } from "../../../omega/data";

/** The slot in words ("Slot 1"), its code on hover. */
function slotName(id: string | null) {
  const fl = mirror.row("functional_locations", id) as FunctionalLocation | null;
  return fl ? <span title={fl.code}>{slotWords(fl)}</span> : null;
}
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
  const failed = row.checklist.filter((c) => c.status === "fail").length;
  const allPassed = row.checklist.length > 0 && passed(row) === row.checklist.length;
  return (
    <>
      <Section
        title="Checks" id="checks" className="es-sec" defaultOpen={row.status === "open" || failed > 0}
        badges={failed ? <Badge plain tone="bad" count={failed}>failed</Badge> : <Badge plain tone={allPassed ? "good" : "neutral"}>{checksWords(row)}</Badge>}
      >
        <Checklist items={row.checklist} />
      </Section>
      {others.length > 0 && (
        <Section title="Other runs on this unit" id="runs" count={others.length} className="es-sec">
          <EarlierRuns runs={others} label={`Show the ${others.length} other ${soak ? "soak-test " : ""}run${others.length === 1 ? "" : "s"}`} />
        </Section>
      )}
    </>
  );
}

const siteName = (id: string | null) => siteTitle((mirror.row("sites", id) as Site | null)?.name);

export const module: TypeModule<Commissioning> = {
  Sections,
  life: commissioningLife,
  now: (r) => {
    const run = runOf(r);
    const site = r.site_id ? <> at <EntityChip type="site" id={r.site_id} label={siteName(r.site_id) || undefined} /></> : null;
    return { text: <>{checksWords(r)}{site}{run ? ` · ${run}` : ""}</>, at: r.status === "open" ? r.created_at : r.completed_at };
  },
  tip: "A commissioning is one run of a unit's on-site checks: QR scan, position, EMS link and online.",
  lede: commissioningLede,
  nextStep: (r) => {
    if (r.status !== "open") return null;
    const next = r.checklist.find((c) => c.status !== "pass" && c.status !== "na");
    return next ? { label: `Next check: ${next.title || checkName(next.code)}`, detail: "Done on site, from the commissioning app." } : null;
  },
  // The checks' result is the Now line and the Checks badge; Details doesn't say it a third time.
  keyFields: ["serial_id", "site_id", "functional_location_id", "created_at", "completed_at"],
  hiddenFields: ["classification", "simulated", "scenario", "checklist"],
  facts: (r) => [
    { key: "serial_id", label: "Unit", value: <SerialChip id={r.serial_id} /> },
    { key: "functional_location_id", label: "Position", value: slotName(r.functional_location_id), tier: "core" },
    { key: "created_at", label: "Opened", value: r.created_at },
    relabel("completed_at", "Finished"),
    { key: "took", label: "Took", value: between(r.created_at, r.completed_at) || null, tier: "secondary" },
  ],
};
