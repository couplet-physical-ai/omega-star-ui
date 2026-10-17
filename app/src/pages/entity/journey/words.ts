// The journey in people's words: unit names, places, sites and slots, who did it, stage labels, step
// names and times. Pure functions over the server's strings; the kit (ui/human) does the decoding.

import { displayZone } from "../../../omega/replay/clock";
import {
  agentName, cellTime, cleanLabel, day, displayName, explainCode, humanTitle, looksLikeCode, personName, shortenCodes, siteName as kitSiteName, statusWord, stepLabel, stepParts, when, workerName, type ActorInput,
} from "../../../ui/human";

// A simulation's clock is UTC (its notes say "…Z"); a real unit's times read in the viewer's zone.
let utcBasis = false;
/** The page sets this once per journey, before its children format any time. */
export function setSimClock(on: boolean) {
  utcBasis = on;
}
const zone = () => (utcBasis ? "UTC" : displayZone());

// ---------- units ----------

/** "X04R1-P3-SIM-0001" → "P3 #0001"; a code the kit doesn't know stays the part's name + code. */
export function unitTitle(serialNo: string, partName?: string | null): string {
  const t = humanTitle("serial", { serial_no: serialNo });
  if (t && t !== serialNo) return t;
  const name = displayName(partName ?? "");
  return name ? `${name} ${serialNo}` : serialNo;
}

