// A create / edit form for one config-collection record, built from the API's field schema: checks what was
// typed before sending, puts server `invalid_input` hints on their field, and reports what it saved.
import { useActor, useApi, useMutation, useRecord, type OmegastarError } from "@exowatt/omegastar-sdk";
import { Form } from "@exowatt/omegastar-ui";
import { useMemo, useState } from "react";
import { ErrorLine } from "../../ui/flow";
import type { ApiCollection, FieldSchema } from "../types";
import { FieldInput } from "./FieldInput";
import { buildBody, hintError, initialRaw, toRaw, type FieldErrors, type RawValues } from "./fields";
import { collectionOf, useApiSpec } from "./spec";

export type Row = Record<string, unknown> & { id: string };

export interface RecordFormProps {
  api: string;
  collection: string;
  mode: "create" | "edit";
  /** The record to edit (edit mode), fetched when `record` isn't given. */
  id?: string;
  record?: Row | null;
  fields?: string[];
  submitLabel?: string;
  onSaved?(row: Row): void;
  onCancel?(): void;
  /** create: start over after saving (os.form `then: "reset"`). */
  resetOnSave?: boolean;
}

export function pickFields(c: ApiCollection, only?: string[]): Record<string, FieldSchema> {
  if (!only?.length) return c.fields;
  return Object.fromEntries(only.filter((n) => c.fields[n]).map((n) => [n, c.fields[n]]));
}

function startValues(fields: Record<string, FieldSchema>, record: Row | null, actorId: string | null): RawValues {
  const out: RawValues = {};
  for (const [n, f] of Object.entries(fields)) out[n] = record ? toRaw(f, record[n]) : initialRaw(f, actorId);
  return out;
}

const expandLabel = (record: Row | null, name: string): string | undefined => {
  const ex = (record?._expand as Record<string, { title?: string; code?: string }> | undefined)?.[name];
  return ex?.title || ex?.code || undefined;
};

/** Field errors and a form-level message from a failed save. */
function serverErrors(e: OmegastarError, fields: Record<string, FieldSchema>): { errors: FieldErrors; form: string | null } {
  const hit = e.code === "invalid_input" ? hintError(e.hint, fields) : null;
  if (hit) return { errors: { [hit.field]: hit.message }, form: null };
  return { errors: {}, form: e.hint ? `${e.message} (${e.hint})` : e.message };
}

function Inner(p: Omit<RecordFormProps, "fields"> & { schema: Record<string, FieldSchema>; record: Row | null }) {
  const actor = useActor();
  const client = useApi(p.api);
  const before = useMemo(() => startValues(p.schema, p.record, actor?.personId ?? null), [p.schema, p.record, actor?.personId]);
  const [raw, setRaw] = useState<RawValues>(before);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const save = useMutation((body: Record<string, unknown>) =>
    p.mode === "create" ? client.create(p.collection, body) : client.update(p.collection, p.record!.id, body),
  );
  const submit = async () => {
    const { body, errors: found } = buildBody(p.schema, raw, p.mode, before);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length) return false;
    try {
      const row = (await save.run(body)) as Row;
      if (p.resetOnSave) setRaw(startValues(p.schema, null, actor?.personId ?? null));
      p.onSaved?.(row);
    } catch (e) {
      const s = serverErrors(e as OmegastarError, p.schema);
      setErrors(s.errors);
      setFormError(s.form);
      return false;
    }
  };
  const set = (name: string) => (v: RawValues[string]) => {
    setRaw((r) => ({ ...r, [name]: v }));
    if (errors[name]) setErrors(({ [name]: _gone, ...rest }) => rest);
  };
  return (
    <Form onSubmit={submit} submitLabel={p.submitLabel ?? (p.mode === "create" ? "Create" : "Save")} pending={save.pending} onCancel={p.onCancel} error={formError}>
      {Object.entries(p.schema).map(([name, f]) => (
        <FieldInput key={name} name={name} schema={f} api={p.api} value={raw[name] ?? null} onChange={set(name)} error={errors[name]} valueLabel={expandLabel(p.record, name)} />
      ))}
    </Form>
  );
}

function EditLoader(p: Omit<RecordFormProps, "fields"> & { schema: Record<string, FieldSchema> }) {
  const r = useRecord<Row>(p.api, p.collection, p.id ?? null);
  if (r.error) return <ErrorLine error={r.error} what="this record" onRetry={r.refresh} />;
  if (!r.record) return <p className="muted" role="status">Loading…</p>;
  return <Inner {...p} record={r.record} />;
}

export function RecordForm(p: RecordFormProps) {
  const { spec, error, retry } = useApiSpec(p.api);
  const c = collectionOf(spec, p.collection);
  if (error) return <ErrorLine error={error} what={`the ${p.api} API`} onRetry={retry} />;
  if (!spec) return <p className="muted" role="status">Loading…</p>;
  if (!c) return <ErrorLine>{`No collection “${p.collection}” in ${p.api}`}</ErrorLine>;
  const schema = pickFields(c, p.fields);
  if (p.mode === "edit" && !p.record) return <EditLoader {...p} schema={schema} />;
  return <Inner {...p} schema={schema} record={p.mode === "edit" ? (p.record ?? null) : null} />;
}
