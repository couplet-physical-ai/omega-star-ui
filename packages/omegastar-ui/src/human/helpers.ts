// Kit v2 helpers the audits asked for across pages: error words, unit counts, empty-column hiding,
// repeat collapsing, file sizes, lengths, placeholders, platform words, stock levels. Pure; never throw.

import { cleanLabel, explainCode, lowerFirst, measureLabel, parseSimNote, scenarioInfo, shortenCodes, stepLabel } from "./codes";
import { count, dayTime, num, plural, seconds, when, type WhenOpts } from "./format";
import { dropSpaced, findRe, replaceSpaced } from "./scan";
import { codeOf, humanTitle, type TitleContext } from "./titles";
import { checkName, kindWord, statusWord } from "./vocab";
import type { Tone } from "./glossary";

// ---------- errors ----------

export type ErrorAction = "retry" | "sign-in" | "settings" | "search" | "wait" | null;

export interface ErrorWords {
  /** What happened, for people: "Couldn't reach Omega Star". */
  title: string;
  /** What to do, one short sentence: "Check your connection, then retry." */
  fix: string;
  /** The one action that fits (pages map it to a button). */
  action: ErrorAction;
  /** "404 · not_found · Lot not found" for a Details disclosure; never shown up front. */
  detail: string;
  /** The error's broad class, for pages that branch. */
  kind: "network" | "auth" | "forbidden" | "not_found" | "conflict" | "invalid" | "rate" | "server" | "timeout" | "offline" | "unknown";
}

interface ErrLike { status?: unknown; code?: unknown; message?: unknown; name?: unknown }

const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Any thrown thing (ConnectError, fetch TypeError, Tauri rejection, plain string) in people's words.
 * Server hints written for agents ("Resolve the identifier with GET /api/v1/resolve?q= first.") never
 * reach `title` or `fix`; the raw status, code and message only go in `detail`.
 * `what` names the thing being loaded ("this lot") for the not-found sentence.
 */
export function errorText(err: unknown, opts: { what?: string; writing?: boolean } = {}): ErrorWords {
  const e = (err && typeof err === "object" ? err : { message: String(err ?? "") }) as ErrLike;
  const status = typeof e.status === "number" ? e.status : Number(e.status) || 0;
  const code = str(e.code).toLowerCase();
  const msg = str(e.message);
  const detail = [status || "", code && code !== "error" ? code : "", msg].filter(Boolean).join(" · ");
  const what = opts.what || "this";
  const make = (kind: ErrorWords["kind"], title: string, fix: string, action: ErrorAction): ErrorWords => ({ kind, title, fix, action, detail });
  const m = msg.toLowerCase();
  if (typeof navigator !== "undefined" && navigator.onLine === false) return make("offline", "You're offline", "Reconnect to the internet, then retry.", "retry");
  if (/sso|sign.?in|unauthori[sz]ed|not signed|session expired|token expired/.test(code + " " + m) || status === 401) return make("auth", "You're signed out", "Sign in again to continue.", "sign-in");
  if (status === 403 || /forbidden|not_allowed|permission|scope/.test(code)) return make("forbidden", "You don't have access to this", opts.writing ? "Ask an Omega Star admin for write access." : "Ask an Omega Star admin for access.", null);
  if (status === 404 || /not_found|notfound/.test(code)) return make("not_found", `${cap(what)} doesn't exist anymore`, "It may have been removed or merged. Search for its code.", "search");
  // The server can only act as its own service account here (Tuesday's 409 requires_delegation): reloading won't help.
  if (/requires_delegation|delegation_required/.test(code)) return make("forbidden", "This needs you signed in as yourself", "Omega Star can read this for you but can't act as you here. Make the change in the app it comes from.", null);
  if (status === 409 || /conflict|already|duplicate|stale/.test(code)) return make("conflict", "Someone changed this at the same time", "Reload to see the latest, then try again.", "retry");
  if (status === 400 || status === 422 || /invalid|validation|bad_request/.test(code)) return make("invalid", "Omega Star couldn't accept that", "Check the values and try again.", null);
  if (status === 429 || /rate|too_many/.test(code)) return make("rate", "Too many requests just now", "Wait a few seconds, then retry.", "wait");
  if (status === 408 || status === 504 || /timeout|timed out/.test(code + " " + m)) return make("timeout", "Omega Star took too long to answer", "Retry in a moment.", "retry");
  if (status >= 500) return make("server", "Omega Star had a problem", "Retry in a moment. If it keeps happening, tell the Omega Star team.", "retry");
  if (!status && /network|failed to fetch|load failed|connection|dns|unreachable|refused|offline|typeerror/.test(code + " " + m + " " + str(e.name).toLowerCase())) {
    return make("network", "Couldn't reach Omega Star", "Check your connection, then retry.", "retry");
  }
  return make("unknown", "Something went wrong", "Retry. If it keeps happening, tell the Omega Star team.", "retry");
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// ---------- counting things, not rows ----------

/** How many different values `key` takes ("12 units" across 372 commissionings). Empty keys don't count. */
export function distinctCount<T>(rows: readonly T[] | null | undefined, key: (row: T) => unknown): number {
  if (!rows) return 0;
  const seen = new Set<string>();
  for (const r of rows) {
    const k = key(r);
    if (k !== null && k !== undefined && k !== "") seen.add(String(k));
  }
  return seen.size;
}

/**
 * "12 units", or "12 units (372 runs)" when the rows repeat: milestone tiles count things, and say how
 * many runs the simulation loops made only when that differs. `noun` / `runNoun` are singular.
 */
export function unitsAndRuns<T>(rows: readonly T[] | null | undefined, key: (row: T) => unknown, noun = "unit", runNoun = "run"): string {
  const n = distinctCount(rows, key);
  const total = rows?.length ?? 0;
  if (!total) return count(0, noun, { zero: "No" });
  return total > n ? `${count(n, noun)} (${count(total, runNoun)})` : count(n, noun);
}

export interface Repeats<T> {
  /** The newest (first) row of the group: the current one. */
  item: T;
  /** The earlier repeats, newest first. */
  earlier: T[];
  /** "Run 3 of 3" style position of `item` among all runs (1-based, oldest = 1). */
  runs: number;
}

/**
 * Collapse repeated runs of the same thing (commissioning soak cycles, repeated QR enrolments) into one
 * row with its earlier runs behind it. Input newest first; groups keep first-seen order.
 */
export function collapseRepeats<T>(rows: readonly T[] | null | undefined, key: (row: T) => unknown): Repeats<T>[] {
  const out: Repeats<T>[] = [];
  const at = new Map<string, Repeats<T>>();
  for (const r of rows ?? []) {
    const k = String(key(r) ?? "");
    const g = k ? at.get(k) : undefined;
    if (g) {
      g.earlier.push(r);
      g.runs += 1;
    } else {
      const fresh = { item: r, earlier: [], runs: 1 };
      out.push(fresh);
      if (k) at.set(k, fresh);
    }
  }
  return out;
}

// ---------- tables ----------

const filled = (v: unknown) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);

