// Words for the records whose pages this folder builds (site, fault, NCR, document, person, cable run):
// titles without codes or "(sim)" tails, a producer's description split from its scenario and caveat,
// document titles and kinds in words, and what a document body is (markdown, JSON, CSV, text).

import { day, explainCode, scenarioInfo, shortenCodes } from "../../../ui/human";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// ---------- names ----------

/** "(sim)", "(simulated)", "(simulated site prep)", "(simulated, sha256:…)" at the end: the Simulated badge says it once. */
const SIM_TAIL = /\((?:sim|simulated)\b[^()]*\)\s*$/i;
export const noSimTail = (s: string) => str(s).replace(SIM_TAIL, "").trim(); // the trim drops the spaces before the tail

/**
 * A site's name for its title: "Simulated deployment (mideast-deployment-sim/X04R1)" → "Middle East deployment site",
 * "Austin Lighthouse - Nucleus (sim)" → "Austin Lighthouse – Nucleus", "Omega live demo site (sim)" → "Omega Star live demo site".
 */
export function siteTitle(name: string | null | undefined): string {
  const n = str(name);
  const slug = /^Simulated (?:deployment|site)\s*\(([^)]+)\)$/i.exec(n)?.[1];
  const sc = slug ? scenarioInfo(slug) : null;
  if (sc) return sc.name.replace(/\s+simulation$/i, "") + " site";
  return noSimTail(n).replace(/^Omega live\b/, "Omega Star live").replace(/\s-\s/g, " – ");
}

// ---------- producer descriptions ----------

export interface SplitText {
  /** What happened, in the producer's words. */
  body: string;
  /** The simulation the text named ("site-prep-sim/X04R1"), moved to the Simulated badge. */
  scenario: string | null;
  /** "Planning estimate; criteria are assumptions pending civil/geotech.": a muted caveat line. */
  caveat: string | null;
}

const SCENARIO = /(?:^|\s)Scenario:?\s+([a-z0-9]+(?:-[a-z0-9]+)+(?:\/[A-Za-z0-9-]+)?)\.?(?=\s|$)/;
const CAVEAT = /(?:^|\s)((?:Planning estimate|Illustrative|Not a released|Not a real|Modeled|Desk-screened)\b[\s\S]*)$/i;

/** Split a fault's / NCR's description into what happened, the scenario it names and its trailing caveat. */
export function splitDescription(text: string | null | undefined): SplitText {
  let body = str(text);
  const s = SCENARIO.exec(body);
  if (s) body = (body.slice(0, s.index) + " " + body.slice(s.index + s[0].length)).replace(/\s{2,}/g, " ").trim();
  const c = CAVEAT.exec(body);
  const caveat = c && c.index > 0 ? c[1].trim() : null;
  if (caveat) body = body.slice(0, c!.index).trim();
  return { body, scenario: s?.[1] ?? null, caveat };
}

// ---------- documents ----------

export interface DocMeta {
  title?: unknown;
  kind?: unknown;
  schema?: unknown;
  entity_type?: unknown;
}

/** A document's family on a site page, in the order they list. */
export const DOC_GROUPS = ["Site prep", "Site survey", "Plans and schedules", "Simulation runs", "Scene evidence", "Shipping papers", "Build reports", "Other"] as const;
export type DocGroup = (typeof DOC_GROUPS)[number];

const GROUP_BY_KIND: Record<string, DocGroup> = {
  "survey-video": "Site survey", "survey-artifact": "Site survey", "simulation-run": "Simulation runs", "scene-evidence": "Scene evidence", bol: "Shipping papers",
};
const GROUP_BY_TITLE: [RegExp, DocGroup][] = [
  [/^Site prep\b/i, "Site prep"], [/recorded simulation survey|\bsurvey\b.*\.(json|csv|mp4)/i, "Site survey"], [/@\d+\s|cable[- ]schedule|logistics[- ]plan/i, "Plans and schedules"],
  [/\bmanifest\b|bill of lading|\bBOL\b/i, "Shipping papers"], [/build run report|run log/i, "Build reports"], [/^Sim \d+\s·/i, "Simulation runs"], [/^ExoDyne scenes\b/i, "Scene evidence"],
];

/** Which group a document lists under (its `kind` when set, else its title's pattern). */
export function docGroup(d: DocMeta): DocGroup {
  const k = GROUP_BY_KIND[str(d.kind)];
  if (k) return k;
  const t = str(d.title);
  return GROUP_BY_TITLE.find(([re]) => re.test(t))?.[1] ?? "Other";
}

