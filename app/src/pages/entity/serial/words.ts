// Serial-page words: step, measurement, checklist and history codes as short sentences a newcomer
// reads, built on the kit (stepLabel, checkName, explainCode, describeActor). Pure apart from mirror
// lookups for names (people, agents, sites, positions).

import { mirror, type Agent, type ChecklistItem, type FunctionalLocation, type HistoryItem, type Person, type Site } from "../../../omega/data";
import { displayZone } from "../../../omega/replay/clock";
import { accuracy, checkName, explainCode, measureValue as kitMeasure, parseSimNote, personName, siteName as kitSiteName, statusWord, stepLabel, type ActorInput } from "../../../ui/human";
import { lowerFirst } from "../../../ui/human/codes";

// ---------- durations ----------

/** Seconds as "44 s", "1 min 14 s", "13 min 41 s", "2 h 5 min", "3 d 4 h": two units, exact under an hour. */
export function secs(s: number | null | undefined): string {
  if (typeof s !== "number" || !Number.isFinite(s) || s < 0) return "";
  if (s < 1) return "<1 s";
  const t = Math.round(s);
  if (t < 60) return `${t} s`;
  if (t < 3600) return t % 60 ? `${Math.floor(t / 60)} min ${t % 60} s` : `${t / 60} min`;
  const min = Math.round(t / 60);
  if (min < 48 * 60) return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
  const h = Math.round(min / 60);
  return h % 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${h / 24} d`;
}

/** Seconds between two instants ("" when either is missing or the order is wrong). */
export function between(from: string | null | undefined, to: string | null | undefined): string {
  if (!from || !to) return "";
  const s = (Date.parse(to) - Date.parse(from)) / 1000;
  return Number.isFinite(s) && s >= 0 ? secs(s) : "";
}

// ---------- times ----------

const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : new Intl.DateTimeFormat("en-US", { ...o, timeZone: displayZone() }).format(t);
};
const thisYear = (iso: string) => fmt(iso, { year: "numeric" }) === fmt(new Date().toISOString(), { year: "numeric" });

/** "Oct 16, 16:47" (year when not this one): one short local moment for tables and rails. */
export const moment = (iso: string | null | undefined) =>
  iso ? fmt(iso, { month: "short", day: "numeric", ...(thisYear(iso) ? {} : { year: "numeric" }), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "";
/** "Oct 16" (year when not this one). */
export const shortDay = (iso: string | null | undefined) => (iso ? fmt(iso, { month: "short", day: "numeric", ...(thisYear(iso) ? {} : { year: "numeric" }) }) : "");
/** "16:47". */
export const clock = (iso: string | null | undefined) => (iso ? fmt(iso, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "");
/** "Fri, Oct 16" (year when not this one): a timeline day heading. */
export const dayHeading = (iso: string) => fmt(iso, { weekday: "short", month: "short", day: "numeric", ...(thisYear(iso) ? {} : { year: "numeric" }) });
/** The calendar day an instant falls on, in the display zone ("2026-10-16"). */
export const dayKey = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : new Date(t).toLocaleDateString("en-CA", { timeZone: displayZone() });
};
/**
 * A tooltip's full time, the kit's layout (24-hour, the zone named) with the seconds a replay needs:
 * "Fri, Oct 16, 2026, 16:47:48 UTC".
 */
export const utcTip = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return "";
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "short", timeZone: displayZone() }).format(t);
};

// ---------- step and measurement codes ----------

const FIT_WORDS: Record<string, string> = { bb: "black box", "black-box": "black box", blackbox: "black box", "sa-harness": "harness sub-assembly", "sa-pcu": "PCU sub-assembly", "sa-tess": "TESS sub-assembly" };
const MEASURE_WORDS: Record<string, string> = {
  station_cycle_time: "Station cycle time",
  "p3.black_box_installed": "Black box fitted",
  "p3.lens_panels_installed": "Lens panels fitted",
};
const TEST_WORDS: Record<string, string> = { "blackbox/inspect": "Black box inspection", "black-box/inspect": "Black box inspection" };

/**
 * A step or measurement code in words: the kit's stepLabel, plus the codes it doesn't know yet
 * (`install/lens-2` → "Fit lens panel 2", `test/blackbox/inspect` → "Black box inspection").
 */
export function stepText(code: string | null | undefined): string {
  if (!code) return "";
  const c = code.trim().toLowerCase();
  if (MEASURE_WORDS[c]) return MEASURE_WORDS[c];
  const fit = c.match(/^install\/([a-z0-9-]+)$/);
  if (fit) {
    const lens = fit[1].match(/^lens-(\d+)$/);
    return `Fit ${lens ? `lens panel ${Number(lens[1])}` : FIT_WORDS[fit[1]] ?? fit[1].replace(/-/g, " ")}`;
  }
  const test = c.match(/^test\/(.+)$/);
  if (test && TEST_WORDS[test[1]]) return TEST_WORDS[test[1]];
  return stepLabel(code);
}

/** A step's result as a sentence: "Shipping station passed", "End-of-line test failed". */
export function stepSentence(code: string, result: string | null | undefined): string {
  const label = stepText(code);
  const r = (result ?? "").toLowerCase();
  if (r === "pass") return `${label} passed`;
  if (r === "fail") return `${label} failed`;
  if (r === "na") return `${label} (not applicable)`;
  return r ? `${label} (${r})` : label;
}

/**
 * A measurement's value the way a datasheet writes it, the same on the serial page and the Journey: the kit's
 * "1,450 MΩ", "96.4%", seconds over a minute humanized, counts bare, and a rate "0.8 kPa per 10 min".
 */
export function measureValue(value: number | string | null | undefined, unit: string | null | undefined): string {
  const v = typeof value === "string" ? Number(value) : value;
  if (typeof v !== "number" || !Number.isFinite(v)) return "";
  const u = (unit ?? "").trim();
  if (u === "s" && v >= 60) return secs(v);
  if (u === "count" || !u) return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(v);
  const rate = u.match(/^(.+?)\/(\d+)\s*(min|s|h)$/i);
  if (rate) return `${kitMeasure(v, rate[1])} per ${rate[2]}\u00a0${rate[3].toLowerCase()}`;
  return kitMeasure(v, u);
}

// ---------- places ----------

const siteByCode = (code: string) => (mirror.rows("sites") as readonly Site[]).find((s) => s.code === code) ?? null;
const slotByCode = (code: string, siteId?: string | null) =>
  (mirror.rows("functional_locations") as readonly FunctionalLocation[]).find((f) => f.code === code && (!siteId || f.site_id === siteId)) ?? null;
const bare = (name: string) => name.replace(/\s*\((sim|simulated)\)\s*$/i, "").trim();

/** A site's one name, the kit's ("Austin Lighthouse – Nucleus", "Middle East deployment site"), on every page. */
export const siteName = (site: Pick<Site, "name" | "code"> | null | undefined): string => kitSiteName(site);

/**
 * A slot's one name, the same on the serial page and the Journey: the kit's words for its code ("P3-QR-01" →
 * "Slot 1", "B00-R0-C0" → "Block 0, row 0, spot 0"), else its own name without "(sim)".
 */
export function slotName(slot: Pick<FunctionalLocation, "code" | "name"> | null | undefined, code?: string | null): string {
  const c = slot?.code ?? code ?? "";
  const leaf = c.split("/").pop() ?? "";
  const k = leaf ? explainCode(leaf) : null;
  if (k?.kind === "position") return k.short;
  // "P3 slot 01 (LIVE9 live demo)" → "Slot 1": the run tag in brackets is the site's, which the page already names.
  const name = slot?.name ? bare(slot.name).replace(/\s*\((?=[^)]*\b[A-Z]+\d+\b)[^)]*\)\s*$/, "").trim() : "";
  const n = /^(?:[A-Za-z]+\d*\s+)?slot\s+0*(\d+)$/i.exec(name);
  return (n ? `Slot ${n[1]}` : name) || leaf;
}

/** The place in "<verb> at SITE/SLOT", or nothing when the title has no place. */
const atPlace = (t: string, lead: RegExp) => (lead.test(t) ? placeText(t.replace(lead, "")) || undefined : undefined);

/** "SIM-AUSTIN-NUCLEUS/P3-QR-01" → "Austin Lighthouse - Nucleus · Slot 1" (codes when the mirror lacks them). */
export function placeText(path: string | null | undefined): string {
  if (!path) return "";
  const [siteCode, slotCode] = path.split("/");
  const site = siteByCode(siteCode);
  const slot = slotCode ? slotByCode(slotCode, site?.id) : null;
  const s = site ? siteName(site) : explainCode(siteCode)?.short.replace(/ site \(sim\)$/, "") || siteCode;
  const p = slotCode ? slotName(slot, slotCode) : "";
  return [s, p].filter(Boolean).join(" · ");
}

/** A location or vehicle code in words, the kit's ("LIVE3-MFG-SIM-ST-SHIP" → "Shipping station"). */
export const placeCode = (code: string): string => explainCode(code)?.short ?? code;

// ---------- serial codes ----------

/** What a component serial is, in words: "X04R1-P3-SIM-0088-LENS-2" → "lens panel 2"; null for a unit. */
export function componentWords(serialNo: string | null | undefined): string | null {
  const short = serialNo ? explainCode(serialNo)?.short : null;
  const m = short?.match(/^(.+?) · P3 #\d+$/);
  return m ? lowerFirst(m[1]) : null;
}
/** The P3 a serial number names ("P3 #0088"), for "Fitted into P3 #0088". */
export function unitWords(serialNo: string | null | undefined): string {
  if (!serialNo) return "";
  const i = explainCode(serialNo);
  if (i?.kind === "serial") return i.short;
  return serialNo;
}

// ---------- checklist ----------

const PERSON_BY_EMAIL = (email: string) => (mirror.rows("people") as readonly Person[]).find((p) => p.email.toLowerCase() === email.toLowerCase()) ?? null;

/** A checklist row's title without "(simulated)" (the badge says that once). */
/**
 * A check by what it checks: "Anchors torqued", "EMS online: EMU twin telemetry fresh". The simulation's marks
 * ("SIM:", "SIM ", "(simulated, no field check)") are the Sim badge's to say, and go.
 */
export const checkTitle = (c: Pick<ChecklistItem, "code" | "title">) => {
  const t = (c.title ?? "").replace(/^SIM:\s*/i, "").replace(/\bSIM\s+/g, "").replace(/\s*\((?:simulated|sim)\b[^)]*\)\s*$/i, "").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : checkName(c.code);
};

/**
 * A checklist note in words, or null when it only restates the check ("Unit powered on: pass (…)").
 * Long ids and hashes go to `tip`.
 */
export function checkNote(c: Pick<ChecklistItem, "title" | "note" | "status">): { text: string; tip?: string } | null {
  const note = (c.note ?? "").trim();
  if (!note) return null;
  const raw = (c.title ?? "").replace(/\s*\(simulated\)\s*$/i, "").toLowerCase();
  const title = checkTitle({ code: "", title: c.title }).toLowerCase();
  if ((raw && note.toLowerCase().startsWith(raw)) || (title && note.toLowerCase().startsWith(title))) return null;
  const scanned = note.match(/^scanned by (\S+@\S+)$/i);
  if (scanned) return { text: `Scanned by ${PERSON_BY_EMAIL(scanned[1])?.name || personName(scanned[1])}`, tip: note };
  const gps = note.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\s*±\s*([\d.]+)\s*m(?:\s*\((manual|gps|auto)\))?$/i);
  if (gps) {
    const f = (n: string) => Number(n).toFixed(4).replace("-", "−");
    // The kit's one precision rule ("±6.5 m"), the same on the Journey's scans.
    const how = gps[4]?.toLowerCase() === "manual" ? " · entered by hand" : gps[4] ? " · from GPS" : "";
    return { text: `${f(gps[1])}, ${f(gps[2])} · ${accuracy(Number(gps[3]))}${how}`, tip: note };
  }
  if (/^created as \S+ by site controller\b/i.test(note)) return { text: "Enrolled by the site controller", tip: note };
  if (/^\S+ reads the unit$/i.test(note)) return { text: "The site EMS can read the unit", tip: note };
  return { text: note.length > 140 ? `${note.slice(0, 137)}…` : note, tip: note.length > 140 ? note : undefined };
}

// ---------- who ----------

const agentRow = (id: string | null | undefined) => (id ? (mirror.row("agents", id) as Agent | null) : null);
const personRow = (id: string | null | undefined) => (id ? (mirror.row("people", id) as Person | null) : null);
const nameOf = (p: Person | null) => (p ? p.name || p.email : null);

/**
 * Who did a row, for the kit's describeActor. The agent wins (GLOSSARY: who performed vs who
 * recorded): a step a simulation wrote "for" a person reads "Manufacturing simulation · for …".
 */
export function actorOf(x: { personId?: string | null; agentId?: string | null; performerAgentId?: string | null; actor?: HistoryItem["actor"] }): ActorInput | null {
  const agent = agentRow(x.performerAgentId) ?? agentRow(x.agentId);
  const a = x.actor;
  if (agent) {
    const behalf = a?.kind === "person" ? a.name : a?.on_behalf_of ?? nameOf(personRow(x.personId)) ?? nameOf(personRow(agent.owner_person_id));
    return { kind: agent.kind === "sim" ? "sim" : "agent", name: agent.name, agentKind: agent.kind, onBehalfOf: behalf };
  }
  if (a) return { kind: a.kind, name: a.name, onBehalfOf: a.on_behalf_of };
  const p = personRow(x.personId);
  if (p) return { kind: "person", name: p.email || p.name, displayName: p.name || null };
  if (x.agentId || x.performerAgentId) return { kind: "agent", name: null };
  return x.personId ? { kind: "person", name: null } : null;
}

/** A history row's actor (agent first). */
export const historyActor = (h: HistoryItem): ActorInput | null => actorOf({ personId: h.person_id, agentId: h.agent_id, actor: h.actor });

// ---------- history rows ----------

export interface Said {
  /** The sentence. */
  text: string;
  /** A quieter second line (place, value detail). */
  detail?: string;
  /** Raw codes / ids for the tooltip. */
  tip?: string;
  tone?: "ok" | "bad" | "warn";
}

/** "Status -> in_transit" → "in_transit". */
const statusIn = (title: string) => /(?:->|→)\s*(.+?)\s*$/.exec(title)?.[1].toLowerCase().replace(/\s+/g, "_") ?? null;

const STATUS_SAID: Record<string, string> = {
  planned: "Planned", in_build: "Build started", built: "Build finished", tested: "Passed final test", shipped: "Shipped",
  in_transit: "On the way to site", in_deployment: "Arrived on site", installed: "Installed on site", operating: "Now operating",
  returned: "Returned", retired: "Retired", scrapped: "Scrapped",
};

/** A child the parent's genealogy row names ("install X04R1-…-LENS-3 at 20"): "lens panel 3", a lot in words. */
function childWords(code: string): string {
  const comp = componentWords(code);
  if (comp) return comp;
  const i = explainCode(code);
  if (i?.kind === "lot") return `${lowerFirst(i.short.split(" · ")[0])} lot`;
  return i?.short ?? code;
}

/** One history row as a sentence (D4 history; older servers' rows read the same way). */
/** What a history row says, in words; never throws (a row of an unexpected shape reads as its title). */
export function historySaid(h: HistoryItem): Said {
  try {
    return said(h);
  } catch {
    return { text: h.title || h.kind || "Event", tip: h.ref?.code ?? undefined };
  }
}

function said(h: HistoryItem): Said {
  const t = h.title ?? "";
  const code = h.ref?.code ?? "";
  switch (h.kind) {
    case "status": {
      const s = statusIn(t);
      return { text: s ? STATUS_SAID[s] ?? `Status changed to ${statusWord("serial", s).label.toLowerCase()}` : t, tip: t };
    }
    case "step": {
      const result = t.slice(code.length).trim() || null;
      return { text: stepSentence(code, result), tip: code, tone: result === "fail" ? "bad" : undefined };
    }
    case "measurement": {
      const m = t.slice(code.length).trim().match(/^(-?[\d.]+)\s*(\S+)?(?:\s+(pass|fail))?$/);
      const label = stepText(code);
      if (!m) return { text: label, tip: t };
      const value = measureValue(Number(m[1]), m[2] === "pass" || m[2] === "fail" ? null : m[2]);
      const pass = m[3] ?? (m[2] === "pass" || m[2] === "fail" ? m[2] : null);
      return { text: `${label}: ${value}${pass === "fail" ? " (out of limits)" : ""}`, tip: [code, h.provenance?.source && `from ${h.provenance.source}`].filter(Boolean).join(" · "), tone: pass === "fail" ? "bad" : undefined };
    }
    case "install":
    case "consume":
    case "remove": {
      const m = t.match(/^(?:install|consume|remove)\s+(\S+)(?:\s+at\s+(\S+))?/);
      const what = m ? childWords(m[1]) : t;
      const verb = h.kind === "remove" ? "Removed" : h.kind === "consume" || /lot$/.test(what) ? "Used" : "Fitted";
      return { text: `${verb} ${what}`, tip: [m?.[1], m?.[2] && `position ${m[2]}`].filter(Boolean).join(" · ") };
    }
    case "installed_in":
    case "removed_from": {
      const parent = t.replace(/^(installed in|removed from)\s+/i, "");
      return { text: `${h.kind === "installed_in" ? "Fitted into" : "Removed from"} ${unitWords(parent)}`, tip: parent };
    }
    case "shipped": {
      const on = t.match(/ on (.+?) \(vehicle\)/)?.[1];
      const to = t.match(/ to (\S+)/)?.[1];
      const dest = to ? placeCode(to) : "";
      const vehicle = !!to && explainCode(to)?.kind === "vehicle";
      return { text: on ? `Shipped on the ${lowerFirst(on)}` : vehicle ? `Shipped on the ${lowerFirst(dest)}` : dest ? `Shipped to ${dest}` : "Shipped", tip: t };
    }
    case "stock_move": {
      const m = t.match(/^(\S+)(?: from (\S+))?(?: to (\S+))?/);
      const verb = m?.[1] ? m[1].charAt(0).toUpperCase() + m[1].slice(1).replace(/_/g, " ") : "Moved";
      return { text: [verb, m?.[2] && `from ${placeCode(m[2])}`, m?.[3] && `to ${placeCode(m[3])}`].filter(Boolean).join(" "), tip: t };
    }
    case "site_install":
      return { text: "Installed on site", detail: placeText(t.replace(/^installed at\s+/i, "")), tip: t };
    case "site_remove":
      return { text: "Removed from its site position", detail: placeText(t.replace(/^removed from\s+/i, "")), tip: t };
    case "fault":
      return { text: `Fault reported: ${h.ref?.title || t}`, tone: "bad", tip: t };
    case "ncr":
      return { text: `Quality report opened: ${h.ref?.title || t}`, tone: "warn", tip: t };
    case "qr_planned":
      return { text: "QR label assigned", detail: atPlace(t, /^QR planned at\s+/i), tip: `${t} · ${code}` };
    case "qr_scan":
      return { text: "QR label scanned on site", detail: atPlace(t, /^QR scanned at\s+/i), tip: `${t} · ${code}` };
    case "ems_enroll":
      return { text: "Joined the site EMS", tip: `${t} · ${code}` };
    case "qr_retired":
      return { text: "QR label retired", tip: `${t} · ${code}` };
    case "commissioning_created":
      return { text: "Commissioning opened", detail: atPlace(t, /^Commissioning opened at\s+/i), tip: t };
    case "commission_item": {
      const m = t.match(/^(?:Checklist\s+)?([A-Z0-9][A-Z0-9_-]*)\s+(pass|fail|pending|skip\w*|n\/a)\b/i);
      if (!m) return { text: t };
      const st = m[2].toLowerCase();
      return { text: `${st === "pass" ? "Check passed" : st === "fail" ? "Check failed" : "Check recorded"}: ${checkName(m[1])}`, tip: t, tone: st === "fail" ? "bad" : undefined };
    }
    case "ems_online":
      return { text: "Online in the site EMS", tip: t, tone: "ok" };
    case "ems_linked":
      return { text: "Linked to its site EMS system", tip: t };
    case "commissioning_completed":
      return { text: code === "failed" ? "Commissioning failed" : "Commissioning passed", detail: atPlace(t, /^Commissioning completed at\s+/i), tip: t, tone: code === "failed" ? "bad" : undefined };
    case "ems_link_created":
      return { text: "EMS link set up", tip: t };
    case "ems_link_updated":
      return { text: "EMS link changed", tip: t };
    default:
      return { text: t ? t.charAt(0).toUpperCase() + t.slice(1) : h.kind, tip: code };
  }
}

/** A simulation's free-text note in words (null when it isn't one). */
export const simNoteText = (note: string | null | undefined) => parseSimNote(note);