/** The columns that have at least one value, so all-empty columns can be hidden. `get` reads a cell (default `row[key]`). */
export function liveColumns<C extends string, T>(rows: readonly T[] | null | undefined, cols: readonly C[], get: (row: T, col: C) => unknown = (r, c) => (r as Record<string, unknown>)?.[c]): C[] {
  if (!rows?.length) return [...cols];
  return cols.filter((c) => rows.some((r) => filled(get(r, c))));
}

/** The columns whose value differs between rows (a constant column can move to the section header). */
export function varyingColumns<C extends string, T>(rows: readonly T[] | null | undefined, cols: readonly C[], get: (row: T, col: C) => unknown = (r, c) => (r as Record<string, unknown>)?.[c]): C[] {
  if (!rows || rows.length < 2) return [...cols];
  return cols.filter((c) => new Set(rows.map((r) => { const v = get(r, c); return JSON.stringify(filled(v) ? v : null); })).size > 1);
}

// ---------- names and placeholders ----------

const UNTITLED: Record<string, string> = {
  purchase_order: "Draft request", purchase_request: "Draft request", po: "Draft request", lot: "Unnamed lot", serial: "Unnumbered unit",
  document: "Untitled document", canvas: "Untitled canvas", work_order: "Unnamed build", site: "Unnamed site", part: "Unnamed part", ncr: "Unnamed quality problem",
};

/** A typed placeholder for a record with no name or code ("Unnamed lot", "Draft request"): never a UUID tail. */
export function untitled(kind: string | null | undefined): string {
  if (!kind) return "Untitled";
  return UNTITLED[kind] ?? `Unnamed ${kindWord(kind).label.toLowerCase()}`;
}

/**
 * `s.replace(/\s*\((?:sim|simulated|scenario[^)]*)\)\s*$/i, "")` in linear time: a closing "(sim)", "(simulated)" or
 * "(scenario …)" and the spaces before it.
 */
