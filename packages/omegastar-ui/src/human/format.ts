// Plain-English values: times (relative + absolute), durations, counts with plural nouns, quantities
// with units, yes/no, simulation names and "who did it". Pure functions; never throw.

import { explainCode, scenarioInfo } from "./codes";
import { findParens, replaceSpaced } from "./scan";

let displayZone: () => string | undefined = () => undefined;

/** The host can provide its replay/display-zone clock; standalone use defaults to the local zone. */
export function setDisplayZoneResolver(resolver: () => string | undefined): void {
  displayZone = resolver;
}

type Ts = string | number | Date | null | undefined;

const toMs = (ts: Ts): number | null => {
  if (ts === null || ts === undefined || ts === "") return null;
  const t = ts instanceof Date ? ts.getTime() : typeof ts === "number" ? ts : Date.parse(ts);
  return Number.isFinite(t) ? t : null;
};

const zoneOpt = (zone?: string) => {
  const z = zone ?? displayZone();
  return z ? { timeZone: z } : {};
};

const fmt = (t: number, o: Intl.DateTimeFormatOptions, zone?: string) => {
  try {
    return new Intl.DateTimeFormat("en-US", { ...o, ...zoneOpt(zone) }).format(t);
  } catch {
    return new Intl.DateTimeFormat("en-US", o).format(t);
  }
};

/** Calendar day (in the display zone) as a sortable number, for today / yesterday checks. */
const dayKey = (t: number, zone?: string) => {
  const p = fmt(t, { year: "numeric", month: "2-digit", day: "2-digit" }, zone).split("/");
  return Date.UTC(Number(p[2]), Number(p[0]) - 1, Number(p[1])) / 86_400_000;
};

const clock = (t: number, zone?: string) => fmt(t, { hour: "2-digit", minute: "2-digit", hour12: false }, zone);

/** (v4) The time of day, 24-hour, in the display zone: "14:05" ("" for none). The one clock for "Updated 14:05". */
export const timeOfDay = (ts: Ts, zone?: string) => {
  const t = toMs(ts);
  return t === null ? "" : clock(t, zone);
};

export interface WhenText {
  /** "just now", "12 min ago", "3 h ago", "Yesterday 14:05", "Mon 09:12", "Oct 3", "Oct 3, 2025". */
  rel: string;
  /** "Fri, Oct 16, 2026, 14:05 CDT": for title attributes and tooltips. */
  abs: string;
  /** ISO 8601 for <time dateTime>. */
  iso: string;
}

export interface WhenOpts {
  now?: number;
  zone?: string;
}

/** A moment, relative to now and in full. Empty strings for no / bad input. */
export function when(ts: Ts, opts: WhenOpts = {}): WhenText {
  const t = toMs(ts);
  if (t === null) return { rel: "", abs: "", iso: "" };
  const now = opts.now ?? Date.now();
  const abs = fmt(t, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZoneName: "short" }, opts.zone);
  return { rel: relative(t, now, opts.zone), abs, iso: new Date(t).toISOString() };
}

function relative(t: number, now: number, zone?: string): string {
  const s = (now - t) / 1000;
  const days = dayKey(now, zone) - dayKey(t, zone);
  if (s >= 0) {
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 6 * 3600) return `${Math.floor(s / 3600)} h ago`;
  } else if (-s < 3600) {
    return -s < 60 ? "in a moment" : `in ${Math.ceil(-s / 60)} min`;
  }
  if (days === 0) return `Today ${clock(t, zone)}`;
  if (days === 1) return `Yesterday ${clock(t, zone)}`;
  if (days === -1) return `Tomorrow ${clock(t, zone)}`;
  if (days > 1 && days < 7) return `${fmt(t, { weekday: "short" }, zone)} ${clock(t, zone)}`;
  const sameYear = fmt(t, { year: "numeric" }, zone) === fmt(now, { year: "numeric" }, zone);
  return fmt(t, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }, zone);
}

