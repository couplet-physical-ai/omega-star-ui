// Lookups over the glossary: a field's label and tier, a status's words and tone, a term's definition,
// a record kind's name, and any field value as display text. Every lookup falls back to readable words.

import { explainCode } from "./codes";
import { day, dayTime, isSimulated, num, plural, scenarioName, when, yesNo } from "./format";
import { CHECKS, ENTITY_FIELDS, FIELDS, KIND_WORDS, STATUS_FAMILY, STATUSES, TERMS, type FieldWord, type StatusWord, type TermDef, type Tier, type Tone } from "./glossary";
import { findParens, replaceSpaced } from "./scan";

export type { FieldWord, StatusWord, TermDef, Tier, Tone };

const ACRONYMS: Record<string, string> = {
  id: "ID", ids: "IDs", ems: "EMS", po: "PO", rfid: "RFID", epc: "EPC", qr: "QR", hw: "hardware", fw: "firmware", url: "URL", api: "API", ncr: "NCR", bom: "BOM", gps: "GPS", eta: "ETA", aws: "AWS", gpu: "GPU", ssh: "SSH", lv: "LV", mv: "MV", dc: "DC", uom: "unit", qty: "quantity", p3: "P3", pcu: "PCU", tess: "TESS", plc: "PLC", mcp: "MCP", sso: "SSO", uuid: "ID", wo: "work order", sn: "serial",
};

