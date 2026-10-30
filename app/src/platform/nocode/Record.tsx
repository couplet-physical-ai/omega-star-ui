// os.record: one config-collection record as a definition list (CONTRACT §6.4), and the RecordView
// os.table's drawer shows. Values read through the field schema (dates, enums, refs' expanded titles).
import { useRecord } from "@exowatt/omegastar-sdk";
import { ErrorLine } from "../../ui/flow";
import type { FieldSchema } from "../types";
import { fieldTitle, formatValue } from "./fields";
import { pickFields, type Row } from "./RecordForm";
import { collectionOf, useApiSpec } from "./spec";
import { useNodeProps, type SectionProps } from "./types";

const expanded = (row: Row, name: string): string | undefined => {
  const ex = (row._expand as Record<string, { title?: string; code?: string }> | undefined)?.[name];
  return ex?.title || ex?.code || undefined;
};

export function RecordView({ row, fields }: { row: Row; fields: Record<string, FieldSchema> }) {
  return (
    <dl className="nc-record">
      {Object.entries(fields).map(([name, f]) => (
        <div key={name} className="nc-record-row">
          <dt>{fieldTitle(name, f)}</dt>
          <dd className={f.type === "json" || f.type === "object" || f.type === "array" ? "mono" : undefined}>{expanded(row, name) ?? formatValue(row[name], f)}</dd>
        </div>
      ))}
    </dl>
  );
}

interface RecordProps {
  api: string;
  collection: string;
  id: string;
  fields?: string[];
}

export function OsRecord(props: SectionProps) {
  const p = useNodeProps<RecordProps>(props);
  const { spec, error: specError, retry } = useApiSpec(p.api);
  const r = useRecord<Row>(p.api, p.collection, p.id || null);
  const c = collectionOf(spec, p.collection);
  if (specError || r.error) return <ErrorLine error={specError ?? r.error} what="this record" onRetry={specError ? retry : r.refresh} />;
  if (!p.id) return <p className="muted">No record chosen.</p>;
  if (spec && !c) return <ErrorLine>{`No collection “${p.collection}” in ${p.api}`}</ErrorLine>;
  if (!c || !r.record) return <p className="muted" role="status">Loading…</p>;
  return <RecordView row={r.record} fields={pickFields(c, p.fields)} />;
}