function noSimParens(s: string): string {
  const e = s.trimEnd();
  const close = e.length - 1;
  if (e[close] !== ")") return s;
  SCENARIO_PAREN.lastIndex = e.lastIndexOf(")", close - 1) + 1;
  const scenario = SCENARIO_PAREN.exec(e)?.index ?? -1;
  const sim = close >= 4 && /^\(sim\)$/i.test(e.slice(close - 4)) ? close - 4 : -1;
  const simulated = close >= 10 && /^\(simulated\)$/i.test(e.slice(close - 10)) ? close - 10 : -1;
  const at = [scenario, sim, simulated].filter((i) => i >= 0);
  return at.length ? s.slice(0, Math.min(...at)).trimEnd() : s;
}
const SCENARIO_PAREN = /\(scenario/gi;

/**
 * A record's display name without producer tags ("Austin Nucleus (sim)" → "Austin Nucleus", "(simulated …)",
 * "[scenario …]"), for places where the SimBadge already says it. Takes a string or a row (name, title, label, code).
 */
export function displayName(v: unknown): string {
  if (typeof v === "string") return polishName(nameWithoutTail(noSimParens(cleanLabel(v)).trim()).replace(RUN_LEAD, ""));
  if (!v || typeof v !== "object") return "";
  const r = v as Record<string, unknown>;
  for (const k of ["name", "title", "label", "display_name", "code"]) if (typeof r[k] === "string" && (r[k] as string).trim()) return displayName(r[k]);
  return "";
}

/**
 * (v4) Typography and lead codes: "tap -> Hive" → "tap → Hive", "OmegaStar" → "Omega Star", a spaced hyphen → en dash
 * ("Austin Lighthouse – Nucleus"), and a site or unit code leading a description reads as its owner:
 * "X04R1-SITE-SIM-MIDEAST-01 balance-of-system kit" → "Balance-of-system kit for Middle East 01 site".
 */
function polishName(n: string): string {
  let s = replaceSpaced(n, ARROW, " → ").replace(/\bOmega[Ss]tar\b/g, "Omega Star").replace(/ - /g, " – ");
  const lead = s.match(/^([A-Z0-9]+(?:-[A-Z0-9]+){2,})\s+([a-z][^]*)$/);
  if (lead && !/^rev\b/.test(lead[2])) {
    const c = explainCode(lead[1]);
    if (c && (c.kind === "site" || c.kind === "serial")) s = `${lead[2].charAt(0).toUpperCase()}${lead[2].slice(1)} for ${c.short.replace(/ \(sim\)$/, "")}`;
  }
  return s;
}

const ARROW = findRe(/->\s*/);

/** A simulation run's code leading a name: "X04R1 Shipping bay D7" → "Shipping bay D7". */
const RUN_LEAD = /^(?:X\d{2}R\d+|LIVE\d*|QRS\d+)\s+(?=[A-Z])/;
/**
 * A name's bracketed tail as [, head, inside], like `/^(.*?)\s*[([]\s*([^)\]]*)\s*[)\]]\s*$/` in linear time: the
 * last ")"/"]" ends the name, its tail opens at the first "("/"[" after the closer before it. null without one.
 */
function nameTail(s: string): [string, string, string] | null {
  const e = s.trimEnd();
  const close = e.length - 1;
  if (close < 0 || (e[close] !== ")" && e[close] !== "]")) return null;
  let open = Math.max(e.lastIndexOf(")", close - 1), e.lastIndexOf("]", close - 1)) + 1;
  while (open < close && e[open] !== "(" && e[open] !== "[") open++;
  if (open >= close) return null;
  const head = e.slice(0, open).trimEnd();
  return /[\n\r\u2028\u2029]/.test(head) ? null : [s, head, e.slice(open + 1, close).trimStart()];
}
const SIM_WORDS = /\bsim(?:ulated|ulation)?\b|-sim\b/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)+(?:\/[A-Za-z0-9-]+)?$/;

/** The scenario slug a name carries in its tail: "Simulated deployment (mideast-deployment-sim/X04R1)" → "mideast-deployment-sim/X04R1". */
export function nameScenario(name: string | null | undefined): string | null {
  const m = typeof name === "string" ? nameTail(name.trim()) : null;
  const inner = m?.[2].trim().replace(/^scenario\s+/i, "") ?? "";
  return SLUG.test(inner) ? inner : null;
}

/** Drops a "(simulated site prep)" / "(mideast-deployment-sim/X04R1)" tail; a bare "Simulated …" lead then reads as the scenario's name. */
function nameWithoutTail(n: string): string {
  const m = nameTail(n);
  if (!m) return n;
  const inner = m[2].trim();
  const slug = nameScenario(n);
  const sc = slug ? scenarioInfo(slug) : null;
  if (!sc && !SIM_WORDS.test(inner) && !/^scenario\b/i.test(inner)) return n;
  const head = m[1].trim();
  if (sc && (!head || /^simulated\b/i.test(head))) return sc.name.replace(/\s+simulation$/i, "");
  return head ? head.charAt(0).toUpperCase() + head.slice(1) : n;
}

// ---------- files ----------