/** A sub-unit as it reads inside its P3's page: "TESS sub-assembly", "Black box", "Lens panel 2". */
export function subName(code: string | null | undefined, partName?: string | null): string {
  if (!code) return displayName(partName ?? "");
  const s = explainCode(code)?.short;
  if (s) return s.replace(/ · P3 #\d+$/, "").replace(/^P3 #\d+$/, "the P3");
  return displayName(partName ?? "") || code;
}

const ROLE: Record<string, string> = { p3: "P3", black_box: "Black box", lens_panel: "Lens panel", subassembly: "Sub-assembly" };
export const roleWord = (role: string) => ROLE[role] ?? cleanLabel(role.replace(/_/g, " "));

// ---------- who ----------

/** "Puranjay Prashanth via is-manufacturing-sim" → the agent for the person; "tech_a" → Technician A. */
export function actorOf(by: string | null | undefined): ActorInput | null {
  const s = by?.trim();
  if (!s) return null;
  const via = s.match(/^(.+?) via (.+)$/);
  if (via) return { kind: "agent", name: via[2].trim(), onBehalfOf: via[1].trim() };
  if (s.includes("@")) return { kind: "person", name: s };
  const w = workerName(s);
  if (w !== s) return { kind: s === "line" || s === "conveyor" ? "agent" : "person", name: w };
  if (SLUG.test(s)) return { kind: "agent", name: s };
  return { kind: "person", name: s };
}

/** A sim crew member's or worker's name: "tech_c" → "Technician C"; role tags dropped. */
export const workerText = (name: string | null | undefined) =>
  workerName(name ?? "").replace(/\s*\((robot|vehicle|equipment|technician|operator|person)\)$/i, "");

const SLUG = /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/;
/** A part's name without the producer's "(sim)" tag (the page's Simulated badge says it once). */
export const partText = (name: string | null | undefined) => (name ?? "").replace(/\s*\((sim|simulated)\)\s*$/i, "");
/** A worker, person or agent in words: "tech_c" → "Technician C", "p3-qr-sim" → the simulation's name. */
export function nameText(name: string | null | undefined): string {
  const n = name?.trim() ?? "";
  if (!n) return "";
  const w = workerText(n);
  if (w !== n) return w;
  return SLUG.test(n) ? agentName(n) : personName(n);
}

/** Who did a step: its crew, else the worker the sim names (the person who ran it goes to the tooltip). */
export function stepWho(s: { crew?: { name: string }[] | null; actor?: string | null; performed_by?: string | null }): { text: string; title?: string } {
  if (s.crew?.length) return { text: s.crew.map((c) => workerText(c.name)).join(", ") };
  const person = s.performed_by && !/-sim(-\d+)?$/.test(s.performed_by) ? personName(s.performed_by) : "";
  if (s.actor && workerName(s.actor) !== s.actor) return { text: workerName(s.actor), title: person ? `For ${person}` : undefined };
  if (s.actor && s.actor !== s.performed_by) return { text: workerText(s.actor), title: person ? `For ${person}` : undefined };
  return { text: person || nameText(s.performed_by) };
}

// ---------- places ----------

export interface Place {
  /** In words: "Middle East 01 site laydown yard", "Shipping station", "Outbound flatbed". */
  name: string;
  /** The location's own code, for a chip or tooltip. */
  code?: string;
  /** The site code named in it, if any. */
  site?: string;
}

const SIM_TAG = /\s*\((?:[^()]*,\s*)?(?:sim|simulated)(?:[,\s][^()]*)?\)/gi;
const tidy = (s: string) => s.replace(/\s*\(sim\)/g, "").replace(/\s{2,}/g, " ").replace(/\s+([,.])/g, "$1").trim();

const isSiteCode = (t: string) => explainCode(t)?.kind === "site";

/** The site code inside a location name ("X04R1-SITE-SIM-MIDEAST-01 yard lane 2" → X04R1-SITE-SIM-MIDEAST-01). */
export function siteCodeIn(text: string | null | undefined): string | undefined {
  if (!text) return undefined;
  return text.split(/[\s/(),]+/).find((t) => t && looksLikeCode(t) && isSiteCode(t));
}

/** A slot or Hive position in words: "B00-R0-C0" → "Block 0, row 0, spot 0", "P3-QR-06" → "Slot 6". */
export const slotWords = (code: string | null | undefined) => {
  const leaf = code?.split("/").pop();
  return leaf ? (explainCode(leaf)?.short ?? leaf) : "";
};

/**
 * A location as the server writes it, in words: codes become names, producer tags go, the location's own
 * code (the trailing "(CODE)") is kept apart. "site/slot" codes read "Middle East 01 site · Block 0, row 0, spot 0".
 */
export function place(text: string | null | undefined): Place | null {
  let t = text?.trim();
  if (!t) return null;
  let code: string | undefined;
  const tail = t.match(/\s*\(([A-Za-z0-9][A-Za-z0-9/_.:-]*)\)$/);
  if (tail && looksLikeCode(tail[1])) {
    code = tail[1];
    t = t.slice(0, tail.index).trim();
  }
  const site = siteCodeIn(t) ?? siteCodeIn(code);
  if (!t && code) return { name: explainCode(code)?.short ?? code, code, site };
  if (!/\s/.test(t) && looksLikeCode(t)) {
    const [a, b] = t.split("/");
    if (b && isSiteCode(a)) return { name: `${siteWords(a)} · ${slotWords(b)}`, code: t, site: a };
    const info = explainCode(t);
    return { name: tidy(info?.short ?? t), code: code ?? t, site };
  }
  const lead = t.split(" ")[0];
  if (lead !== t && isSiteCode(lead)) {
    const rest = tidy(shortenCodes(t.slice(lead.length).replace(SIM_TAG, "")));
    return { name: rest ? `${siteWords(lead)} · ${rest}` : siteWords(lead), code, site: lead };
  }
  let name = t.replace(SIM_TAG, "");
  if (code) name = name.replace(new RegExp(`\\s*\\b${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), "");
  return { name: tidy(shortenCodes(name)) || code || t, code, site };
}

/** Just the words of a place ("" for none). */
export const placeName = (text: string | null | undefined) => place(text)?.name ?? "";

/** A site by its code (and name when the record has one): "Middle East 01 site", "Austin Lighthouse - Nucleus". */
export function siteWords(code: string | null | undefined, name?: string | null): string {
  const n = displayName(name ?? "");
  // The kit's one site name when the journey has a real name; a producer's tag ("Simulated deployment (Mideast)") reads by its code.
  if (n && !/\([a-z0-9-]+\)$/i.test(n) && !/^simulated deployment\b/i.test(n)) return kitSiteName({ name: name ?? "", code: code ?? null });
  const s = code ? explainCode(code) : null;
  if (s?.kind === "site") return s.short.replace(/ \(sim\)$/, "");
  return n || code || "";
}

// ---------- stages ----------

const STAGE: Record<string, string> = {
  received: "Parts in", subassemblies: "Sub-assemblies", black_box: "Black box", final_assembly: "Final assembly", shipped: "Shipped",
  in_transit: "In transit", in_deployment: "On site", installed: "Installed", commissioning: "Commissioned", operating: "Operating",
  built: "Built", fitted: "Fitted",
};
export const stageLabel = (key: string, fallback?: string) => STAGE[key] ?? fallback ?? key;

// ---------- steps ----------

/** Seconds as people read them: 0 → "<1 s", 44.686 → "45 s", 326 → "5 min 27 s". */
export function took(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return "";
  if (s < 1) return "<1 s";
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${Math.round(s % 60) ? ` ${Math.round(s % 60)} s` : ""}`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${Math.floor(h / 24)} d${h % 24 ? ` ${h % 24} h` : ""}`;
}

// ---------- times ----------

const ms = (ts: string | null | undefined) => (ts ? Date.parse(ts) : NaN);

/** True when a time is more than a minute ahead of now (a simulation's clock). */
export const ahead = (ts: string | null | undefined, now = Date.now()) => ms(ts) > now + 60_000;

/** A cell time in the viewer's zone: "Nov 2, 13:00"; the year when it isn't this year. */
export const cell = (ts: string | null | undefined) => (ts ? cellTime(ts, { zone: zone() }) : "");
/** "Nov 2, 2026". */
export const dayText = (ts: string | null | undefined) => (ts ? day(ts, zone()) : "");
/** "Nov 2" this year, "Nov 2, 2025" otherwise. */
export function shortDay(ts: string | null | undefined, now = Date.now()): string {
  const t = ms(ts);
  if (!Number.isFinite(t)) return "";
  const z = zone();
  const year = (x: number) => new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: z }).format(x);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(year(t) === year(now) ? {} : { year: "numeric" }), timeZone: z }).format(t);
}
/** "13:05" in the viewer's zone. */
export function clockText(ts: string | null | undefined): string {
  const t = ms(ts);
  if (!Number.isFinite(t)) return "";
  return new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: zone() }).format(t);
}
/** The full moment for a tooltip: "Mon, Nov 2, 2026, 13:00 UTC". */
export const fullTime = (ts: string | null | undefined) => (ts ? when(ts, { zone: zone() }).abs : "");
/** The viewer's zone as a short name ("CDT", "UTC"). */
export function zoneName(at = Date.now()): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZoneName: "short", timeZone: zone() }).formatToParts(at);
  return p.find((x) => x.type === "timeZoneName")?.value ?? "";
}
/** A day key for grouping in the viewer's zone. */
export function dayKey(ts: string | null | undefined): string {
  const t = ms(ts);
  if (!Number.isFinite(t)) return "";
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: zone() }).format(t);
}

/**
 * The "at <ISO>" a sim note ends with ("sim …:0061 at 2026-11-02T13:04:33.130Z", "SIM-BOL-… at 2026-11-23T05:00:00Z").
 * Only a trailing one: a log line quoting another event's time mid-sentence doesn't date the change.
 */
export function noteTime(note: string | null | undefined): string | null {
  const m = note?.trim().match(/ at (\d{4}-\d{2}-\d{2}T[0-9:.]+(?:Z|[+-]\d{2}:?\d{2}))[.)\]]*$/);
  return m && Number.isFinite(Date.parse(m[1])) ? m[1] : null;
}

/** Plain list: "A, B and C". */
export function listText(items: readonly string[]): string {
  const xs = items.filter(Boolean);
  if (xs.length <= 1) return xs[0] ?? "";
  return `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;
}

/** A commissioning check's title without the producer's "SIM:" prefix, "SIM " words and "(simulated …)" tags. */
export const checkTitle = (title: string | null | undefined, code?: string | null) =>
  cleanLabel((title ?? "").replace(/^SIM:\s*/i, "").replace(/\bSIM\s+/g, "")).replace(/^./, (c) => c.toUpperCase()) || (code ?? "");

/** Station steps as what was done there (the kit names the station): "Receiving", "RFID tagging", "Put-away". */
const STATION_STEP: Record<string, string> = {
  inbound: "Receiving", rfid: "RFID tagging", putaway: "Put-away", subassembly: "Sub-assembly", blackbox: "Black box assembly",
  p3: "Final assembly", ship: "Shipping prep", eol: "End-of-line test", test: "Testing",
};

/** A step's name in its unit's list: "Receiving", "Step 2 of 5", "P3 quality check". */
export function stepTitle(code: string, total?: number): string {
  const p = stepParts(code);
  if (p.type === "station") return STATION_STEP[code.split("/")[1] ?? ""] ?? stepLabel(code);
  if (p.type === "build" && p.n) return total ? `Step ${p.n} of ${total}` : `Step ${p.n}`;
  return stepLabel(code);
}

/** The scan kinds in words. */
export const scanWord = (kind: string) => statusWord("scan_kind", kind).label || cleanLabel(kind);

/** A cable's class in words ("Low-voltage power"). */
export const cableClass = (cls: string) => statusWord("cable", cls, "cable_class").label || cleanLabel(cls.replace(/_/g, " "));
