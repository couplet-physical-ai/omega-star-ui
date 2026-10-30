// "+ Add section"'s props form, pure: what a component offers (no-code os.* and installed plugins' sections and
// widgets), the form's starting values from each prop's schema, and the typed props a filled form makes.
import { NOCODE_REFS, registerNocode } from "../nocode";
import { getComponent } from "../registry";
import type { PluginInput } from "../layout/types";
import type { FieldSchema } from "../types";
import { humanize } from "./tree";

export interface ComponentOption {
  ref: string;
  title: string;
  kind: "section" | "widget";
  /** The installed plugin it comes from; absent for the built-in no-code components. */
  plugin?: string;
  propsHint: Record<string, FieldSchema>;
}

export type FormValues = Record<string, string | boolean>;

const isPart = (k: string): k is "section" | "widget" => k === "section" || k === "widget";
const pluginRef = (plugin: string, expose: string) => `plugin:${plugin}/` + (expose.startsWith("./") ? expose : `./${expose}`);
const contributing = (p: PluginInput) => p.status === "installed" || p.status === "update";

function nocodeOptions(): ComponentOption[] {
  registerNocode();
  return NOCODE_REFS.flatMap((ref) => {
    const e = getComponent(ref);
    return e && isPart(e.kind) ? [{ ref, title: e.title ?? humanize(ref), kind: e.kind, propsHint: e.propsHint ?? {} }] : [];
  });
}

function pluginOptions(p: PluginInput): ComponentOption[] {
  const named = [...(p.contributes?.sections ?? []), ...(p.contributes?.widgets ?? [])];
  return Object.entries(p.exposes ?? {}).flatMap(([expose, x]) => {
    if (!isPart(x.kind)) return [];
    const ref = pluginRef(p.id, expose);
    const title = named.find((s) => pluginRef(p.id, s.component) === ref)?.title ?? humanize(expose);
    return [{ ref, title, kind: x.kind, plugin: p.id, propsHint: getComponent(ref)?.propsHint ?? {} }];
  });
}

/** Everything "+ Add section" offers: the os.* building blocks first, then installed plugins' sections and widgets. */
export function addableComponents(plugins: readonly PluginInput[]): ComponentOption[] {
  return [...nocodeOptions(), ...plugins.filter(contributing).flatMap(pluginOptions)];
}

const isList = (s: FieldSchema) => s.type === "array" && (!s.items || s.items.type === "string");
const isJson = (s: FieldSchema) => s.type === "object" || s.type === "json" || (s.type === "array" && !isList(s));

function startValue(s: FieldSchema): string | boolean {
  if (s.type === "boolean") return s.default === true;
  if (s.default === undefined || s.default === null) return "";
  if (isList(s) && Array.isArray(s.default)) return s.default.join(", ");
  return isJson(s) ? JSON.stringify(s.default) : String(s.default);
}

/** The form's first values: each prop's default, else empty. */
export function startValues(hint: Record<string, FieldSchema>): FormValues {
  return Object.fromEntries(Object.entries(hint).map(([k, s]) => [k, startValue(s)]));
}

export const labelOf = (key: string, s: FieldSchema): string => s.title ?? humanize(key);

function number(text: string, s: FieldSchema, label: string): number | string {
  const n = Number(text);
  if (!Number.isFinite(n) || (s.type === "integer" && !Number.isInteger(n))) return `${label} must be a ${s.type === "integer" ? "whole " : ""}number`;
  if (s.min !== undefined && n < s.min) return `${label} must be at least ${s.min}`;
  if (s.max !== undefined && n > s.max) return `${label} must be at most ${s.max}`;
  return n;
}

function json(text: string, s: FieldSchema, label: string): unknown {
  try {
    const v: unknown = JSON.parse(text);
    if (s.type === "array" && !Array.isArray(v)) return new Error(`${label} must be a JSON list ([…])`);
    if (s.type === "object" && (typeof v !== "object" || v === null || Array.isArray(v))) return new Error(`${label} must be a JSON object ({…})`);
    return v;
  } catch {
    return new Error(`${label} isn't valid JSON`);
  }
}

/** One prop's typed value, an error sentence, or undefined to leave it out. */
function propValue(key: string, s: FieldSchema, raw: string | boolean | undefined): { value?: unknown; error?: string } {
  const label = labelOf(key, s);
  if (s.type === "boolean") return raw === true ? { value: true } : s.default === true ? { value: false } : {};
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return s.required ? { error: `${label} is required` } : {};
  if (s.type === "integer" || s.type === "number") {
    const n = number(text, s, label);
    return typeof n === "number" ? { value: n } : { error: n };
  }
  if (isList(s)) return { value: text.split(",").map((x) => x.trim()).filter(Boolean) };
  if (!isJson(s)) return { value: text };
  const v = json(text, s, label);
  return v instanceof Error ? { error: v.message } : { value: v };
}

/** A value the component would use anyway: left out, so the node stays small. */
const isDefault = (s: FieldSchema, v: unknown) => s.default !== undefined && JSON.stringify(s.default) === JSON.stringify(v);

/** The node's props from a filled form, or the errors by prop. */
export function propsFromForm(hint: Record<string, FieldSchema>, values: FormValues): { props: Record<string, unknown>; errors: Record<string, string> } {
  const props: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const [key, s] of Object.entries(hint)) {
    const { value, error } = propValue(key, s, values[key]);
    if (error) errors[key] = error;
    else if (value !== undefined && !isDefault(s, value)) props[key] = value;
  }
  return { props, errors };
}

/** How the form draws a prop: the API picker, a checkbox, a number, a choice, long text, a list or JSON. */
export function controlOf(key: string, s: FieldSchema): "api" | "checkbox" | "number" | "select" | "textarea" | "list" | "json" | "text" {
  if (key === "api") return "api";
  if (s.type === "boolean") return "checkbox";
  if (s.type === "integer" || s.type === "number") return "number";
  if (s.type === "enum") return "select";
  if (s.type === "text") return "textarea";
  if (isList(s)) return "list";
  return isJson(s) ? "json" : "text";
}
