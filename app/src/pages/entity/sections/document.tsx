// The document page: a cleaned title (no hashes, run ids or site codes), who added it and when, the file
// it holds as a card (kind, size, Open / Download, an inline preview for images and video), and its body
// rendered by what it is: markdown rendered, JSON summarised with the raw JSON folded away, CSV as a table.

import type { Row, Site } from "../../../omega/data";
import { mirror } from "../../../omega/data";
import { cellTime, Code, Who, type Fact } from "../../../ui/human";
import { actorOf } from "../Activity";
import { isEntityType } from "../kinds";
import { EntityChip, Section } from "../parts";
import { DocBody } from "../records/Body";
import { BlobFile } from "../records/File";
import { inChangeWatch } from "../records/links";
import { docKindWord, docTitle, siteTitle } from "../records/text";
import { madeBy } from "../records/who";
import { NowLine } from "../frame/Now";
import type { SectionView, TypeModule } from "./types";

export type DocumentRow = Row & {
  title?: string;
  body?: string;
  blob_id?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  kind?: string | null;
  schema?: string | null;
  person_id?: string | null;
  agent_id?: string | null;
  created_at?: string;
};

/** The site's name when the document is about a site, so the title doesn't repeat it. */
const aboutName = (d: DocumentRow) => (d.entity_type === "site" ? siteTitle((mirror.row("sites", d.entity_id ?? null) as Site | null)?.name) : "");

/** "Added Oct 15, 9:38 PM by Puranjay Prashanth via Manufacturing simulation." */
export function docLede(d: Pick<DocumentRow, "created_at">, by: string): string | null {
  if (!d.created_at) return null;
  return `Added ${cellTime(d.created_at)}${by ? ` by ${by}` : ""}.`;
}

function DocumentSections({ row, view }: { row: DocumentRow; view?: SectionView }) {
  const body = typeof row.body === "string" ? row.body : "";
  return (
    <>
      {row.blob_id && (
        <Section title="File" id="file" defaultOpen>
          <BlobFile blobId={row.blob_id} preview />
        </Section>
      )}
      {body.trim() && (
        <Section title="Contents" id="contents" defaultOpen={!row.blob_id}>
          <DocBody body={body} raw={view?.params.raw === "1"} onRaw={(open) => view?.setParams({ raw: open ? "1" : "" })} />
        </Section>
      )}
    </>
  );
}

function aboutFact(d: DocumentRow): Fact {
  const t = d.entity_type;
  if (!isEntityType(t) || !d.entity_id) return { key: "entity_id", value: null };
  const label = t === "site" ? aboutName(d) || undefined : undefined;
  return { key: "entity_id", label: "About", value: <EntityChip type={t} id={d.entity_id} label={label} />, tier: "core" };
}

function documentFacts(d: DocumentRow): Fact[] {
  return [
    { key: "kind", label: "Kind", value: docKindWord(d) || null },
    aboutFact(d),
    { key: "entity_type", value: null },
    { key: "created_at", label: "Added", value: d.created_at ?? null, tier: "details" },
    { key: "person_id", label: "Added by", value: d.person_id || d.agent_id ? <Who actor={actorOf(d.person_id, d.agent_id)} /> : null, tier: "details" },
    { key: "schema", label: "Format", value: d.schema ? <Code value={d.schema} /> : null, tier: "details" },
    { key: "blob_id", label: "File id", value: d.blob_id ? <Code value={d.blob_id} /> : null, tier: "details" },
  ];
}

function DocumentNow({ row }: { row: DocumentRow }) {
  const kind = docKindWord(row) || "Document";
  const t = row.entity_type;
  const about = isEntityType(t) && row.entity_id ? <> for <EntityChip type={t} id={row.entity_id} label={t === "site" ? aboutName(row) || undefined : undefined} /></> : null;
  return <NowLine text={<>{kind}{about}</>} at={row.created_at ?? null} tip={docLede(row, madeBy(row))} />;
}

export const module: TypeModule<DocumentRow> = {
  Sections: DocumentSections,
  Now: DocumentNow,
  tip: "A document is a file or report attached to a record: a survey, a plan, shipping papers, a run's results.",
  nextStep: (d) => ({ label: "", more: [{ label: "Open in Activity", page: inChangeWatch("document", d.id) }] }),
  title: (d) => docTitle(d.title, aboutName(d)) || null,
  lede: (d) => docLede(d, madeBy(d)),
  keyFields: ["kind", "entity_id"],
  hiddenFields: ["title", "body", "description", "embedded", "agent_id", "updated_at"],
  facts: documentFacts,
};
