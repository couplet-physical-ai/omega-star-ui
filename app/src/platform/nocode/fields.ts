// The field mini-schema (CONTRACT §4.1) on the client: which input each type gets, its starting value,
// checking what was typed (required, min/max, pattern, enum, dates, JSON) and how a stored value reads.
import type { FieldSchema } from "../types";

/** What a form holds per field: text for text-like inputs, a boolean for checkboxes, an id or null for pickers. */
export type Raw = string | boolean | null;
export type RawValues = Record<string, Raw>;
export type FieldErrors = Record<string, string>;

export const humanize = (name: string): string => {
  const s = name.replace(/[_-]+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export const fieldTitle = (name: string, f?: FieldSchema): string => f?.title ?? humanize(name);

const pad = (n: number) => String(n).padStart(2, "0");
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localDateTime = (d: Date) => `${today(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const isJsonish = (t: FieldSchema["type"]) => t === "json" || t === "array" || t === "object";

/** A stored value as its form input's text. */
export function toRaw(f: FieldSchema, v: unknown): Raw {
  if (f.type === "boolean") return v === true;
  if (v === null || v === undefined) return isRef(f) ? null : "";
  if (isJsonish(f.type)) return JSON.stringify(v, null, 2);
  if (f.type === "datetime") {
    const d = new Date(String(v));
    return Number.isNaN(d.getTime()) ? String(v) : localDateTime(d);
  }
  return String(v);
}

export const isRef = (f: FieldSchema): boolean => f.type === "ref" || f.type === "person";

/** A new record's starting value: the default (`$today`, `$now`, `$actor` resolved), else empty. */
export function initialRaw(f: FieldSchema, actorId: string | null): Raw {
  const d = f.default;
  if (d === "$today") return today();
  if (d === "$now") return localDateTime(new Date());
  if (d === "$actor") return actorId;
  return toRaw(f, d);
}

type Parsed = { value: unknown } | { error: string };

const isEmpty = (raw: Raw) => raw === null || raw === "";

function parseNumber(f: FieldSchema, raw: string): Parsed {
  const n = Number(raw);
  if (!Number.isFinite(n)) return { error: "Enter a number" };
  if (f.type === "integer" && !Number.isInteger(n)) return { error: "Enter a whole number" };
  if (f.min !== undefined && n < f.min) return { error: `At least ${f.min}` };
  if (f.max !== undefined && n > f.max) return { error: `At most ${f.max}` };
  return { value: n };
}

function parseText(f: FieldSchema, raw: string): Parsed {
  if (f.max !== undefined && raw.length > f.max) return { error: `At most ${f.max} characters` };
  if (f.pattern && !new RegExp(`^(?:${f.pattern})$`).test(raw)) return { error: "Doesn't match the expected format" };
  return { value: raw };
}

function parseJson(raw: string): Parsed {
  try {
    return { value: JSON.parse(raw) };
  } catch {
    return { error: "Not valid JSON" };
  }
}

function parseDateTime(raw: string): Parsed {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? { error: "Enter a date and time" } : { value: d.toISOString() };
}

const PARSERS: Partial<Record<FieldSchema["type"], (f: FieldSchema, raw: string) => Parsed>> = {
  integer: parseNumber,
  number: parseNumber,
  string: parseText,
  text: parseText,
  json: (_f, raw) => parseJson(raw),
  array: (_f, raw) => parseJson(raw),
  object: (_f, raw) => parseJson(raw),
  datetime: (_f, raw) => parseDateTime(raw),
  date: (_f, raw) => (/^\d{4}-\d{2}-\d{2}$/.test(raw) ? { value: raw } : { error: "Enter a date (YYYY-MM-DD)" }),
  enum: (f, raw) => ((f.values ?? []).includes(raw) ? { value: raw } : { error: "Pick one of the choices" }),
};

/** One field's typed value, or why it can't be saved. Empty is null (or "Required"). */
export function parseField(f: FieldSchema, raw: Raw): Parsed {
  if (f.type === "boolean") return { value: raw === true };
  if (isEmpty(raw)) return f.required ? { error: "Required" } : { value: null };
  const parse = PARSERS[f.type];
  return parse ? parse(f, String(raw)) : { value: raw };
}

/**
 * Checks every field. `create` leaves empty optional fields out; `edit` sends only changed fields
 * (null clears one, CONTRACT §4.3).
 */
export function buildBody(fields: Record<string, FieldSchema>, raw: RawValues, mode: "create" | "edit", before: RawValues = {}): { body: Record<string, unknown>; errors: FieldErrors } {
  const body: Record<string, unknown> = {};
  const errors: FieldErrors = {};
  for (const [name, f] of Object.entries(fields)) {
    const r = parseField(f, raw[name] ?? null);
    if ("error" in r) errors[name] = r.error;
    else if (mode === "edit" ? raw[name] !== before[name] : r.value !== null) body[name] = r.value;
  }
  return { body, errors };
}

/** Maps a server `invalid_input` hint (`"qty: must be ≥ 1"`, `"$.qty: …"`, `"/qty: …"`) onto its field. */
export function hintError(hint: string | undefined, fields: Record<string, FieldSchema>): { field: string; message: string } | null {
  const m = /^\s*(?:\$\.|\/|body\.)?([A-Za-z0-9_-]+)[^:]*:\s*(.+)$/.exec(hint ?? "");
  return m && fields[m[1]] ? { field: m[1], message: m[2] } : null;
}

export type Format = "number" | "currency" | "percent" | "date" | "datetime" | "text";

const NUM: Record<string, Intl.NumberFormatOptions> = {
  number: {},
  currency: { style: "currency", currency: "USD" },
  percent: { style: "percent", maximumFractionDigits: 1 },
};

function formatNumber(v: unknown, format: string): string | null {
  const opts = NUM[format];
  return opts && typeof v === "number" ? v.toLocaleString("en-US", opts) : null;
}

function formatDate(v: unknown, kind: "date" | "datetime"): string | null {
  if (typeof v !== "string") return null;
  const d = new Date(kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00` : v);
  if (Number.isNaN(d.getTime())) return null;
  return kind === "date" ? d.toLocaleDateString("en-US", { dateStyle: "medium" }) : d.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

/** A value as people read it in a cell, a list or a record view. */
export function formatValue(v: unknown, f?: FieldSchema, format?: Format): string {
  if (v === null || v === undefined || v === "") return "—";
  const as = format ?? (f?.type === "date" || f?.type === "datetime" ? f.type : undefined);
  const out = as === "date" || as === "datetime" ? formatDate(v, as) : as ? formatNumber(v, as) : null;
  if (out !== null) return out;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (f?.type === "enum" && typeof v === "string") return humanize(v);
  if (typeof v === "number") return v.toLocaleString("en-US");
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** The fields a table shows by default: short ones, at most six. */
export function defaultColumns(fields: Record<string, FieldSchema>): string[] {
  return Object.entries(fields)
    .filter(([, f]) => !isJsonish(f.type) && f.type !== "blob")
    .map(([name]) => name)
    .slice(0, 6);
}
