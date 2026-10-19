// A part revision: "{part name} rev {rev}", whether it's real or illustrative, its bill of materials,
// the work orders built to it (sorted, with a status summary) and the lots received against it.

import { useMemo } from "react";
import { mirror, type PartRevision } from "../../../omega/data";
import { day, statusWord } from "../../../ui/human";
import { bomRows, byCode, lotCols, newest, without, workOrderCols } from "../cols";
import { EntityChip, RecordRows, Section } from "../parts";
import { Badge } from "../../../ui/flow";
import { revisionLife } from "../records/life";
import { by, Rel, sortedBom, statusBadges, useRelated } from "./common";
import type { TypeModule } from "./types";

const partName = (id: string | null) => (mirror.row("parts", id) as { name?: string } | null)?.name ?? "";

/** Hash-named revs keep their head and tail: "SIM-BOS-368aa53…0d8-0". */
export const shortRev = (rev: string) => (rev.length > 18 ? `${rev.slice(0, 14)}…${rev.slice(-5)}` : rev);

/** Notes that describe a model, not an engineering BOM (sims write "MODELED illustrative; …; not an engineering BOM"). */
export const isIllustrative = (r: Pick<PartRevision, "rev" | "notes">) => /\billustrative\b|not an engineering bom|\bmodeled\b/i.test(r.notes ?? "");

/** The notes a person reads: hashes, nonces and epoch bookkeeping dropped. */
export function humanNotes(notes: string | null | undefined): string {
  if (!notes) return "";
  return notes
    .split(/;\s*/)
    .map((p) => p.trim())
    .filter((p) => p && !/^(sha256|source|basis|nonce|uuid epoch)\b/i.test(p) && !/\b[0-9a-f]{32,}\b/i.test(p) && !/^modeled illustrative$/i.test(p) && !/^not an engineering bom$/i.test(p))
    .join("; ");
}

/** Work orders whose number already names the unit ("WO-X04R1-P3-SIM-0094") don't need a Unit column. */
const namesUnit = (wo: string) => /^WO-.+-\d{3,}$/i.test(wo);

function RevisionSections({ row }: { row: PartRevision }) {
  const bom = sortedBom(useRelated("bom_lines", by.parentRev, row.id));
  const wosRaw = useRelated("work_orders", by.partRev, row.id);
  const wos = useMemo(() => [...wosRaw].sort(byCode((w) => w.wo_number)), [wosRaw]);
  const woCols = useMemo(() => (wos.every((w) => namesUnit(w.wo_number)) ? without(workOrderCols, "Unit") : workOrderCols), [wos]);
  const lotsRaw = useRelated("lots", by.partRev, row.id);
  const lots = useMemo(() => [...lotsRaw].sort(newest((l) => l.received_at ?? l.created_at)), [lotsRaw]);
  return (
    <>
      {bom.length > 0 && (
        <Section title="Bill of materials" count={bom.length} id="bom" badges={isIllustrative(row) ? <Badge plain tip="Modelled for a simulation, not an engineering bill of materials">Illustrative</Badge> : undefined}>
          <RecordRows rows={bomRows(bom)} label="Bill of materials" />
        </Section>
      )}
      {wos.length > 0 && <Rel title="Units built from it" id="work-orders" rows={wos} cols={woCols} empty="" badges={statusBadges("work_order", wos.map((w) => w.status))} />}
      {lots.length > 0 && <Rel title="Lots" rows={lots} cols={lotCols} empty="" badges={statusBadges("lot", lots.map((l) => l.status))} />}
    </>
  );
}

export const module: TypeModule<PartRevision> = {
  Sections: RevisionSections,
  life: revisionLife,
  now: (r) => ({
    text: r.status === "draft" ? "Not released yet" : r.status === "obsolete" ? "Replaced; don't build to it" : "Build to this version",
    at: r.status === "draft" ? null : r.released_at,
    badge: isIllustrative(r) ? { label: "Illustrative", tip: "Modelled for a simulation, not an engineering bill of materials" } : null,
  }),
  tip: "A revision is one version of a part's design and bill of materials; units are built to a released one.",
  title: (r) => `${partName(r.part_id) || "Part"} rev ${shortRev(r.rev)}`,
  lede: (r) => {
    const st = statusWord("part_revision", r.status).label;
    const when = r.released_at && r.status !== "draft" ? ` ${day(r.released_at)}` : "";
    const ill = isIllustrative(r) ? " Illustrative: modelled for a simulation, not an engineering bill of materials." : "";
    return `${st}${when}.${ill}`;
  },
  keyFields: ["part_id", "notes", "released_at"],
  hiddenFields: ["rev"],
  facts: (r) => {
    const human = humanNotes(r.notes);
    return [
      { key: "part_id", value: <EntityChip type="part" id={r.part_id} /> },
      { key: "notes", label: "What changed", value: human || null, wide: true },
      { key: "raw_notes", label: "Notes as recorded", value: r.notes && r.notes !== human ? r.notes : null, tier: "details", wide: true },
      { key: "full_rev", label: "Full revision name", value: r.rev.length > 18 ? r.rev : null, tier: "details" },
    ];
  },
};