/** "hw_version" → "Hardware version", "shipped_at" → "Shipped", "lot_id" → "Lot", "fooBar" → "Foo bar". */
export function words(key: string): string {
  if (typeof key !== "string" || !key) return "";
  let k = key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  k = k.replace(/_(id|ids)$/, (_m, x) => (x === "ids" ? "s" : "")).replace(/_at$/, "").replace(/_on$/, "");
  const out = k.split(/[_\s-]+/).filter(Boolean).map((w) => ACRONYMS[w] ?? w).join(" ");
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Sentence-case words for an enum value: "in_build" → "In build". */
export const enumWords = (v: string) => {
  const w = String(v).replace(/[_-]+/g, " ").trim().toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

const fam = (entity: string | null | undefined) => (entity ? STATUS_FAMILY[entity] ?? entity : "");

/** A field's label + tier (+ hint) on an entity; unknown keys read as words, tier "secondary" (or "internal" for ids). */
export function fieldWord(key: string, entity?: string | null): FieldWord {
  const own = entity ? ENTITY_FIELDS[entity]?.[key] : undefined;
  if (own) return own;
  const g = FIELDS[key];
  if (g) return g;
  if (/_ids?$/.test(key) || /(^|_)(hash|token|secret|key)$/.test(key)) return { label: words(key), tier: /_ids?$/.test(key) ? "details" : "internal" };
  return { label: words(key), tier: "secondary" };
}

export const fieldLabel = (key: string, entity?: string | null) => fieldWord(key, entity).label;
export const fieldTier = (key: string, entity?: string | null): Tier => fieldWord(key, entity).tier;

const GUESS: [RegExp, Tone][] = [
  [/fail|fault|scrap|reject|error|critical|danger|denied|broken/, "bad"],
  [/hold|quarantin|warn|block|overdue|returned|stale|offline|late|pending|unresolved|assumed/, "warn"],
  [/done|complete|pass|ok|released|ready|operating|online|enrolled|arrived|tested|installed|active|success|approved|measured/, "ok"],
  [/progress|build|transit|deploy|review|scanned|busy|running|started|shipped|received|ordered|commissioning|constructing/, "info"],
];

/** A tone from the value's words, for enums nobody described. */
export const guessTone = (value: string): Tone => GUESS.find(([re]) => re.test(value.toLowerCase()))?.[1] ?? "neutral";

/**
 * A status (or any enum) in words: label, tone, one-line meaning.
 * `entity` is the record type or an enum family ("lot", "serial", "ncr_severity", "stock_move"…);
 * `field` (when it isn't `status`) picks a field family: `ncr` + `severity` → ncr_severity.
 */
export function statusWord(entity: string | null | undefined, value: string | null | undefined, field?: string): StatusWord {
  const v = value == null ? "" : String(value);
  if (!v) return { label: "", tone: "neutral", meaning: "" };
  const families = [] as string[];
  if (field && field !== "status") families.push(`${entity}_${field}`, fam(`${entity}_${field}`), fam(field), field);
  families.push(fam(entity), entity ?? "");
  for (const f of families) {
    const w = f ? STATUSES[f]?.[v] ?? STATUSES[f]?.[v.toLowerCase()] : undefined;
    if (w) return w;
  }
  return { label: enumWords(v), tone: guessTone(v), meaning: "" };
}

/** `s` split at each "/" with the spaces around it dropped (a `\s*\/\s*` split), in linear time. */
const slashParts = (s: string) =>
  s.split("/").map((p, i, all) => {
    const q = i > 0 ? p.trimStart() : p;
    return i < all.length - 1 ? q.trimEnd() : q;
  });

/**
 * A count of a status/kind value in words, plural from the label: `statusCount(20, "location", "bin", "kind")`
 * → "20 shelves and bins", 1 → "1 shelf or bin", `(3, "location", "warehouse", "kind")` → "3 warehouses".
 * Parenthesised parts drop ("Batch (lot)" → "batches"); acronyms keep their capitals.
 */
export function statusCount(n: number, entity: string | null | undefined, value: string | null | undefined, field?: string): string {
  const label = statusWord(entity, value, field).label;
  if (!label || typeof n !== "number" || !Number.isFinite(n)) return "";
  const parts = slashParts(replaceSpaced(label, findParens)).filter(Boolean).map((w) => (/^[A-Z][a-z]/.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w));
  const nouns = n === 1 ? parts : parts.map(plural);
  return `${num(n)} ${nouns.join(n === 1 ? " or " : " and ")}`;
}

/** A domain term's words and definition ("tess", "TESS", "work order" all work). Null when unknown. */
export function term(name: string | null | undefined): TermDef | null {
  if (!name) return null;
  const k = name.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return TERMS[k] ?? TERMS[k.replace(/s$/, "")] ?? null;
}

/** A commissioning check code in words: "EMS-ONLINE" → "Online in EMS"; unknown codes → "Gps fix" style words. */
export function checkName(code: string | null | undefined): string {
  if (!code) return "";
  const k = code.trim().toUpperCase().replace(/_/g, "-").replace(/^SIM-(?=.)/, "");
  if (!CHECKS[k] && /-L\d+$/.test(k)) return skillName(code);
  return CHECKS[k] ?? enumWords(k).replace(/\b(ems|gps|qr|plc|rfid)\b/gi, (m) => m.toUpperCase());
}

/**
 * A qualification / skill code in words: "torque-L2" → "Torque, level 2" (`-L<n>` is the level),
 * "final-inspection" → "Final inspection", "ems-commissioning" → "EMS commissioning". "" for none.
 */
export function skillName(code: string | null | undefined): string {
  if (!code || typeof code !== "string") return "";
  const m = code.trim().match(/^(.+?)[-_ ]L(\d+)$/i);
  const base = enumWords(m ? m[1] : code.trim()).replace(/\b(ems|gps|qr|plc|rfid|pcu|tess|hvac|bms|eol|qa|ncr|hv|lv|mv)\b/gi, (w) => w.toUpperCase());
  return m ? `${base}, level ${Number(m[2])}` : base;
}

/** A record kind in words ("work_order" → "Work order"), with the term that explains it. */
export function kindWord(type: string | null | undefined): { label: string; term?: string } {
  if (!type) return { label: "Record" };
  return KIND_WORDS[type] ?? { label: enumWords(type) };
}

/** Keys that only say "this is simulated": shown once as a SimBadge, never as facts. */
export const SIM_KEYS = new Set(["simulated", "classification", "scenario", "sim", "is_sim"]);

/** Enum-valued fields: their values read through statusWord with this family. */
const ENUM_FIELDS = new Set(["status", "severity", "disposition", "source", "source_status", "trace_level", "part_class", "kind", "cable_class", "agent_kind"]);

const ISO = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export interface ValueText {
  text: string;
  /** Hover text: the raw value, a definition or the full date. */
  title?: string;
  /** The value is an identifier: render it as a Code chip. */
  code?: boolean;
  tone?: Tone;
}

/**
 * Any field value as display text: "" for empty (so Facts can hide it), Yes/No for booleans, dates as
 * "Oct 16, 2026, 11:37", enums as their words, counts for arrays, codes flagged for a Code chip.
 */
export function valueText(key: string, value: unknown, entity?: string | null): ValueText {
  try {
    if (value === null || value === undefined || value === "") return { text: "" };
    if (typeof value === "boolean") return { text: yesNo(value) };
    if (typeof value === "number") return { text: key.endsWith("_m") ? `${num(value)} m` : key.endsWith("_pct") ? `${num(value)}%` : num(value) };
    if (Array.isArray(value)) return value.length ? { text: value.every((x) => typeof x === "string" || typeof x === "number") ? value.join(", ") : `${value.length} ${value.length === 1 ? "item" : "items"}` } : { text: "" };
    if (typeof value === "object") {
      const n = Object.keys(value as object).length;
      return n ? { text: `${n} ${n === 1 ? "detail" : "details"}`, title: JSON.stringify(value) } : { text: "" };
    }
    const s = String(value);
    if (key === "scenario") return { text: scenarioName(s), title: s };
    if (ISO.test(s)) return { text: s.length <= 10 ? day(s) : dayTime(s), title: s.length <= 10 ? undefined : when(s).abs };
    if (ENUM_FIELDS.has(key) && /^[a-z][a-z0-9_]*$/.test(s)) {
      const w = statusWord(entity, s, key);
      return { text: w.label, title: w.meaning || undefined, tone: key === "status" || key === "severity" ? w.tone : undefined };
    }
    const c = explainCode(s);
    if (c && c.kind !== "scenario") return { text: s, title: c.explain, code: true };
    return { text: s };
  } catch {
    return { text: "" };
  }
}

/** True when a record is simulated: re-exported here so pages import one module for vocabulary. */
export { isSimulated };