/** 1234567 → "1.2 MB" ("" for nothing). */
export function bytes(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`;
}

const FILE_KINDS: [RegExp, string][] = [
  [/pdf/, "PDF"], [/^image\/|\.(png|jpe?g|gif|webp|heic|svg)$/, "Image"], [/^video\/|\.(mp4|mov|webm)$/, "Video"], [/^audio\//, "Audio"],
  [/spreadsheet|excel|csv|\.(xlsx?|csv)$/, "Spreadsheet"], [/word|\.(docx?)$/, "Document"], [/presentation|powerpoint|\.(pptx?)$/, "Slides"],
  [/ndjson|jsonl|\.(ndjson|jsonl)$/, "Log"], [/json|\.json$/, "Data (JSON)"], [/markdown|\.(md)$/, "Notes"], [/^text\/|\.(txt|log)$/, "Text"],
  [/zip|tar|gzip|\.(zip|tgz|gz)$/, "Archive"], [/step|stp|iges|\.(step|stp|stl|glb|gltf|obj|3mf)$/, "3D model"],
];

/** A file's type in one word from its content type and/or name: "PDF", "Image", "Spreadsheet", "Log". */
export function fileKind(contentType?: string | null, name?: string | null): string {
  const hay = `${(contentType ?? "").toLowerCase()} ${(name ?? "").toLowerCase()}`.trim();
  if (!hay) return "File";
  for (const [re, word] of FILE_KINDS) if (hay.split(" ").some((h) => re.test(h))) return word;
  return "File";
}

// ---------- lengths and masses ----------

export type LengthUnit = "mm" | "cm" | "m" | "km";

/** One unit for a set of lengths (in mm), so a table or a box's three sides read in the same unit. */
export function lengthUnit(valuesMm: readonly (number | null | undefined)[]): LengthUnit {
  const v = valuesMm.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).map(Math.abs);
  if (!v.length) return "mm";
  const big = Math.max(...v);
  return big >= 1_000_000 ? "km" : big >= 1000 ? "m" : big >= 100 ? "cm" : "mm";
}

const MM: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, km: 1_000_000 };

/** A length in mm, in `unit` (or the best one): "1.25 m", "340 mm", "−12 mm". "" for nothing. */
export function length(mm: number | null | undefined, unit?: LengthUnit): string {
  if (typeof mm !== "number" || !Number.isFinite(mm)) return "";
  const u = unit ?? lengthUnit([mm]);
  return `${num(mm / MM[u]).replace(/^-/, "−")} ${u}`;
}

/** A mass in kg: "850 g", "40 kg", "1.2 t". "" for nothing. */
export function mass(kg: number | null | undefined): string {
  if (typeof kg !== "number" || !Number.isFinite(kg)) return "";
  const a = Math.abs(kg);
  const t = a >= 1000 ? `${num(kg / 1000)} t` : a < 1 && a > 0 ? `${num(kg * 1000)} g` : `${num(kg)} kg`;
  return t.replace(/^-/, "−");
}

// ---------- stock ----------

export interface StockText {
  text: string;
  tone: Tone;
  /** True when the count is negative: someone needs to recount, the page says "Check count". */
  check: boolean;
}

/** A stock level for people: "6", "No stock", "−3 · Check count" (negatives flagged, never netted silently). */
export function stockText(n: number | null | undefined, opts: { unit?: string; noun?: string } = {}): StockText {
  if (typeof n !== "number" || !Number.isFinite(n)) return { text: "—", tone: "neutral", check: false };
  const v = opts.noun ? count(Math.abs(n), opts.noun) : `${num(Math.abs(n))}${opts.unit && !/^(ea|each|pcs)$/i.test(opts.unit) ? ` ${opts.unit}` : ""}`;
  if (n < 0) return { text: `−${v} · Check count`, tone: "warn", check: true };
  if (n === 0) return { text: opts.noun ? `No ${plural(opts.noun)}` : "No stock", tone: "neutral", check: false };
  return { text: v, tone: "neutral", check: false };
}

// ---------- words that depend on where the app runs ----------

/** "this Mac" on macOS desktop, "this computer" elsewhere on desktop, "this browser tab" on the web build. */
export function platformWord(): string {
  if (typeof window === "undefined") return "this computer";
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  const desktop = !!(w.__TAURI_INTERNALS__ || w.__TAURI__);
  if (!desktop) return "this browser tab";
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  return /Mac OS X|Macintosh/.test(ua) ? "this Mac" : "this computer";
}

// ---------- dates with a verb ----------

/** "edited 2 h ago", "made Oct 11", "invited yesterday 14:05": `when` with a verb in front. "" for no date. */
export function relText(verb: string, ts: string | number | Date | null | undefined, opts: WhenOpts = {}): string {
  const w = when(ts, opts);
  if (!w.rel) return "";
  return `${verb} ${w.rel.replace(/^(Today|Yesterday|Tomorrow)\b/, (m) => m.toLowerCase())}`.trim();
}

/** True when a recorded fact is dated after `now` (sim clocks run ahead): pages flag it, never sort it in silently. */
export function isFuture(ts: string | number | Date | null | undefined, now = Date.now()): boolean {
  const iso = when(ts).iso;
  return !!iso && Date.parse(iso) > now + 60_000;
}

// ---------- raw history titles ----------

const UNIT_SYMBOLS: Record<string, string> = { mohm: "MΩ", kohm: "kΩ", ohm: "Ω", ohms: "Ω", degc: "°C", degf: "°F", pct: "%", percent: "%" };

/** (v4) A producer's unit as its symbol: "MOhm" → "MΩ", "degC" → "°C", "pct" → "%"; anything else as given. */
export function unitSymbol(u: string | null | undefined): string {
  const t = (u ?? "").trim();
  return UNIT_SYMBOLS[t.toLowerCase()] ?? t;
}

/**
 * (v4) A measured value with its unit, the way a datasheet writes it: (1450, "MOhm") → "1,450 MΩ", (96.4, "%") →
 * "96.4%", (73.7, "s") → "73.7 s". "" for no value.
 */
export function measureValue(v: number | null | undefined, unit?: string | null): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "";
  const u = unitSymbol(unit);
  if (/^s$/i.test(u)) return seconds(v);
  return `${num(v)}${u ? (u === "%" || u === "°C" || u === "°F" ? u : ` ${u}`) : ""}`;
}

/** A place code in words for a sentence (no "(sim)"): "X04R1-SIM-TRK-CT-03" → "Container truck 03", yard bins, sites, slots. */
export const placeWords = (code: string): string => {
  const c = explainCode(code);
  if (c && c.kind !== "uuid") return c.short.replace(/ \(sim\)$/, "");
  const yard = code.match(/^(?:[A-Z0-9]+-)?(?:SIM-)?([A-Z]+)-(\d+)-LAYDOWN(?:\/([A-Z0-9-]+))?$/);
  if (yard) return `${titleWord(yard[1])} ${yard[2]} laydown yard${yard[3] ? `, bay ${yard[3]}` : ""}`;
  return shortenCodes(code);
};
const titleWord = (w: string) => (w === "MIDEAST" ? "Middle East" : w.charAt(0) + w.slice(1).toLowerCase());
const verdictWord = (v: string) => (/^pass(ed)?$/i.test(v) ? "passed" : /^fail(ed)?$/i.test(v) ? "failed" : /^(na|n\/a|skip(ped)?)$/i.test(v) ? "skipped" : v.toLowerCase());

/**
 * The producers' raw history titles in words (unit log, journey, entity activity): `Status -> operating` →
 * "Now operating", `Checklist EMS-ENROLL pass` → "Check passed: enrolled with EMS", `Station/ship pass` →
 * "Shipping station passed", `Station_cycle_time 73.737 s` → "Station cycle time: 74 s", `Install <serial>`
 * → "Lens panel 3 fitted", `Move from A to B REF` → "Moved from Container truck 03 to Middle East 01 laydown
 * yard, bay Y-04". Anything else comes back with its codes shortened. `entity` picks the status words.
 */
export function historyTitle(title: string | null | undefined, entity = "serial"): string {
  if (typeof title !== "string" || !title.trim()) return "";
  const t = title.trim();
  try {
    let m = t.match(/^Status\s*(?:->|→)\s*([a-z_]+)$/i);
    if (m) return `Now ${statusWord(entity, m[1]).label.toLowerCase().replace(/^now /, "")}`;
    if ((m = t.match(/^Checklist ([A-Z0-9_-]+):? (\w+)$/))) return `Check ${verdictWord(m[2])}: ${lowerFirst(checkName(m[1]))}`;
    if ((m = t.match(/^((?:station|build|test|install)\/[a-z0-9_/-]+) (\w+)$/i))) return `${stepLabel(m[1])} ${verdictWord(m[2])}`;
    // The live-demo producer adds a verdict: "P3.lens_panels_installed 3 count pass".
    if ((m = t.match(/^([A-Za-z][A-Za-z0-9_.]*_[a-z0-9_.]+) (-?[\d.]+)(?: ([a-zA-Z%°]+))??(?: (pass(?:ed)?|fail(?:ed)?|ok|na|n\/a|PASS|FAIL|OK))?$/))) {
      const v = Number(m[2]);
      const u = /^(count|ea|each|pcs?)$/i.test(m[3] ?? "") ? "" : unitSymbol(m[3] ?? "");
      const val = measureValue(v, u);
      const verdict = m[4] ? verdictWord(/^ok$/i.test(m[4]) ? "pass" : m[4]) : "";
      return `${measureLabel(m[1].toLowerCase())}: ${val}${verdict ? ` · ${verdict}` : ""}`;
    }
    // "Install <serial>-BB at 10": the trailing "at N" is the producer's step offset, not a place.
    if ((m = t.match(/^Install (\S+)(?: at \d+)?$/))) {
      const c = explainCode(m[1]);
      return `${c && c.kind !== "uuid" ? c.short.split(" · ")[0] : m[1]} fitted`;
    }
    // A free-text tail after the reference ("… omega-live/LIVE2:…:0107 departs for deployment on …") is the sim's note.
    if ((m = t.match(/^(Move|Ship|Receive|Issue|Return) (?:from (\S+) )?(?:to (\S+))?(?: (\S+))?(?: .*)?$/))) {
      const verb = { Move: "Moved", Ship: "Shipped", Receive: "Received", Issue: "Taken for a build", Return: "Returned" }[m[1]];
      const ref = m[4] ? explainCode(m[4]) : null;
      const via = ref?.kind === "shipment" ? ` (${lowerFirst(ref.short)})` : "";
      return `${verb}${m[2] ? ` from ${placeWords(m[2])}` : ""}${m[3] ? ` to ${placeWords(m[3])}` : ""}${via}`;
    }
  } catch {
    /* fall through to the shortened title */
  }
  return shortenCodes(t);
}

// ---------- shell helpers ----------

/** `errorText` in the shell's shape: `{title, line, details}` (sign-in card, crash boundary, update failure, Connections Test). */
export function humanError(err: unknown, opts: { what?: string; writing?: boolean } = {}): { title: string; line: string; details: string } {
  const w = errorText(err, opts);
  return { title: w.title, line: w.fix, details: w.detail };
}

const KEY_MAC: Record<string, string> = { mod: "⌘", cmd: "⌘", meta: "⌘", ctrl: "⌃", control: "⌃", shift: "⇧", alt: "⌥", option: "⌥", enter: "↩", return: "↩", esc: "Esc", escape: "Esc", backspace: "⌫", delete: "⌦", tab: "⇥", up: "↑", down: "↓", left: "←", right: "→", space: "Space" };
const KEY_PC: Record<string, string> = { mod: "Ctrl", cmd: "Ctrl", meta: "Win", ctrl: "Ctrl", control: "Ctrl", shift: "Shift", alt: "Alt", option: "Alt", enter: "Enter", return: "Enter", esc: "Esc", escape: "Esc", backspace: "Backspace", delete: "Delete", tab: "Tab", up: "↑", down: "↓", left: "←", right: "→", space: "Space" };
const MAC_ORDER = ["⌃", "⌥", "⇧", "⌘"];

type Nav = Pick<Navigator, "platform" | "userAgent"> & { userAgentData?: { platform?: string } };

/** The OS as the browser reports it: userAgentData's platform ("macOS"), else navigator.platform, else the user agent. */
export function platformName(nav: Nav | undefined = typeof navigator === "undefined" ? undefined : navigator): string {
  return nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || "";
}

/** True on macOS, an iPhone or an iPad (desktop app or browser): Command is the modifier, ⌘ the label. */
export const isMac = (nav?: Nav): boolean => /mac|iphone|ipad|^ios$/i.test(platformName(nav ?? (typeof navigator === "undefined" ? undefined : navigator)));

/**
 * A shortcut in the platform's own notation, never mixed: `keys("mod+shift+c")` → "⇧⌘C" on macOS,
 * "Ctrl+Shift+C" elsewhere. `mac` overrides the detection (tests, docs).
 */
export function keys(combo: string | null | undefined, mac = isMac()): string {
  if (!combo) return "";
  const parts = combo.split("+").map((k) => k.trim().toLowerCase()).filter(Boolean);
  const map = mac ? KEY_MAC : KEY_PC;
  const out = parts.map((k) => map[k] ?? (k.length === 1 ? k.toUpperCase() : k.charAt(0).toUpperCase() + k.slice(1)));
  if (!mac) return out.join("+");
  const mods = out.filter((k) => MAC_ORDER.includes(k)).sort((a, b) => MAC_ORDER.indexOf(a) - MAC_ORDER.indexOf(b));
  return mods.join("") + out.filter((k) => !MAC_ORDER.includes(k)).join("");
}

/**
 * "What is this, in words" for tabs, palette rows, breadcrumbs, link toasts and the agent's context chip:
 * `{title, code, hint}` where `hint` is the record kind ("Lot", "Cable run"). Built on `humanTitle`.
 */
export function recordTitle(type: string, row: Record<string, unknown> | null | undefined, ctx: TitleContext = {}): { title: string; code: string; hint: string } {
  const hint = kindWord(type).label;
  if (!row) return { title: untitled(type), code: "", hint };
  const code = codeOf(type, row);
  const title = humanTitle(type, row, ctx) || (code ? explainCode(code)?.short ?? code : "") || untitled(type);
  return { title, code: code && code !== title ? code : "", hint };
}

// ---------- notes ----------

const SIM_PREFIX = /^(?:sim(?:ulated)?)\b\s*(?:\(([^)]*)\)|([a-z0-9-]+\/[A-Za-z0-9-]+)|([a-z0-9][\w.-]*)(?=\s*:))?\s*[;:,-]?\s*/i;
const ISO_TS = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})\b/g;

// "Simulated build (is-manufacturing)": a sim's provenance line on the record it made (work orders, receipts).
const PROVENANCE = /^simulated [a-z][a-z ]*\(([a-z0-9][\w./-]*)\)\.?$/i;
/** "is-manufacturing" → "the manufacturing simulation"; unknown agents → "a simulation". */
function simByName(agent: string): string {
  const sc = scenarioInfo(agent) ?? scenarioInfo(`${agent}-sim`) ?? scenarioInfo(agent.replace(/-\d+$/, ""));
  if (!sc) return "a simulation";
  const name = /^(Omega|Orb|ExoDyne|Middle|Dodo|Isaac|EMS|P3|QR)\b/.test(sc.name) ? sc.name : sc.name.charAt(0).toLowerCase() + sc.name.slice(1);
  return `the ${name}${sc.run ? ` (run ${sc.run})` : ""}`;
}

/** True for notes a simulation or script wrote ("simulated (omega-demo/…); …", "sim omega-demo/…: …"), not a person. */
export function isProducerNote(note: string | null | undefined): boolean {
  if (typeof note !== "string" || !note.trim()) return false;
  return !!parseSimNote(note) || /^sim(ulated)?\b/i.test(note.trim());
}

const SIMULATED_TAIL = findRe(/\(simulated\)$/);

/**
 * A free-text note for people: producer prefixes and codes turned into words, the scenario pulled out
 * (`producer: true` → show it muted or behind More details). "" for nothing.
 *   "sim omega-demo/QRSIM-0001: QRS1-E280-6894-0001-00A1 consumed into P3-QRSIM-0001" → "Wiring harness for P3 #0001 used in P3 #0001"
 */
export function noteText(note: string | null | undefined): { text: string; producer: boolean; scenario?: string } {
  if (typeof note !== "string" || !note.trim()) return { text: "", producer: false };
  const raw = note.trim();
  const tidy = (t: string) => t.replace(/^(.+?) at \1 (station \d+)/i, "$1 at $2").replace(/\bconsumed into\b/g, "used in").replace(/ · (P3 #\d+)/g, " for $1");
  const sim = parseSimNote(raw);
  if (sim) return { text: tidy(dropSpaced(sim.short, SIMULATED_TAIL)), producer: true, scenario: sim.scenario };
  const by = raw.match(PROVENANCE);
  if (by) return { text: `Recorded by ${simByName(by[1])}`, producer: true, scenario: by[1] };
  if (/^sim/i.test(raw)) {
    const m = raw.match(SIM_PREFIX);
    const rest = raw.slice(m?.[0].length ?? 0).replace(ISO_TS, (ts) => dayTime(ts));
    const t = tidy(shortenCodes(rest));
    return { text: t ? t.charAt(0).toUpperCase() + t.slice(1) : "Written by a simulation", producer: true, scenario: m?.[1] || m?.[2] || m?.[3] || undefined };
  }
  return { text: raw, producer: false };
}

// ---------- structured values ----------

/**
 * A JSON value in a few words for a fact cell, never `JSON.stringify`: arrays → "3 entries", objects →
 * "4 details", long text cut at `max`. "" for empty. Pages put the full value behind MoreDetails.
 */
export function summarize(v: unknown, max = 80): string {
  if (v === null || v === undefined || v === "") return "";
  if (Array.isArray(v)) return v.length ? count(v.length, "entry", { pluralForm: "entries" }) : "";
  if (typeof v === "object") {
    const n = Object.keys(v as object).length;
    return n ? count(n, "detail") : "";
  }
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return num(v);
  const t = String(v).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

// ---------- place labels ----------

const TRAILING_CODE = /\(([A-Z0-9][A-Z0-9/_-]+)\)\s*$/;
const TRAILING_TAG = findRe(TRAILING_CODE);

/**
 * A location label or code as people say it. A label that ends in its code ("Simulated 20 ft container chassis
 * (power block) X04R1-SIM-TRK-CT-03 (pool truck) (X04R1-SIM-TRK-CT-03)") reads by the code ("Container truck 03");
 * yard bins, gates, sites and site slots too. Otherwise the label with codes shortened and sim tags dropped.
 */
export function placeLabel(label: string | null | undefined): string {
  if (typeof label !== "string" || !label.trim()) return "";
  const t = label.trim();
  const code = t.match(TRAILING_CODE)?.[1] ?? (/^[A-Z0-9][A-Z0-9/_-]+$/.test(t) ? t : null);
  if (code) {
    const c = explainCode(code);
    if (c && c.kind !== "uuid" && c.kind !== "other") return c.short.replace(/ \(sim\)$/, "");
  }
  return displayName(shortenCodes(dropSpaced(t, TRAILING_TAG)).replace(/^Simulated\s+/i, "").replace(/^./, (ch) => ch.toUpperCase()));
}

// ---------- sites, EMS ids, units, links, machines (lifted from pages/home/words.ts) ----------

type SiteRow = { name?: string | null; code?: string | null };

/**
 * A site in words: its name without the sim tail; a bare "Simulated deployment (mideast-deployment-sim/X04R1)"
 * as the simulation's site ("Middle East deployment site"); with no name, its code explained.
 */
export function siteName(site: SiteRow | null | undefined): string {
  if (!site) return "";
  const name = (site.name ?? "").trim();
  if (name) {
    const slug = /^simulated\b/i.test(name) ? nameScenario(name) : null;
    const sc = slug ? scenarioInfo(slug) : null;
    if (sc) return `${sc.name.replace(/\s+simulation$/i, "")} site`;
    return displayName(name) || name;
  }
  const c = site.code ? explainCode(site.code) : null;
  return c && c.kind !== "uuid" ? c.short.replace(/ \(sim\)$/, "") : (site.code ?? "");
}

/** A site EMS id in words: the Omega Star site that names it ("Austin Nucleus EMS"), else what the id says, else "an unnamed site EMS". */
export function emsSiteName(emsSiteId: string, sites: readonly (SiteRow & { ems_site_id?: string | null })[] = []): string {
  const own = sites.find((s) => s.ems_site_id === emsSiteId);
  if (own) return `${siteName(own)} EMS`;
  if (emsSiteId === "site-exodyne-local") return "the local ExoDyne site EMS";
  const m = emsSiteId.match(/^SIM-EMU-(.+?)(?:-main)?$/i) ?? emsSiteId.match(/^sim-(.+)$/i);
  if (m) {
    const info = scenarioInfo(`${m[1]}-sim`) ?? scenarioInfo(m[1]);
    return info ? `${info.name.replace(/ simulation$/i, "")} EMS (simulated)` : "a simulated site EMS";
  }
  return "an unnamed site EMS";
}

/**
 * The run a P3 serial belongs to, in words, named after the run (not where the unit is now): LIVE2 →
 * "Live demo 2", P3-QRSIM / QRS1 → "QR rehearsal", …-QR-P3 → "QR bench", X04R1 → "Middle East", CWT… →
 * "ChangeWatch test", any other run prefix → "Run NEB1". "" for a serial with no run (or not a serial).
 */
export function unitSeries(serialNo: string | null | undefined): string {
  const info = serialNo ? explainCode(serialNo.trim()) : null;
  if (info?.kind !== "serial") return "";
  const s = serialNo!.trim().toUpperCase();
  const run = info.run ?? "";
  if (/QRSIM/.test(s)) return "QR rehearsal";
  if (/(^|-)QR-P3-/.test(s)) return "QR bench";
  const live = run.match(/^LIVE(\d*)$/);
  if (live) return live[1] ? `Live demo ${Number(live[1])}` : "Live demo";
  if (run === "X04R1") return "Middle East";
  if (/^CWT\d+$/.test(run)) return "ChangeWatch test";
  return run ? `Run ${run}` : "";
}

/**
 * "P3 #0094" from a serial number; the number itself when it isn't one we mint. `distinct: true` adds the run
 * after a " · " (scheme v4, mirrored by the server's canonical words): "LIVE3-P3-SIM-0001" → "P3 #0001 · Live
 * demo 3", "P3-QRSIM-0001" → "P3 #0001 · QR rehearsal", "X04R1-QR-P3-0001" → "P3 #0001 · QR bench",
 * "X04R1-P3-SIM-0001" → "P3 #0001 · Middle East"; sub-assemblies too ("Black box · P3 #0001 · Live demo 2").
 * Use it wherever units of different runs share a view; `distinctUnitNames` adds the run only on a collision.
 */
export function unitName(serialNo: string | null | undefined, opts: { distinct?: boolean } = {}): string {
  if (!serialNo) return "";
  const info = explainCode(serialNo);
  if (info?.kind !== "serial") return serialNo;
  if (!opts.distinct) return info.short;
  const tag = unitSeries(serialNo);
  return tag ? `${info.short} · ${tag}` : info.short;
}

/**
 * Names for a set of serials shown together (tabs, a feed, a table): "P3 #0094" where the short name is
 * unique in the set, "P3 #0001 · Live demo 2" where two serials would both read "P3 #0001". Keyed by serial.
 */
export function distinctUnitNames(serials: readonly (string | null | undefined)[]): Map<string, string> {
  const uniq = [...new Set(serials.filter((s): s is string => !!s && !!s.trim()))];
  const byShort = new Map<string, string[]>();
  for (const s of uniq) byShort.set(unitName(s), [...(byShort.get(unitName(s)) ?? []), s]);
  const out = new Map<string, string>();
  for (const [short, group] of byShort) {
    if (group.length < 2) {
      out.set(group[0], short);
      continue;
    }
    const names = group.map((s) => unitName(s, { distinct: true }));
    // Two serials of one series ("P3-QRSIM-0001" and "QRS1-P3-QRSIM-0001") keep their raw code as the tiebreak.
    group.forEach((s, i) => out.set(s, names.filter((n) => n === names[i]).length > 1 ? `${names[i]} (${s})` : names[i]));
  }
  return out;
}

/** A link's place in words: "Omega Star", "Exowatt app", "GitHub", "Exowatt site" or "External site" (the host goes in the tooltip). */
export function appWhere(url: string): string {
  try {
    const host = new URL(url).host;
    if (/^omegastar\.exowatt\.com$/.test(host)) return "Omega Star";
    if (/\.apps\.exowatt\.com$/.test(host)) return "Exowatt app";
    if (/(^|\.)github\.com$/.test(host)) return "GitHub";
    if (/\.exowatt\.com$/.test(host)) return "Exowatt site";
    return "External site";
  } catch {
    return "Link";
  }
}

/** `d.split(/\s*[(;,]|\.\s|\s[-–—]\s/)[0]` in linear time: `d` up to its first "(", ";", ",", ". " or " – ". */
function firstClause(d: string): string {
  let mark = d.search(/[(;,]/);
  if (mark >= 0) mark = d.slice(0, mark).trimEnd().length;
  const cut = [mark, d.search(/\.\s/), d.search(/\s[-–—]\s/)].filter((i) => i >= 0);
  return cut.length ? d.slice(0, Math.min(...cut)) : d;
}

/** A machine in a few words: its description's first clause ("Unitree Go2 Pro robot dog"), else its name. */
export function machineLabel(m: { name: string; description?: string | null }): string {
  const d = (m.description ?? "").trim();
  // (v4) One name per robot: a Go2 is "Go2 robot dog" here, in vehicle codes and in scenes.
  if (/\bgo2\b/i.test(`${m.name} ${d}`)) return "Go2 robot dog";
  if (!d) return m.name;
  const first = firstClause(d).trim().replace(/\.$/, "");
  return first.length >= 3 && first.length <= 60 ? first : m.name;
}

/** The unit a code is for, in words: a lot, case, component or work order code → "P3 #0094"; "" when it names no unit. */
export function unitOf(code: string | null | undefined): string {
  const c = explainCode(code);
  if (!c?.unit) return "";
  return `P3 #${c.unit}`;
}