/**
 * (v4) A position's uncertainty, one rule everywhere: 6.52 → "±6.5 m", 14.2 → "±14 m"; `source` adds how it was
 * fixed ("±6.5 m, manual"). "" for no value.
 */
export function accuracy(meters: number | null | undefined, source?: string | null): string {
  if (typeof meters !== "number" || !Number.isFinite(meters) || meters < 0) return "";
  const v = meters < 10 ? Math.round(meters * 10) / 10 : Math.round(meters);
  return `±${numFmt.format(v)} m${source ? `, ${source.trim().toLowerCase()}` : ""}`;
}

/** "Oct 16, 2026" ("" for none). */
export const day = (ts: Ts, zone?: string) => {
  const t = toMs(ts);
  return t === null ? "" : fmt(t, { month: "short", day: "numeric", year: "numeric" }, zone);
};

/** "Oct 16, 2026, 14:05" ("" for none). */
export const dayTime = (ts: Ts, zone?: string) => {
  const t = toMs(ts);
  return t === null ? "" : fmt(t, { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }, zone);
};

/** A table cell's time: "Oct 16, 14:05" this year, "Oct 16, 2025, 14:05" otherwise ("" for none). */
export const cellTime = (ts: Ts, opts: WhenOpts = {}) => {
  const t = toMs(ts);
  if (t === null) return "";
  const now = opts.now ?? Date.now();
  const sameYear = fmt(t, { year: "numeric" }, opts.zone) === fmt(now, { year: "numeric" }, opts.zone);
  return fmt(t, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), hour: "2-digit", minute: "2-digit", hour12: false }, opts.zone);
};

/** Milliseconds as "45 s", "12 min", "5 h 10 min", "3 d 4 h" (two units at most). */
/**
 * A reading in seconds, keeping the seconds that matter for cycle times: 42 → "42 s", 73.737 → "73.7 s",
 * 252 → "4 min 12 s", 4523 → "1 h 15 min". "" for nothing.
 */
export function seconds(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "";
  const a = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (a < 120) return `${sign}${num(Math.round(a * 10) / 10)} s`;
  if (a < 3600) {
    const m = Math.floor(a / 60);
    const r = Math.round(a - m * 60);
    return `${sign}${m} min${r ? ` ${r} s` : ""}`;
  }
  return `${sign}${duration(a * 1000)}`;
}

