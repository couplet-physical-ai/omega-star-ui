// A plain ProseMirror Schema built from schema.json: validation, tests and the static renderer.
import { Schema, type AttributeSpec, type MarkSpec, type NodeSpec } from "@tiptap/pm/model";
import { schemaJson, type AttrSpec, type DocSchemaJson } from "./spec";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const patterns = new Map<string, RegExp>();

function re(p: string): RegExp {
  let r = patterns.get(p);
  if (!r) patterns.set(p, (r = new RegExp(p)));
  return r;
}

function inRange(a: AttrSpec, n: number): boolean {
  return (a.min === undefined || n >= a.min) && (a.max === undefined || n <= a.max);
}

/** The URL scheme check every url attr gets (same rule as docmodel's sanitizer). */
export function urlAllowed(value: string, schemes: string[]): boolean {
  if (/[\u0000-\u001f\u007f\s\\]/.test(value)) return false;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  return !!m && schemes.includes(m[1].toLowerCase());
}

function checkString(a: AttrSpec, v: unknown): boolean {
  if (typeof v !== "string") return false;
  if (a.maxLength !== undefined && v.length > a.maxLength) return false;
  return !a.pattern || re(a.pattern).test(v);
}

const CHECKS: Record<AttrSpec["type"], (a: AttrSpec, v: unknown) => boolean> = {
  string: checkString,
  integer: (a, v) => Number.isInteger(v) && inRange(a, v as number),
  number: (a, v) => typeof v === "number" && Number.isFinite(v) && inRange(a, v),
  boolean: (_a, v) => typeof v === "boolean",
  enum: (a, v) => typeof v === "string" && (a.values ?? []).includes(v),
  uuid: (_a, v) => typeof v === "string" && UUID_RE.test(v),
  date: (_a, v) => typeof v === "string" && DATE_RE.test(v),
  url: (a, v) => checkString(a, v) && urlAllowed(v as string, a.schemes ?? []),
  integerArray: (a, v) => Array.isArray(v) && v.every((x) => Number.isInteger(x) && inRange(a, x)),
};

/** Null when `value` is valid for the attr, else a short reason. */
export function attrError(a: AttrSpec, value: unknown): string | null {
  if (value === null || value === undefined) return a.nullable ? null : `${a.name}: null not allowed`;
  return CHECKS[a.type](a, value) ? null : `${a.name}: invalid ${a.type}`;
}

function attrSpecs(attrs: AttrSpec[]): Record<string, AttributeSpec> {
  const out: Record<string, AttributeSpec> = {};
  for (const a of attrs) {
    out[a.name] = {
      default: a.default,
      validate: (v: unknown) => {
        const err = attrError(a, v);
        if (err) throw new RangeError(err);
      },
    };
  }
  return out;
}

function nodeSpecs(json: DocSchemaJson): Record<string, NodeSpec> {
  const out: Record<string, NodeSpec> = {};
  for (const n of json.nodes) {
    const spec: NodeSpec = { attrs: attrSpecs(n.attrs) };
    if (n.content !== undefined) spec.content = n.content;
    if (n.group !== undefined) spec.group = n.group;
    if (n.marks !== undefined) spec.marks = n.marks;
    if (n.inline) spec.inline = true;
    if (n.atom) spec.atom = true;
    if (n.code) spec.code = true;
    out[n.name] = spec;
  }
  return out;
}

function markSpecs(json: DocSchemaJson): Record<string, MarkSpec> {
  const out: Record<string, MarkSpec> = {};
  for (const m of json.marks) {
    const spec: MarkSpec = { attrs: attrSpecs(m.attrs) };
    if (m.inclusive !== undefined) spec.inclusive = m.inclusive;
    if (m.excludes !== undefined) spec.excludes = m.excludes;
    out[m.name] = spec;
  }
  return out;
}

export function buildPmSchema(json: DocSchemaJson = schemaJson): Schema {
  return new Schema({ topNode: json.topNode, nodes: nodeSpecs(json), marks: markSpecs(json) });
}

let cached: Schema | null = null;

/** The shared plain schema (no DOM specs): `Node.fromJSON(pmSchema(), json).check()` validates a doc. */
export function pmSchema(): Schema {
  return (cached ??= buildPmSchema());
}
