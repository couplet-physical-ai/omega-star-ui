// A JSON document body for people: its scalar facts (one level of nesting, labelled by the parent),
// the records it names (`entities[]`), its files (`media[]`, `report`, `artifact`) and its caveats
// (`limitations[]`). Storage keys (sha256, schema, classification, ids) stay in the raw view.

import { scenarioInfo } from "../../../ui/human";

export interface JsonFile {
  blobId: string | null;
  name: string;
  label: string;
  contentType: string | null;
  size: number | null;
}

export interface JsonSummary {
  facts: [label: string, value: string][];
  entities: { type: string; id: string; code: string }[];
  files: JsonFile[];
  limits: string[];
  title: string | null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Keys a person never reads (they stay in Show raw JSON). */
const SKIP = new Set(["sha256", "input_sha256", "schema", "classification", "id", "blob_id", "physical_validated", "anchor", "axes", "frame", "key", "bucket"]);
/** Keys that hold structure the summary shows another way. */
const SPECIAL = new Set(["entities", "media", "limitations", "report", "artifact", "title"]);

const words = (k: string) => {
  const w = k.replace(/_/g, " ").replace(/\bat$/, "").trim();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** One scalar in words, or null for nothing worth a line. `fmt` formats ISO times and byte sizes. */
function scalar(k: string, v: unknown, fmt: Fmt): string | null {
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return /bytes$/.test(k) ? fmt.bytes(v) : v.toLocaleString("en-US", { maximumFractionDigits: 3 });
  return typeof v === "string" ? text(k, v, fmt) : null;
}

/** A string value: ids and hashes dropped, times and scenarios in words. */
function text(k: string, v: string, fmt: Fmt): string | null {
  if (!v || UUID.test(v) || HASH.test(v)) return null;
  if (k === "scenario") return scenarioWords(v);
  return ISO.test(v) ? fmt.time(v) : v;
}

/** "mideast-deployment-sim/X04R1" → "Middle East deployment simulation, run X04R1" (as is when unknown). */
export function scenarioWords(slug: string): string {
  const s = scenarioInfo(slug);
  return s ? `${s.name}${s.run ? `, run ${s.run}` : ""}` : slug;
}

export interface Fmt {
  time(iso: string): string;
  bytes(n: number): string;
}

/** Content hashes and commit ids ("sha256:5c21…", a 40-hex commit): storage keys, not facts. */
const HASH = /^(?:sha\d+:)?[0-9a-f]{32,}$/i;
const SKIP_KEY = /_sha256$|_blob_id$|(?:^|_)(?:hash|commit|sha)$/;

function addFacts(out: JsonSummary["facts"], o: Obj, prefix: string, fmt: Fmt, max: number) {
  for (const [k, v] of Object.entries(o)) {
    if (out.length >= max) return;
    if (SKIP.has(k) || SPECIAL.has(k) || SKIP_KEY.test(k)) continue;
    const label = prefix ? `${prefix} · ${words(k).toLowerCase()}` : words(k);
    const s = isObj(v) || Array.isArray(v) ? null : scalar(k, v, fmt);
    // Said once: a nested "scenario" or "source" repeating a value already listed is dropped.
    if (s && !out.some(([, x]) => x === s && s.length > 3)) out.push([label, s]);
  }
}

function fileOf(v: unknown, fallback = "File"): JsonFile | null {
  if (!isObj(v)) return null;
  const blobId = str(v.blob_id) || null;
  const name = str(v.filename) || str(v.path).split("/").pop() || fallback;
  if (!blobId && !str(v.path)) return null;
  const size = typeof v.size_bytes === "number" ? v.size_bytes : null;
  return { blobId, name, label: str(v.label), contentType: str(v.content_type) || null, size };
}

/** Summarise a parsed JSON body (null for anything but an object). */
export function summarizeJson(v: unknown, fmt: Fmt, max = 14): JsonSummary | null {
  if (!isObj(v)) return null;
  const facts: JsonSummary["facts"] = [];
  addFacts(facts, v, "", fmt, max);
  for (const [k, x] of Object.entries(v)) if (isObj(x) && !SKIP.has(k) && !SPECIAL.has(k)) addFacts(facts, x, words(k), fmt, max);
  const entities = (Array.isArray(v.entities) ? v.entities : [])
    .filter(isObj)
    .map((e) => ({ type: str(e.type), id: str(e.id), code: str(e.code) }))
    .filter((e) => e.type && UUID.test(e.id));
  const files = [...(Array.isArray(v.media) ? v.media : []), v.report, v.artifact].map((f) => fileOf(f)).filter((f): f is JsonFile => !!f);
  const limits = [v.limitations, isObj(v.source) ? v.source.limitations : null].flatMap((l) => (Array.isArray(l) ? l.filter((s): s is string => typeof s === "string") : []));
  const run = isObj(v.run) ? str(v.run.title) : "";
  const scene = isObj(v.scene) ? str(v.scene.title) : "";
  return { facts, entities, files, limits, title: str(v.title) || run || scene || null };
}
