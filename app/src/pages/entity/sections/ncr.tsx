// The quality report (NCR) page: who raised it and what was decided, in one sentence; what happened; the
// decision and what to do as two separate things; the unit it's about and what it's built into; other units
// from the same lot (they may share the problem); and its evidence files. Decisions are recorded on the
// O&M board, so the next step opens the decision dialog there.

import type { Ncr } from "../../../omega/data";
import { Status, statusWord, Who, type Fact } from "../../../ui/human";
import { actorOf } from "../Activity";
import { toneOf } from "../../../ui/flow";
import { EntityChip, Section } from "../parts";
import { BlobFile } from "../records/File";
import { ncrLife } from "../records/life";
import { inChangeWatch, onBoard } from "../records/links";
import { noSimTail, shortDay, splitDescription } from "../records/text";
import { BuiltInto, LotSiblings, ThisUnit } from "../records/units";
import { madeBy } from "../records/who";
import type { TypeModule } from "./types";

/** "Raised by Felipe Arce on Oct 14. Decision: rework." / "… Waiting for a decision." */
export function ncrLede(n: Pick<Ncr, "created_at" | "disposition" | "status" | "closed_at">, by: string): string {
  const raised = `Raised${by ? ` by ${by}` : ""} on ${shortDay(n.created_at)}.`;
  const decided = n.disposition ? ` Decision: ${statusWord("ncr", n.disposition, "disposition").label.toLowerCase()}.` : n.status === "closed" ? "" : " Waiting for a decision.";
  const closed = n.status === "closed" ? ` Closed${n.closed_at ? ` ${shortDay(n.closed_at)}` : ""}.` : "";
  return raised + decided + closed;
}

function NcrText({ row }: { row: Ncr }) {
  const t = splitDescription(row.description);
  if (!t.body) return null;
  return (
    <Section title="What happened" id="what" defaultOpen={row.status !== "closed"}>
      <p className="rec-text">{t.body}</p>
      {t.caveat && <p className="rec-caveat">{t.caveat}</p>}
    </Section>
  );
}

function Decision({ row }: { row: Ncr }) {
  if (!row.disposition) return null;
  return (
    <Section title="Decision" id="decision" badges={<Status entity="ncr" field="disposition" value={row.disposition} />}>
      <p className="rec-text">{row.disposition_note || statusWord("ncr", row.disposition, "disposition").meaning}</p>
    </Section>
  );
}

function Evidence({ ids }: { ids: readonly string[] }) {
  if (!ids.length) return null;
  return (
    <Section title="Evidence" id="evidence" count={ids.length}>
      {ids.map((id) => <div key={id} className="rec-gap"><BlobFile blobId={id} preview /></div>)}
    </Section>
  );
}

function NcrSections({ row }: { row: Ncr }) {
  return (
    <>
      <NcrText row={row} />
      <Decision row={row} />
      {row.serial_id && <ThisUnit serialId={row.serial_id} siteId={row.site_id} title="Affected unit" />}
      {row.serial_id && <BuiltInto serialId={row.serial_id} />}
      {row.lot_id && <LotSiblings lotId={row.lot_id} except={row.serial_id} />}
      <Evidence ids={row.record_blob_ids ?? []} />
    </>
  );
}

function ncrFacts(n: Ncr): Fact[] {
  return [
    { key: "disposition", label: "Decision", value: n.disposition ? <Status entity="ncr" field="disposition" value={n.disposition} /> : null },
    { key: "person_id", label: "Raised by", value: n.person_id || n.agent_id ? <Who actor={actorOf(n.person_id, n.agent_id)} /> : null },
    { key: "created_at", label: "Raised", value: n.created_at },
    { key: "closed_at", label: "Closed", value: n.closed_at },
    { key: "fault_id", label: "From fault", value: n.fault_id ? <EntityChip type="fault" id={n.fault_id} /> : null },
  ];
}

function ncrStep(n: Ncr) {
  const ref = { id: n.id, site_id: n.site_id, ref: n.ncr_number };
  const more = [{ label: "Open in Activity", page: inChangeWatch("ncr", n.id) }];
  if (n.status === "open" || n.status === "review") {
    return { label: "Needs a decision.", detail: "Use as is, rework, repair, scrap or return to the supplier.", page: onBoard("ncr", ref, { dispose: true }), action: "Decide", more };
  }
  if (n.status === "dispositioned") return { label: "Decision made, not closed yet.", detail: "Close it on the O&M board once the fix is done.", page: onBoard("ncr", ref), action: "Open on board", more };
  return { label: "", more };
}

/** Severity badge · the decision, or that one is still owed. */
export function ncrNow(n: Pick<Ncr, "severity" | "disposition" | "status" | "created_at" | "closed_at">) {
  const sev = statusWord("ncr", n.severity, "severity");
  const text = n.disposition ? `Decision: ${statusWord("ncr", n.disposition, "disposition").label.toLowerCase()}` : n.status === "closed" ? "Closed without a decision" : "Waiting for a decision";
  return { text, at: n.closed_at ?? n.created_at, badge: { label: sev.label, tone: toneOf(sev.tone), tip: sev.meaning || undefined } };
}

export const module: TypeModule<Ncr> = {
  Sections: NcrSections,
  life: ncrLife,
  now: ncrNow,
  tip: "A quality report (NCR) records something that came out wrong and what was decided about it.",
  title: (n) => noSimTail(n.title) || n.ncr_number || null,
  lede: (n) => ncrLede(n, madeBy(n)),
  keyFields: ["severity", "disposition", "serial_id", "lot_id", "part_revision_id", "fault_id", "site_id", "person_id", "created_at"],
  hiddenFields: ["description", "title", "ncr_number", "disposition_note", "record_blob_ids", "agent_id"],
  facts: ncrFacts,
  nextStep: ncrStep,
};
