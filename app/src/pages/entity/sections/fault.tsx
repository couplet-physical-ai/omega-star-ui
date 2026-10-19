// The fault page: what was found, by whom, where and when, in one sentence; what was found in the
// producer's words without its scenario tag (the Simulated badge says it) and with its caveat set apart;
// photos; quality reports raised from it; and the unit it's about. Acknowledge and close live on the
// O&M board, so the next step opens it there.

import type { Fault, FunctionalLocation, Site } from "../../../omega/data";
import { mirror } from "../../../omega/data";
import { statusWord, Who, type Fact } from "../../../ui/human";
import { actorOf } from "../Activity";
import { ncrCols } from "../cols";
import { toneOf } from "../../../ui/flow";
import { EntityChip, RefTable, Section } from "../parts";
import { faultLife } from "../records/life";
import { inChangeWatch, onBoard } from "../records/links";
import { Photos } from "../records/Photos";
import { nbspPosition, noSimTail, positionWords, shortDay, siteTitle, splitDescription } from "../records/text";
import { BuiltInto, ThisUnit } from "../records/units";
import { madeBy } from "../records/who";
import { NowLine } from "../frame/Now";
import { by, useRelated } from "./common";
import type { TypeModule } from "./types";

const siteName = (id: string | null) => siteTitle((mirror.row("sites", id) as Site | null)?.name) || "";
const flOf = (id: string | null) => mirror.row("functional_locations", id) as FunctionalLocation | null;

const STATE: Record<string, (f: Fault) => string> = {
  open: () => "not acknowledged yet",
  acknowledged: (f) => (f.acknowledged_at ? `acknowledged ${shortDay(f.acknowledged_at)}, not closed yet` : "acknowledged, not closed yet"),
  closed: (f) => (f.closed_at ? `closed ${shortDay(f.closed_at)}` : "closed"),
};

/** "Found by the site prep simulation at Marfa West candidate parcel on Oct 15; not acknowledged yet." */
export function faultLede(f: Fault, names: { by: string; site: string }): string {
  const who = names.by ? ` by ${names.by}` : "";
  const where = names.site ? ` at ${names.site}` : "";
  const state = STATE[f.status]?.(f);
  return `Found${who}${where} on ${shortDay(f.occurred_at)}${state ? `; ${state}` : ""}.`;
}

function FaultText({ row }: { row: Fault }) {
  const t = splitDescription(row.description);
  if (!t.body && !t.caveat) return null;
  return (
    <Section title="What was found" id="found" defaultOpen={row.status !== "closed"}>
      {t.body && <p className="rec-text">{t.body}</p>}
      {t.caveat && <p className="rec-caveat">{t.caveat}</p>}
    </Section>
  );
}

function FaultSections({ row }: { row: Fault }) {
  const ncrs = useRelated("ncrs", by.fault, row.id);
  const photos = row.photo_blob_ids ?? [];
  return (
    <>
      <FaultText row={row} />
      {photos.length > 0 && (
        <Section title="Photos" id="photos" count={photos.length}>
          <Photos ids={photos} />
        </Section>
      )}
      {ncrs.length > 0 && (
        <Section title="Quality reports" id="ncrs" count={ncrs.length}>
          <RefTable rows={ncrs} cols={ncrCols} empty="" caption="Quality reports raised from this fault" />
        </Section>
      )}
      {row.serial_id && <ThisUnit serialId={row.serial_id} siteId={row.site_id} title="The unit" />}
      {row.serial_id && <BuiltInto serialId={row.serial_id} />}
    </>
  );
}

function faultFacts(f: Fault): Fact[] {
  const fl = flOf(f.functional_location_id);
  const site = siteName(f.site_id);
  return [
    { key: "source", label: "Found by", value: <Who actor={actorOf(f.person_id, f.agent_id)} />, tier: "details" },
    { key: "site_id", label: "Where", value: f.site_id ? <EntityChip type="site" id={f.site_id} label={site || undefined} /> : null },
    { key: "functional_location_id", label: "Position", value: fl ? <span title={fl.code}>{nbspPosition(positionWords(fl.code))}</span> : null },
    { key: "occurred_at", label: "Found", value: f.occurred_at },
    { key: "ems_event_ref", label: "EMS event", value: f.ems_event_ref, tier: "details" },
    { key: "fault_source", label: "Source", value: f.source, tier: "details" },
  ];
}

function faultStep(f: Fault) {
  const board = onBoard("fault", { id: f.id, site_id: f.site_id, ref: f.code });
  const more = [{ label: "Open in Activity", page: inChangeWatch("fault", f.id) }];
  if (f.status === "open") return { label: "Not acknowledged yet.", detail: "Acknowledge it, close it or raise a quality report on the O&M board.", page: board, action: "Acknowledge…", more };
  if (f.status === "acknowledged") return { label: "Acknowledged, not closed yet.", detail: "Close it on the O&M board once it's fixed.", page: board, action: "Close…", more };
  return { label: "", more };
}

function FaultNow({ row }: { row: Fault }) {
  const sev = statusWord("fault", row.severity, "severity");
  const site = siteName(row.site_id);
  const fl = flOf(row.functional_location_id);
  const where = row.site_id ? <>At <EntityChip type="site" id={row.site_id} label={site || undefined} />{fl ? ` · ${positionWords(fl.code)}` : ""}</> : "Not tied to a site";
  return <NowLine text={where} at={row.occurred_at} badge={{ label: sev.label, tone: toneOf(sev.tone), tip: sev.meaning || undefined }} tip={faultLede(row, { by: madeBy(row), site })} />;
}

export const module: TypeModule<Fault> = {
  Sections: FaultSections,
  life: faultLife,
  Now: FaultNow,
  tip: "A fault is something found broken or wrong at a site; it's acknowledged, fixed and closed on the O&M board.",
  title: (f) => noSimTail(f.title) || f.code || null,
  lede: (f) => faultLede(f, { by: madeBy(f), site: siteName(f.site_id) }),
  keyFields: ["severity", "site_id", "functional_location_id", "serial_id", "occurred_at"],
  hiddenFields: ["description", "title", "code", "photo_blob_ids", "recorded_at"],
  facts: faultFacts,
  nextStep: faultStep,
};