export function duration(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "";
  if (Math.abs(ms) < 1000) return ms === 0 ? "0 s" : "<1 s";
  const s = Math.round(Math.abs(ms) / 1000);
  if (s < 60) return `${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

/** The time between two moments (to now when `to` is missing). */
export const span = (from: Ts, to?: Ts, now = Date.now()) => {
  const a = toMs(from);
  if (a === null) return "";
  return duration((toMs(to) ?? now) - a);
};

const IRREGULAR: Record<string, string> = {
  person: "people", child: "children", status: "statuses", shelf: "shelves", half: "halves", analysis: "analyses", datum: "data", "parts list": "parts lists", NCR: "NCRs", BOM: "BOMs", P3: "P3s",
};

/** "kit" → "kits", "assembly" → "assemblies", "box" → "boxes", "person" → "people". */
export function plural(noun: string): string {
  if (!noun) return noun;
  const words = noun.split(" ");
  const last = words.pop()!;
  const irr = IRREGULAR[noun] ?? IRREGULAR[last];
  if (irr) return IRREGULAR[noun] ?? [...words, irr].join(" ");
  let p: string;
  if (/[^aeiou]y$/i.test(last)) p = last.slice(0, -1) + "ies";
  else if (/(s|x|z|ch|sh)$/i.test(last)) p = last + "es";
  else p = last + "s";
  return [...words, p].join(" ");
}

const numFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

/** A number for people: grouped, at most two decimals, "—" for nothing. */
export const num = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) ? numFmt.format(n) : "—");

/** "1 kit", "3 levels", "No kits" (with `zero: "No"`), "1,204 changes". */
export function count(n: number | null | undefined, noun: string, opts: { zero?: string; pluralForm?: string } = {}): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "";
  const word = n === 1 ? noun : (opts.pluralForm ?? plural(noun));
  if (n === 0 && opts.zero) return `${opts.zero} ${word}`;
  return `${numFmt.format(n)} ${word}`;
}

const UNITS: Record<string, [string, string] | string> = {
  ea: "", pcs: "", each: "", m: "m", mm: "mm", cm: "cm", km: "km", kg: "kg", g: "g",
  l: "L", L: "L", kw: "kW", kW: "kW", kwh: "kWh", kWh: "kWh", mw: "MW", MW: "MW", v: "V", V: "V", a: "A", A: "A", c: "°C", degc: "°C", "°C": "°C", pct: "%", "%": "%", s: "s",
};

/** "1.5 m", "40 kg", "2" for "each" (or "2 kits" with a noun), "−3" with a true minus. "—" for nothing. */
export function quantity(n: number | null | undefined, unit?: string | null, noun?: string): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  const u = unit ? UNITS[unit] ?? unit : "";
  const v = num(n).replace(/^-/, "−");
  if (Array.isArray(u)) return `${v} ${n === 1 ? u[0] : u[1]}`;
  if (u) return u === "%" || u === "°C" ? `${v}${u}` : `${v} ${u}`;
  return noun ? count(n, noun).replace(/^-/, "−") : v;
}

/** true → "Yes", false → "No", anything else → "". */
export const yesNo = (v: unknown) => (v === true || v === "true" ? "Yes" : v === false || v === "false" ? "No" : "");

const CODE_KEYS = ["serial_no", "lot_code", "part_number", "wo_number", "code", "reference", "label"] as const;

/**
 * Is this record made up by a simulation? `attrs`/`meta` `simulated: true`, `classification: "simulated"`,
 * a sim scenario or source, or a code the simulations mint (X04R1-…, P3-QRSIM-…, LIVE3-…): QR sims carry no flag.
 */
export function isSimulated(row: unknown): boolean {
  if (!row || typeof row !== "object") return false;
  const r = row as Record<string, unknown>;
  const bag = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  for (const a of [r, bag(r.attrs), bag(r.meta)]) {
    if (a.simulated === true || a.classification === "simulated") return true;
    if (typeof a.scenario === "string" && scenarioInfo(a.scenario)) return true;
  }
  if (r.part_class === "simulated" || r.source === "sim") return true;
  return CODE_KEYS.some((k) => typeof r[k] === "string" && !!explainCode(r[k] as string)?.isSim);
}

/** The simulation slug a record names, if any. */
export function scenarioOf(row: unknown): string | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const a = (r.attrs && typeof r.attrs === "object" ? r.attrs : {}) as Record<string, unknown>;
  const m = (r.meta && typeof r.meta === "object" ? r.meta : {}) as Record<string, unknown>;
  const s = r.scenario ?? a.scenario ?? m.scenario;
  return typeof s === "string" && s ? s : null;
}

/** "is-manufacturing-sim" → "Manufacturing simulation"; "mideast-deployment-sim/X04R1" → "… · run X04R1". */
export function scenarioName(slug: string | null | undefined, opts: { run?: boolean } = {}): string {
  if (!slug) return "";
  const s = scenarioInfo(slug);
  if (!s) {
    // An unknown slug still reads as words: "wiring-bench/X04R1" → "Wiring bench · run X04R1".
    const m = slug.match(/^([a-z0-9]+(?:[-_][a-z0-9]+)*)(?:\/([A-Za-z0-9-]+))?$/);
    if (!m) return slug;
    const stem = m[1].replace(/[-_]+/g, " ");
    const name = stem.charAt(0).toUpperCase() + stem.slice(1);
    return m[2] && opts.run !== false ? `${name} · run ${m[2]}` : name;
  }
  return s.run && opts.run !== false ? `${s.name} · run ${s.run}` : s.name;
}

// ---------- who did it ----------

export type ActorKind = "person" | "agent" | "sim" | "llm" | "app" | "service" | "system";

/** Any shape callers have: ChangeWatch actors, history actors, or names resolved from audit ids. */
export interface ActorInput {
  kind?: string | null;
  /** A person's name or email, or the agent / sim name. */
  name?: string | null;
  /** The person an agent acted for (name or email). */
  onBehalfOf?: string | null;
  on_behalf_of?: string | null;
  /** An agent's own kind from /agents (llm, sim, oauth_client, service…). */
  agentKind?: string | null;
  /** (v4) The person's name from the company directory, when the caller knows it: wins over `name`'s email. */
  displayName?: string | null;
  /** (v4) The directory's bot flag for this account. */
  bot?: boolean | null;
}

export interface ActorText {
  kind: ActorKind;
  /** Who people care about: the person when there is one, else the agent in words. */
  primary: string;
  /** "via Manufacturing simulation" / "via Omega Star app on mac-mini" / "" */
  via: string;
  /** "Puranjay Prashanth · via Manufacturing simulation" */
  text: string;
  /** Two letters for an avatar, "" for non-people. */
  initials: string;
  /** Long form for a tooltip. */
  title: string;
}

/** Automation accounts (Tuesday's Hypergoose, `*-bot@`): named as bots so their writes don't read as a colleague's. */
const BOT_ACCOUNTS = new Set(["hypergoose"]);

/**
 * (v4) A test or QA account in the company directory ("Zztest Onboardqa", "Webhook Test", "Canary Freshtest",
 * zonboardqa@…): pages leave these out of pickers and people lists.
 */
export function isTestAccount(s: string | null | undefined): boolean {
  if (!s || typeof s !== "string") return false;
  const t = s.trim().toLowerCase();
  return /^z+test|onboardqa|^canary\b|^canary[._-]|^webhook[ ._-]?test|(^|[\s._-])test(er)?\d*($|@|[\s._-])|secondtest|freshtest/.test(t);
}

/** True for an automation account's email or handle ("hypergoose@exowatt.com", "tuesday-bot@…"). */
export function isBotAccount(s: string | null | undefined): boolean {
  if (!s || typeof s !== "string") return false;
  const local = s.trim().toLowerCase().split("@")[0];
  return BOT_ACCOUNTS.has(local) || /^bot[._-]|[._-]bot$/.test(local);
}

/** "puranjay.prashanth@exowatt.com" → "Puranjay Prashanth", "hypergoose@exowatt.com" → "Hypergoose (bot)"; names pass through. */
export function personName(s: string | null | undefined): string {
  if (!s) return "";
  const t = s.trim();
  // A directory name for an automation account ("Marketplace Bot") gets the same tag as its email.
  if (!t.includes("@")) return /\S\s+bot$/i.test(t) ? `${noBotWord(t)} (bot)` : t;
  const name = t.split("@")[0].split(/[._-]+/).filter((w) => w && !(isBotAccount(t) && /^bot$/i.test(w))).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  return isBotAccount(t) ? `${name || "Automation"} (bot)` : name;
}

/** `s.replace(/\s+bot$/i, "")` in linear time. */
const noBotWord = (s: string) => (/\sbot$/i.test(s) ? s.slice(0, -3).trimEnd() : s);

/** "Ada Lovelace" → "AL", "ada" → "AD"; a "(bot)" tag doesn't count. */
export function initialsOf(name: string): string {
  const w = replaceSpaced(name, findParens, " ").trim().split(/\s+/).filter(Boolean);
  if (!w.length) return "?";
  return (w.length > 1 ? w[0][0] + w[w.length - 1][0] : w[0].slice(0, 2)).toUpperCase();
}

/** The simulations' worker codes (station operators, carriers) in words. */
const WORKERS: Record<string, string> = {
  line: "Production line", tech_a: "Technician A", tech_b: "Technician B", tech_c: "Technician C", tech_d: "Technician D",
  operator: "Operator", inspector: "Inspector", drone: "Drone", forklift: "Forklift", dog: "Robot dog", robot: "Robot", crew: "Crew", conveyor: "Conveyor",
};

/** "tech_a" → "Technician A", "line" → "Production line"; other names pass through. */
export const workerName = (code: string | null | undefined) => {
  if (!code) return "";
  const k = code.trim().toLowerCase();
  if (WORKERS[k]) return WORKERS[k];
  const t = k.match(/^tech_([a-z0-9]+)$/);
  return t ? `Technician ${t[1].toUpperCase()}` : code;
};

/** Agents that are simulations though the server calls them "agent" (heartbeat-dodo-sim-3, dodo-sim-2). */
const SIM_AGENT = /(^|-)sim(-\d+)?$/;

/** An agent or sim name in words: sims by their name, apps by machine, heartbeats by host. */
export function agentName(name: string | null | undefined, kind?: string | null): string {
  if (!name) return kind === "sim" ? "a simulation" : "an agent";
  if (/(^|-)dodo-sim(-\d+)?$/.test(name)) return "Dodo warehouse simulation";
  // heartbeat-ems-sim, heartbeat-foo-sim-2: the simulation the heartbeat belongs to.
  const hb = name.match(/^heartbeat-(.+-sim(?:-\d+)?)$/);
  if (hb) return agentName(hb[1], "sim");
  const c = explainCode(name);
  if (c?.kind === "agent") return c.short;
  const sc = scenarioInfo(name) ?? scenarioInfo(name.replace(/-\d+$/, ""));
  if (sc) return sc.name + (sc.run ? ` · run ${sc.run}` : "");
  if (AGENT_WORDS[name]) return AGENT_WORDS[name];
  if (DEVICE_TAG.test(name)) return deviceName(name);
  return name.replace(/#[0-9a-f]{6,}$/, "").replace(ROLE_TAG, "").trim() || name;
}

/** Tags producers put on device names: a role ("(robot)"), a reader ("(RFID)") or what the thing is ("(drone)"). */
const DEVICE_TAG = /\((robot|vehicle|equipment|rfid|qr|scanner|reader|drone|dog|robot dog|forklift|conveyor)\)\s*$/i;
const DEVICE_NOUN = /^(drone|dog|robot dog|forklift|conveyor)$/i;

/**
 * A scanning device or robot as people name it: tags dropped, a "what it is" tag kept as a word.
 * "DEXI-5 (drone)" → "DEXI-5 drone", "Telescopic conveyor (RFID)" → "Telescopic conveyor",
 * "DEXI-5 drone (RFID) (robot)" → "DEXI-5 drone". Use as "by DEXI-5 drone".
 */
export function deviceName(name: string | null | undefined): string {
  let n = (name ?? "").replace(/#[0-9a-f]{6,}$/, "").trim();
  let noun = "";
  for (let m = n.match(DEVICE_TAG); m; m = n.match(DEVICE_TAG)) {
    if (!noun && DEVICE_NOUN.test(m[1])) noun = m[1].toLowerCase();
    n = n.slice(0, m.index).trim();
  }
  return noun && !n.toLowerCase().includes(noun) ? `${n} ${noun}` : n;
}

/** Service agents with a plain name. */
const AGENT_WORDS: Record<string, string> = { "ems-bridge": "EMS bridge", "netsuite-sync": "NetSuite sync", "bingo-sync": "Bingo directory sync", "inventree-sync": "InvenTree sync" };
/** A role tag the producers append to device and crew names: "DEXI-5 drone (RFID) (robot)". */
const ROLE_TAG = /\((robot|vehicle|equipment|technician|operator|person)\)$/i;

/** The machine number in a sim agent's name ("heartbeat-dodo-sim-3" → "3"), for tooltips. */
const simMachine = (name: string) => name.match(/-sim-(\d+)$/)?.[1];

const normKind = (k: string | null | undefined, agentKind?: string | null): ActorKind => {
  const a = agentKind ?? "";
  if (k === "person") return "person";
  if (k === "sim" || a === "sim") return "sim";
  if (k === "llm" || a === "llm") return "llm";
  if (a === "oauth_client") return "app";
  if (a === "service") return "service";
  if (k === "agent" || a) return "agent";
  return k === "system" || !k ? "system" : "agent";
};

const PROPER = /^(Omega|Orb|ExoDyne|Middle|EMS|P3|AI|QR)\b/;
/** "Manufacturing simulation" → "manufacturing simulation" mid-sentence; names and acronyms keep their capitals. */
const inSentence = (s: string) => (PROPER.test(s) || /^[A-Z0-9]{2,}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/**
 * One "who did it" for every surface. People and the tools they drive lead with the person
 * ("Felipe Arce · via Omega Star app on mac-mini"); simulations lead with the simulation, because the
 * person only owns the key it ran with ("Manufacturing simulation · for Puranjay Prashanth").
 * `personFirst` puts the person first for sims too ("Puranjay Prashanth · via manufacturing simulation").
 */
export function describeActor(a: ActorInput | null | undefined, opts: { personFirst?: boolean } = {}): ActorText {
  const behalf = personName(a?.onBehalfOf ?? a?.on_behalf_of ?? null);
  let kind = normKind(a?.kind, a?.agentKind);
  const raw = a?.name?.trim() || "";
  if (kind === "agent" && /^Omega Star \(/.test(raw)) kind = "app";
  if ((kind === "agent" || kind === "service") && SIM_AGENT.test(raw)) kind = "sim";
  if (kind === "system" && !raw && !behalf) return { kind, primary: "Omega Star", via: "", text: "Omega Star (automatic)", initials: "", title: "Done automatically by Omega Star" };
  if (kind === "person") {
    const dir = a?.displayName?.trim();
    const isBot = !!a?.bot || isBotAccount(raw);
    const name = (dir ? (isBot && !/\(bot\)$/.test(personName(dir)) ? `${noBotWord(dir)} (bot)` : personName(dir)) : personName(raw)) || "Someone";
    return { kind, primary: name, via: "", text: name, initials: initialsOf(name), title: raw && raw !== name ? `${name} · ${raw}` : name };
  }
  const tool = agentName(raw, kind === "sim" ? "sim" : null);
  const device = ROLE_TAG.test(raw) || DEVICE_TAG.test(raw) || !!AGENT_WORDS[raw];
  const lead = kind === "llm" ? `AI agent ${tool}` : kind === "agent" && !device && !/^(Omega Star|Heartbeat)/.test(tool) ? `Agent ${tool}` : tool;
  const machine = kind === "sim" ? simMachine(raw) : undefined;
  const what = machine && /dodo/.test(raw) ? `${lead} (${/^heartbeat-/.test(raw) ? "heartbeat for " : ""}warehouse robot ${machine})` : lead;
  if (behalf && kind === "sim" && !opts.personFirst) {
    return { kind, primary: lead, via: `for ${behalf}`, text: `${lead} · for ${behalf}`, initials: "", title: `${what}, on behalf of ${behalf} (made-up data)` };
  }
  if (behalf) {
    const via = `via ${inSentence(lead)}`;
    return { kind, primary: behalf, via, text: `${behalf} · ${via}`, initials: initialsOf(behalf), title: `${lead}, on behalf of ${behalf}${kind === "sim" ? " (made-up data)" : ""}` };
  }
  return { kind, primary: lead, via: "", text: lead, initials: "", title: kind === "sim" ? `${what} (made-up data)` : lead };
}
