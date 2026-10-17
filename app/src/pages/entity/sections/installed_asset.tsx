// An installation: one unit in one position on a site, from when it went in to when it came out.
// Below it: its commissioning runs at that site (current run first, earlier ones folded) and the
// faults at the position.

import { mirror, type FunctionalLocation, type InstalledAsset, type Site } from "../../../omega/data";
import { faultCols } from "../cols";
import { CommissioningRuns } from "../serial/Runs";
import { commissioningsOf, currentCommissioning, placeWords } from "../serial/state";
import { moment } from "../serial/words";
import { by, Rel, useRelated } from "./common";
import { SerialChip } from "../serial/SerialChip";
import { relabel } from "../serial/state";
import type { TypeModule } from "./types";

/** "p3_commission seed" and the like are producers' notes, not something to show a person. */
const producerNote = (n: string | null | undefined) => !n || /\bseed\b|^simulated\b/i.test(n.trim());

const whereOf = (r: InstalledAsset) => placeWords({
  install: r,
  site: mirror.row("sites", r.site_id) as Site | null,
  slot: mirror.row("functional_locations", r.functional_location_id) as FunctionalLocation | null,
});

export function installedLede(r: InstalledAsset): string {
  const where = whereOf(r);
  const at = where ? ` at ${where}` : "";
  if (r.valid_to) return `Was installed from ${moment(r.valid_from)} until ${moment(r.valid_to)}${at}.`;
  const cx = currentCommissioning(commissioningsOf(r.serial_id).filter((c) => c.site_id === r.site_id));
  const state = !cx ? "not commissioned yet" : cx.status === "complete" ? "commissioned" : cx.status === "failed" ? "commissioning failed" : "commissioning under way";
  return `Installed on ${moment(r.valid_from)}${at} · ${state}.`;
}

function Sections({ row }: { row: InstalledAsset }) {
  const cxs = useRelated("commissionings", by.serial, row.serial_id).filter((c) => c.site_id === row.site_id);
  const faults = useRelated("faults", by.fl, row.functional_location_id);
  return (
    <>
      {cxs.length > 0 && <CommissioningRuns cxs={cxs} title="Commissioning here" />}
      {faults.length > 0 && <Rel title="Faults at this position" rows={faults} cols={faultCols} empty="" />}
    </>
  );
}

export const module: TypeModule<InstalledAsset> = {
  Sections,
  lede: installedLede,
  nextStep: (r) => (!r.valid_to && !commissioningsOf(r.serial_id).some((c) => c.site_id === r.site_id) ? { label: "Commission this unit", detail: "Scan its QR label on site to start." } : null),
  keyFields: ["serial_id", "site_id", "functional_location_id", "valid_from", "valid_to"],
  hiddenFields: ["classification", "simulated", "scenario"],
  facts: (r) => [
    { key: "serial_id", label: "Unit", value: <SerialChip id={r.serial_id} /> },
    { key: "functional_location_id", label: "Position", value: (mirror.row("functional_locations", r.functional_location_id) as FunctionalLocation | null)?.name ?? null, tier: "core" },
    { key: "valid_from", label: "Installed", value: r.valid_from, tier: "core" },
    { key: "valid_to", label: "Removed", value: r.valid_to, tier: "core" },
    { key: "note", label: "Note", value: producerNote(r.note) ? null : r.note },
    relabel("recorded_at", "Recorded", "details"),
  ],
};
