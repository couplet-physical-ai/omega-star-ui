// One schema field as its input (CONTRACT §6.4): enum → select, date/datetime → date inputs, text → textarea,
// json → code box, boolean → checkbox, ref → record picker (collection, search or mirror), person → people picker.
import { Field, RecordPicker, type RecordSource } from "@exowatt/omegastar-ui";
import type { FieldSchema } from "../types";
import { fieldTitle, humanize, type Raw } from "./fields";

/** Kinds Omegastar's `/search` covers (src/search/text.rs KINDS). */
const SEARCH_KINDS = new Set(["part", "serial", "lot", "location", "tool", "site", "ncr", "document", "connection"]);

/** Entity kind → its mirrored table, where the plural isn't just `<kind>s`. */
const MIRROR: Record<string, string> = { person: "people", agent: "agents" };

/** Where a `ref`/`person` field's choices come from. */
export function refSource(f: FieldSchema, api: string): RecordSource {
  if (f.type === "person") return { kind: "mirror", table: "people", titleField: "name", codeField: "email" };
  const to = f.to ?? "";
  if (to.startsWith("collection:")) return { kind: "collection", api, collection: to.slice("collection:".length) };
  if (SEARCH_KINDS.has(to)) return { kind: "search", kinds: to };
  return { kind: "mirror", table: MIRROR[to] ?? `${to}s` };
}

export interface FieldInputProps {
  name: string;
  schema: FieldSchema;
  value: Raw;
  onChange(v: Raw): void;
  error?: string;
  /** The API the form belongs to (refs to `collection:<name>` search it). */
  api: string;
  /** A ref's words when the list response expanded it. */
  valueLabel?: string;
}

const TEXT_TYPE: Partial<Record<FieldSchema["type"], "number" | "date" | "datetime" | "textarea">> = {
  integer: "number",
  number: "number",
  date: "date",
  datetime: "datetime",
  text: "textarea",
  json: "textarea",
  array: "textarea",
  object: "textarea",
};

export function FieldInput({ name, schema: f, value, onChange, error, api, valueLabel }: FieldInputProps) {
  const label = fieldTitle(name, f);
  const common = { label, name, error, required: f.required, hint: f.description };
  if (f.type === "boolean") return <Field {...common} type="checkbox" value={value === true} onChange={onChange} />;
  if (f.type === "ref" || f.type === "person") {
    return <RecordPicker {...common} source={refSource(f, api)} value={typeof value === "string" ? value : null} valueLabel={valueLabel} onChange={(id) => onChange(id)} />;
  }
  const text = typeof value === "string" ? value : "";
  if (f.type === "enum") {
    const options = (f.values ?? []).map((v) => ({ value: v, label: humanize(v) }));
    return <Field {...common} type="select" options={options} value={text} onChange={onChange} />;
  }
  const type = TEXT_TYPE[f.type] ?? "text";
  const json = f.type === "json" || f.type === "array" || f.type === "object";
  return (
    <Field
      {...common}
      type={type}
      value={text}
      onChange={onChange}
      className={json ? "nc-json" : undefined}
      hint={json ? (f.description ?? "JSON") : f.description}
      min={f.min}
      max={f.max}
      step={f.type === "integer" ? 1 : f.type === "number" ? "any" : undefined}
      maxLength={f.type === "string" || f.type === "text" ? f.max : undefined}
      placeholder={f.type === "blob" ? "Blob id" : undefined}
    />
  );
}