const KIND_WORD: Record<string, string> = {
  "survey-video": "Survey video", "survey-artifact": "Survey file", "simulation-run": "Simulation run", "scene-evidence": "Scene evidence", bol: "Bill of lading",
};
const KIND_BY_TITLE: [RegExp, string][] = [
  [/build run report/i, "Run log"], [/cable[- ]schedule/i, "Cable schedule"], [/logistics[- ]plan/i, "Logistics plan"], [/\bmanifest\b/i, "Shipping manifest"],
  [/^Site prep report\b/i, "Site prep report"], [/^Site prep summary\b/i, "Site prep summary"], [/^Site prep block\b/i, "Block grading estimate"], [/^Site prep\b/i, "Site prep drawing"],
];

/** The document's kind in words ("Run log", "Cable schedule", "Survey video"), or "" when nothing says. */
export function docKindWord(d: DocMeta): string {
  const k = str(d.kind);
  if (KIND_WORD[k]) return KIND_WORD[k];
  const t = str(d.title);
  const hit = KIND_BY_TITLE.find(([re]) => re.test(t))?.[1];
  return hit ?? (k ? cap(k.replace(/[-_]/g, " ")) : "");
}

const HASH = /\b(?:sha256:|rev [0-9a-f]{8,})/i;
const TRAIL_CODE = /\((?:[A-Z0-9]+-){2,}[A-Z0-9]+(?:T\d+Z)?\)\s*$/;

/**
 * `s.replace(/\s*\((?:[^()]*\b(?:sha256:|rev [0-9a-f]{8,})[^()]*)\)/gi, "")` in linear time: each "(…)" with no
 * parens inside that holds a hash or a "rev <hex>" goes, with the spaces before it.
 */
function noHashes(s: string): string {
  let out = "";
  let at = 0;
  for (let open = s.indexOf("("); open >= 0; ) {
    let end = open + 1;
    while (end < s.length && s[end] !== "(" && s[end] !== ")") end++;
    if (end === s.length) break;
    if (s[end] === ")" && HASH.test(s.slice(open + 1, end))) {
      out += s.slice(at, open).trimEnd();
      at = end + 1;
      open = s.indexOf("(", at);
    } else open = s[end] === "(" ? end : s.indexOf("(", end + 1);
  }
  return out + s.slice(at);
}

/** `s.replace(/\s*<TRAIL_CODE>/, "")`: a trailing run-id code and the spaces before it dropped. */
function noTrailCode(s: string): string {
  const m = TRAIL_CODE.exec(s);
  return m ? s.slice(0, m.index).trimEnd() : s;
}
/** "p3-cable-schedule@1 X04R1-SITE-SIM-MIDEAST-01" → "Cable schedule". */
const SCHEMA_TITLE = /^(?:p3-)?([a-z][a-z0-9-]+)@\d+\b.*$/i;
/** "X04R1 recorded simulation survey: bundle/artifacts/robot-0/video.mp4" → "Robot 0 video (MP4)". */
const SURVEY_LEAD = /^\S+\s+recorded simulation survey:/i;
const LINE_BREAK = /[\n\r\u2028\u2029]/;

/** The file a survey title names, like `/^\S+\s+recorded simulation survey:\s*(.+)$/i` (group 1) in linear time. */
function surveyFile(t: string): string | null {
  const lead = SURVEY_LEAD.exec(t);
  if (!lead) return null;
  const rest = t.slice(lead[0].length);
  const text = rest.trimStart();
  if (text) return LINE_BREAK.test(text) ? null : text;
  const last = rest.slice(-1); // all spaces: `.+` takes the last one unless it is a line break
  return last && !LINE_BREAK.test(last) ? last : null;
}

/** `t.replace(/\s*\[scenario [^\]]*\]\s*$/i, "")` in linear time: a closing "[scenario …]" and the spaces before it. */
function noScenarioTail(t: string): string {
  const e = t.trimEnd();
  const close = e.length - 1;
  if (e[close] !== "]") return t;
  SCENARIO_OPEN.lastIndex = e.lastIndexOf("]", close - 1) + 1;
  const open = SCENARIO_OPEN.exec(e);
  return open && open.index < close ? t.slice(0, open.index).trimEnd() : t;
}
const SCENARIO_OPEN = /\[scenario /gi;

/** `/^(\S*BOL\S*)\s+manifest$/i` (group 1) in linear time: a first word holding "BOL", then only "manifest". */
function bolManifest(t: string): string | null {
  const space = t.search(/\s/);
  const word = space < 0 ? "" : t.slice(0, space);
  return /bol/i.test(word) && /^\s+manifest$/i.test(t.slice(space)) ? word : null;
}

/** "bundle/artifacts/robot-0/video.mp4" → "Robot 0 video (MP4)"; "receipt.json" → "Receipt (JSON)". */
export function pathWords(path: string): string {
  const parts = path.split("/").filter((p) => p && p !== "bundle" && p !== "artifacts");
  const file = parts.pop() ?? path;
  const [stem, ext] = [file.replace(/\.[a-z0-9]+$/i, ""), /\.([a-z0-9]+)$/i.exec(file)?.[1]];
  const owner = parts.map((p) => p.replace(/^robot-(\d+)$/i, "Robot $1").replace(/^raw$/i, "Raw")).join(" ");
  const what = stem.replace(/^p3-/, "P3 ").replace(/[-_]/g, " ");
  const words = owner ? `${owner} ${what.toLowerCase()}` : cap(what);
  return ext ? `${words} (${ext.toUpperCase()})` : words;
}

/**
 * A document's title for people: no hashes, run ids or trailing site codes, codes in words.
 * "Simulated build run report X04R1-P3-SIM-0020" → "Build run report · P3 #0020";
 * "X04R1-SIM-BOL-LV0023 manifest (simulated)" → "Shipping manifest · LV0023";
 * "Site prep Orb render: graded pads (…, rev 60a6…)" → "Site prep Orb render: graded pads". `about` drops a repeated site name.
 */
export function docTitle(raw: unknown, about?: string | null): string {
  let t = noTrailCode(noHashes(str(raw)));
  t = noScenarioTail(noSimTail(t));
  const schema = SCHEMA_TITLE.exec(t);
  if (schema) return cap(schema[1].replace(/-/g, " "));
  const survey = surveyFile(t);
  if (survey) return pathWords(survey);
  const run = /^(?:Simulated\s+)?build run report\s+(\S+)$/i.exec(t);
  if (run) return `Build run report · ${shortUnit(run[1])}`;
  const bol = bolManifest(t);
  if (bol) return `Shipping manifest · ${bolRef(bol)}`;
  if (about) t = t.replace(new RegExp(`:\\s*${escapeRe(about)}$`, "i"), "").replace(/\.json$/i, "");
  return shortenCodes(t.replace(/^(Site prep \w+)\.json\b/i, "$1"));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "X04R1-P3-SIM-0020" → "P3 #0020" (the kit's serial words, without the run). */
const shortUnit = (code: string) => (explainCode(code)?.short ?? code).split(" · ")[0];
/** "X04R1-SIM-BOL-LV0023" → "LV0023"; "SIM-BOL-X04R1-P3-SIM-0006" → "P3 #0006". */
function bolRef(code: string): string {
  const unit = /P3-(?:SIM-)?(\d{4})$/.exec(code); // the optional run lead before "P3-" never changed the match
  if (unit) return `P3 #${unit[1]}`;
  return /-([A-Z]+\d+)$/.exec(code)?.[1] ?? code;
}

// ---------- document bodies ----------

export type BodyKind = "empty" | "json" | "csv" | "markdown" | "text";

const MD = [/^#{1,6}\s/m, /^\s*[-*+]\s+\S/m, /^\s*\d+\.\s+\S/m, /^\|.+\|\s*$/m, /\*\*[^*]+\*\*/, /^>\s/m, /\[[^\]]+\]\([^)]+\)/, /^```/m];

/** What a body is, from its content (and the file's content type when known). */
export function bodyKind(body: string | null | undefined, contentType?: string | null): BodyKind {
  const b = str(body);
  if (!b) return "empty";
  const ct = str(contentType).toLowerCase();
  if ((b.startsWith("{") || b.startsWith("[")) && parseJson(b) !== undefined) return "json";
  if (ct.includes("csv") || looksCsv(b)) return "csv";
  if (ct.includes("markdown") || MD.filter((re) => re.test(b)).length >= 2 || /^#{1,3}\s/.test(b)) return "markdown";
  return "text";
}

export function parseJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

/** Two or more lines with the same comma count (≥ 1) and a header that reads like column names. */
function looksCsv(b: string): boolean {
  const lines = b.split(/\r?\n/).filter((l) => l.trim()).slice(0, 6);
  if (lines.length < 2) return false;
  const n = splitCsvLine(lines[0]).length;
  return n >= 2 && lines.every((l) => splitCsvLine(l).length === n) && /^[A-Za-z_"]/.test(lines[0]);
}

/** One CSV line into cells (double-quoted cells may hold commas and "" quotes). */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q && ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i++;
    } else if (ch === '"') q = !q;
    else if (ch === "," && !q) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

/** A CSV body as a header and the first `max` rows (and how many rows there are in all). */
export function parseCsv(body: string, max = 50): { head: string[]; rows: string[][]; total: number } {
  const lines = body.split(/\r?\n/).filter((l) => l.trim());
  const [head = "", ...rest] = lines;
  return { head: splitCsvLine(head), rows: rest.slice(0, max).map(splitCsvLine), total: rest.length };
}

// ---------- sites ----------

const POSITION = /^B(\d+)-R(\d+)-C(\d+)$/i;

/** "B00-R0-C1" → "Block 00 · Row 0 · Unit 1" (other codes come back as they are). */
export function positionWords(code: string | null | undefined): string {
  const m = POSITION.exec(str(code));
  return m ? `Block ${m[1]} · Row ${m[2]} · Unit ${m[3]}` : str(code);
}

/** Sort positions by block, row, then column, numerically; other codes after them, by code. */
export function comparePositions(a: string | null | undefined, b: string | null | undefined): number {
  const pa = POSITION.exec(str(a));
  const pb = POSITION.exec(str(b));
  if (pa && pb) return Number(pa[1]) - Number(pb[1]) || Number(pa[2]) - Number(pb[2]) || Number(pa[3]) - Number(pb[3]);
  if (pa || pb) return pa ? -1 : 1;
  return str(a).localeCompare(str(b));
}

export interface SiteCounts {
  status: string;
  simulated: boolean;
  /** The simulation's slug ("site-prep-sim/X04R1"), when it names one. */
  scenario: string | null;
  /** Unit positions on the plan (0: unknown). */
  positions: number;
  installed: number;
  commissioned: number;
  openFaults: number;
}

const LEAD: Record<string, [real: string, sim: string]> = {
  planned: ["Planned site", "Simulated candidate site"],
  constructing: ["Under construction", "Simulated build-out"],
  commissioning: ["Built; units being commissioned", "Simulated site in commissioning"],
  operating: ["Operating", "Simulated operating site"],
  decommissioned: ["Shut down for good", "Simulated site, shut down"],
};

/** A site-prep simulation calls its faults "findings". */
export const isSitePrep = (slug: string | null) => /^(?:p3-)?site-prep/.test(slug ?? "");

/** "6 of 6 P3 units installed and commissioned", "6 units installed, 4 commissioned", "nothing installed". */
export function unitsLine(c: Pick<SiteCounts, "positions" | "installed" | "commissioned">): string {
  if (!c.installed) return "nothing installed";
  const of = unitsOf(c.installed, c.positions);
  if (c.commissioned >= c.installed) return `${of} installed and commissioned`;
  return `${of} installed, ${c.commissioned ? `${c.commissioned} commissioned` : "none commissioned yet"}`;
}

/** "6 of 6 P3 units" against the plan's positions, else "12 P3 units". */
const unitsOf = (n: number, positions: number) => (positions >= n ? `${n} of ${positions} P3 units` : `${n} P3 ${n === 1 ? "unit" : "units"}`);

/**
 * One sentence on where a site stands, from its counts:
 * "Simulated build-out: 6 of 6 P3 units installed and commissioned, no open faults."
 * "Candidate parcel being assessed by the site prep simulation: 3 open findings, nothing installed."
 */
export function siteLede(c: SiteCounts): string {
  const prep = c.simulated && isSitePrep(c.scenario);
  // A "planned" site with units already in its slots says so, so the pill and the counts don't contradict.
  const ahead = c.status === "planned" && c.installed > 0;
  const lead = prep
    ? "Candidate parcel being assessed by the site prep simulation"
    : ahead
      ? `${c.simulated ? "Simulated site still" : "Still"} marked planned`
      : (LEAD[c.status] ?? ["Site", "Simulated site"])[c.simulated ? 1 : 0];
  const noun = prep ? "finding" : "fault";
  const faults = c.openFaults ? `${c.openFaults} open ${c.openFaults === 1 ? noun : `${noun}s`}` : `no open ${noun}s`;
  const units = unitsLine(c);
  return `${lead}: ${prep ? `${faults}, ${units}` : `${units}, ${faults}`}.`;
}

// ---------- dates ----------

/** "Oct 15" this year, "Oct 15, 2025" otherwise ("" for none): the kit's `day` without this year. */
export function shortDay(ts: string | number | Date | null | undefined, now = Date.now()): string {
  const d = day(ts);
  return d.replace(new RegExp(`, ${new Date(now).getFullYear()}$`), "");
}

/** "Block 00 · Row 0 · Unit 1" with each word held to its number, so a narrow cell wraps only at the dots. */
export const nbspPosition = (s: string) => s.replace(/\b(Block|Row|Unit) (\w+)/g, "$1\u00a0$2");
