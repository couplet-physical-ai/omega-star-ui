// The Unit page in people's words: where the unit is (from its Omegastar record and journey), what it
// is built from, its history titles folded and humanized, commands and controller signals decoded.
// Pure, so the tests run it over the server's shapes. Codes stay for chips and "More details".

import { cellTime, describeActor, displayName, emsSiteName, explainCode, historyTitle, isFuture, siteName, statusWord } from "../../ui/human";
import { enumWords, machineWords, type LogLine } from "./model";

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const lowerFirst = (s: string) => (s && !/^[A-Z0-9]{2}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** "Two parts. Then three." Sentences joined, each capitalized and ending in a period (one, not two). */
export function sentences(...parts: (string | null | undefined | false)[]): string {
  return parts
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean)
    .map((p) => cap(p).replace(/[.\s]+$/, "") + ".")
    .join(" ");
}

// ---------- places ----------

/** A site in words: the kit's siteName ("Middle East deployment site", "P3 QR commissioning bench"), one name on every page. */
export function siteWords(name: string | null | undefined, code?: string | null): string {
  return siteName({ name, code }) || code || "";
}

/** A known site (the unit's own), so codes in history titles read by its name instead of the code explained. */
export interface KnownSite {
  code: string;
  name: string;
}

/** "X04R1-SIM-MIDEAST-01-LAYDOWN/Y-04" → "Middle East 01 laydown yard, bay Y-04" (the kit doesn't explain yard bins yet). */
export function binWords(code: string): string | null {
  const m = /^(?:[A-Z0-9]+-)?(?:SIM-)?([A-Z]+)-(\d+)-(LAYDOWN|YARD|GATE)(?:\/([A-Z0-9-]+))?$/.exec(code);
  if (!m) return null;
  const region = m[1] === "MIDEAST" ? "Middle East" : cap(m[1].toLowerCase());
  const what = m[3] === "GATE" ? "site gate" : "laydown yard";
  return `${region} ${m[2]} ${what}${m[4] ? `, bay ${m[4]}` : ""}`;
}

/** A location label from the journey ("… yard lane 4 (simulated) (X04R1-SIM-MIDEAST-01-LAYDOWN/Y-04)") in words. */
export function placeLabel(label: string | null | undefined): string {
  if (!label) return "";
  const code = /\(([A-Z0-9][A-Z0-9/_-]+)\)\s*$/.exec(label)?.[1] ?? (/^[A-Z0-9][A-Z0-9/_-]+$/.test(label) ? label : null);
  if (code) {
    const bin = binWords(code);
    if (bin) return bin;
    const c = explainCode(code);
    if (c && c.kind !== "uuid" && c.kind !== "other") return c.short.replace(/ \(sim\)$/, "");
  }
  return displayName(label.replace(/\s*\([A-Z0-9][A-Z0-9/_-]+\)\s*$/, ""));
}

/**
 * A site EMS in words, as "the site EMS at …" reads it: the unit's own site when it has one ("the Omega live
 * demo site"), else what the kit makes of the id ("the local ExoDyne site EMS" → "the local ExoDyne site").
 */
export function emsSiteWords(id: string, site?: KnownSite | null): string {
  if (site) return thePlace(siteWords(site.name, site.code));
  const n = emsSiteName(id)
    .replace(/\s*\(simulated\)$/, "")
    .replace(/\s+(?:site )?EMS$/, "");
  return /^an unnamed/.test(n) ? "its site" : thePlace(/\bsite$/.test(n) ? n : `${n} site`);
}

/** "the Middle East 01 site" / "the P3 QR commissioning bench": a place after a preposition. */
export const thePlace = (s: string) => (/^(the|a|an) /i.test(s) ? s : `the ${s}`);

// ---------- the journey (GET /serials/{id}/journey), the parts the Unit page reads ----------

export interface JourneyUnit {
  depth: number;
  serial_id: string;
  serial_no: string;
  part_number: string;
  part_name: string;
  status: string;
  role: string;
  parent_serial_no: string | null;
  installed_at: string | null;
}

export interface JourneyMove {
  kind: string;
  from: string | null;
  to: string | null;
  to_kind: string | null;
  reference: string | null;
  by: string | null;
  at: string;
  valid_to: string | null;
}

export interface JourneyScan {
  kind: string;
  location: string | null;
  truck: string | null;
  eta: string | null;
  meta?: Record<string, unknown> | null;
}

export interface UnitJourney {
  status_since: string | null;
  units: JourneyUnit[];
  moves: JourneyMove[];
  scans: JourneyScan[];
  installs: { site_code: string; slot_code: string | null; slot_name: string | null; from: string; until: string | null }[];
  qr: string | null;
  in_transit: unknown;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** The journey answer, tolerant of a server without one (null) or missing parts. */
export function readJourney(raw: unknown): UnitJourney | null {
  if (!raw || typeof raw !== "object" || !("serial_no" in raw)) return null;
  const j = raw as Record<string, unknown>;
  const dep = (j.deployment ?? {}) as Record<string, unknown>;
  return {
    status_since: typeof j.status_since === "string" ? j.status_since : null,
    units: arr<JourneyUnit>(j.units),
    moves: arr<JourneyMove>(j.moves).length ? arr<JourneyMove>(j.moves) : arr<JourneyMove>(dep.logistics),
    scans: arr<JourneyScan>(dep.scans),
    installs: arr(dep.installs),
    qr: typeof dep.qr === "string" ? dep.qr : null,
    in_transit: j.in_transit ?? null,
  };
}

/** The shipment a unit travelled on: the last "ship" move's bill of lading. */
export function shipmentRef(j: UnitJourney | null): string | null {
  const ship = [...(j?.moves ?? [])].reverse().find((m) => m.kind === "ship" && m.reference);
  return ship?.reference ?? null;
}

export interface Where {
  /** "In the Middle East 01 laydown yard, bay Y-04" */
  text: string;
  /** "arrived Oct 15" / "operating since Oct 16, 14:29" */
  since: string | null;
  /** The bill of lading it came on, when that's part of the story (a link to Transit). */
  shipment: string | null;
  /** `since` is dated after now (a simulation clock runs ahead): flagged on screen, as the Timeline does (R3 P2 9). */
  future?: boolean;
}

/**
 * Where the unit is, from what Omegastar knows, in this order: installed at a site slot → its latest
 * move (a yard bay, a truck) → its factory station → not recorded.
 */
export function whereabouts(
  u: { site: { name: string; code: string } | null; slot: { name: string; code: string } | null; status: string },
  j: UnitJourney | null,
): Where {
  const since = j?.status_since ? `${statusWord("serial", u.status).label.toLowerCase()} since ${cellTime(j.status_since)}` : null;
  const future = !!j?.status_since && isFuture(j.status_since);
  if (u.site) {
    const site = siteWords(u.site.name, u.site.code);
    const slotC = u.slot ? explainCode(u.slot.code) : null;
    const slot = u.slot ? (slotC?.kind === "position" ? slotC.short.toLowerCase() : displayName(u.slot.name) || u.slot.code) : "";
    return { text: `At ${thePlace(site)}${slot ? `, ${slot}` : ""}`, since, shipment: null, future };
  }
  const moves = (j?.moves ?? []).filter((m) => !m.valid_to).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const last = moves[0];
  const bol = shipmentRef(j);
  if (last?.to) {
    const place = placeLabel(last.to);
    if (last.to_kind === "vehicle") {
      const ref = last.reference ? explainCode(last.reference) : null;
      return { text: `On ${lowerFirst(place)}${ref?.kind === "shipment" ? `, ${lowerFirst(ref.short)}` : ""}`, since: `loaded ${cellTime(last.at)}`, shipment: last.reference ?? bol };
    }
    return { text: `In ${thePlace(place)}`, since: bol ? `arrived ${cellTime(last.at)}` : `since ${cellTime(last.at)}`, shipment: bol };
  }
  if (u.status && /^(planned|in_build|built|tested|in_test)$/.test(u.status)) return { text: "At the factory", since, shipment: null, future };
  return { text: "Location not recorded yet", since: null, shipment: null };
}

// ---------- what it's built with ----------

export interface BuiltPart {
  id: string;
  serial: string;
  /** "Black box", "Lens panel 3", "PCU power-stage sub-assembly" */
  name: string;
  /** The part definition, when it says more than the name. */
  part: string;
  status: string;
  fittedAt: string | null;
  depth: number;
}

/** The as-built tree under the unit (journey units below depth 0), parents before their children. */
export function builtWith(j: UnitJourney | null): BuiltPart[] {
  const units = (j?.units ?? []).filter((x) => x.depth > 0);
  const named = (x: JourneyUnit) => {
    const c = explainCode(x.serial_no);
    const short = c && c.kind === "serial" ? c.short.split(" · ")[0] : "";
    const sub = /-SA-([A-Z]+)$/.exec(x.serial_no)?.[1];
    return short && !/^P3 #/.test(short) ? short : sub ? `${sub === "PCU" ? "PCU" : sub === "TESS" ? "TESS" : cap(sub.toLowerCase())} sub-assembly` : displayName(x.part_name) || x.serial_no;
  };
  const rows = units.map((x) => ({ id: x.serial_id, serial: x.serial_no, name: named(x), part: displayName(x.part_name), status: x.status, fittedAt: x.installed_at, depth: x.depth, parent: x.parent_serial_no }));
  // Children right after their parent.
  const out: BuiltPart[] = [];
  const add = (parent: string | null, depth: number) => {
    for (const r of rows.filter((r) => r.depth === depth && (depth === 1 || r.parent === parent))) {
      out.push(r);
      add(r.serial, depth + 1);
    }
  };
  add(null, 1);
  for (const r of rows) if (!out.includes(r)) out.push(r);
  return out.map(({ id, serial, name, part, status, fittedAt, depth }) => ({ id, serial, name, part: part.toLowerCase() === name.toLowerCase() ? "" : part, status, fittedAt, depth }));
}

// ---------- history titles ----------

/** "X04R1-SITE-QR-01/P3-QR-06" → "the P3 QR commissioning bench, slot 6" (a known site by its name, else its code explained). */
function siteSlot(text: string, sites: readonly KnownSite[] = []): string {
  return text.replace(/\b([A-Z0-9]+-SITE-[A-Z0-9-]+)\/([A-Z0-9-]+)\b/g, (_, site: string, slot: string) => {
    const known = sites.find((x) => x.code === site);
    const s = known ? siteWords(known.name, known.code) : siteWords(null, site);
    const p = explainCode(slot);
    return `${thePlace(s)}${p?.kind === "position" ? `, ${p.short.toLowerCase()}` : ""}`;
  });
}

/** "LIVE2-P3-SIM-0001-BB" → "black box", "…-LENS-1" → "lens panel 1": a fitted part in words. */
function partWords(code: string): string {
  const c = explainCode(code);
  const short = c?.kind === "serial" ? c.short.split(" · ")[0] : "";
  return short && !/^P3 #/.test(short) ? lowerFirst(short) : code;
}

/**
 * A serial history title in words: the kit's historyTitle plus the EMS, commissioning, build-station and
 * shipping titles it doesn't know yet (X04R1 and the live-demo producer word them differently). `sites`:
 * sites the page knows (the unit's own), so their codes read by name ("the Omega live demo site").
 */
export function unitHistoryTitle(raw: string, sites: readonly KnownSite[] = []): string {
  const t = cap(raw.trim());
  const at = (code: string) => siteSlot(code, sites);
  let m: RegExpExecArray | null;
  if ((m = /^(?:EMS link created:|Linked to EMS)\s+([\w.-]+)\/([\w.-]+)$/.exec(t))) return `Linked to the site EMS at ${emsSiteWords(m[1], sites.length === 1 ? sites[0] : null)}`;
  if ((m = /^Enrolled in the site EMS at (\S+)$/.exec(t))) return `Enrolled in the site EMS at ${at(m[1])}`;
  if (/^EMS marks unit online$/i.test(t)) return "Online now in the site EMS";
  if ((m = /^Commissioning (completed|opened) at (\S+)$/.exec(t))) return `Commissioning ${m[1] === "completed" ? "finished" : "started"} at ${at(m[2])}`;
  if ((m = /^QR (scanned|planned) at (\S+)$/.exec(t))) return m[1] === "scanned" ? `QR label scanned at ${at(m[2])}` : `QR label assigned for ${at(m[2])}`;
  if ((m = /^Installed at (\S+)$/i.exec(t))) return `Installed at ${at(m[1])}`;
  // Build station: "install LIVE2-P3-SIM-0001-BB at 10" (the number is the station step, not a place).
  if ((m = /^Install (\S+-(?:SIM|P3)-\S+) at \d+$/i.exec(t))) {
    const part = partWords(m[1]);
    return `Fitted ${/\d$/.test(part) ? part : `the ${part}`}`;
  }
  // A QA check with its verdict: "p3.lens_panels_installed 3 count pass" → "Lens panels installed: 3 (passed)".
  if ((m = /^P3\.([a-z_]+) (-?[\d.]+)(?: ([a-z%°]+))? (pass|fail)$/i.exec(t))) {
    const unit = m[3] && m[3] !== "count" ? ` ${m[3]}` : "";
    return `${cap(m[1].replace(/_/g, " "))}: ${m[2]}${unit} (${m[4].toLowerCase() === "pass" ? "passed" : "failed"})`;
  }
  // A move off a truck is an unload; a ship onto one is a load.
  if ((m = /^Move from (\S+-TRK-\S+) to (\S+)(?: \S+)?$/.exec(t))) {
    const truck = explainCode(m[1]);
    const to = binWords(m[2]) ?? placeLabel(m[2]);
    return `Unloaded from ${truck?.kind === "vehicle" ? lowerFirst(truck.short) : m[1]} to ${thePlace(to)}`;
  }
  if ((m = /^Ship from (\S+) to (\S+-TRK-\S+)(?: (\S+))?$/.exec(t))) {
    const truck = explainCode(m[2]);
    const ref = m[3] ? explainCode(m[3]) : null;
    return `Loaded on ${truck?.kind === "vehicle" ? lowerFirst(truck.short) : m[2]}${ref?.kind === "shipment" ? `, ${lowerFirst(ref.short)}` : ""}`;
  }
  // The live-demo producer: "ship from <station> to <truck> <run:serial:step> departs for deployment on Outbound flatbed (vehicle) (simulated)".
  if ((m = /^Ship from \S+ to \S+(?: \S+)? departs for (\w+) on (.+?)(?: \(vehicle\))?(?: \(simulated\))?$/i.exec(t))) {
    return `Loaded on the ${lowerFirst(displayName(m[2]) || m[2])} for ${m[1].toLowerCase()}`;
  }
  const h = historyTitle(t);
  return siteSlot(freightWords(h), sites);
}

const REGION: Record<string, string> = { MIDEAST: "Middle East", AUSTIN: "Austin", MARFA: "Marfa", MARFAW: "Marfa West" };

/**
 * The sims' freight legs ("X04R1-SIM-MIDEAST-FREIGHT", a location the kit has no words for yet) in words:
 * "the Middle East freight". Until the kit's explainCode knows them (audit/requests.md).
 */
export function freightWords(text: string): string {
  return text.replace(/\b[A-Z0-9]+-SIM-([A-Z0-9]+)-FREIGHT\b/g, (_m, r: string) => `the ${REGION[r] ?? cap(r.toLowerCase())} freight`);
}

/** Same-second history rows that tell one story, folded into one line. */
const FAMILY: Record<string, string> = {
  ems_link_created: "ems",
  ems_linked: "ems",
  ems_enroll: "ems",
  ems_online: "ems",
  commissioning_completed: "ems",
  commission_item: "ems",
  step: "step",
  measurement: "step",
};

const sec = (iso: string) => iso.slice(0, 19);

/**
 * Fold bursts (lines newest first, `kind` = the history row's kind): an EMS enrollment (link created,
 * linked, enrolled, online, checklist, commissioning done, all in one second) is one line with the rest
 * as details; a station step and its cycle time are "Shipping station passed (74 s)".
 */
export function foldHistory(lines: LogLine[]): LogLine[] {
  const groups = new Map<string, LogLine[]>();
  for (const l of lines) {
    const fam = l.kind ? FAMILY[l.kind] : undefined;
    const key = fam ? `${sec(l.at)}|${fam}` : `solo|${l.id}`;
    const g = groups.get(key);
    if (g) g.push(l);
    else groups.set(key, [l]);
  }
  const out: LogLine[] = [];
  for (const [key, g] of groups) {
    const fam = key.split("|")[1];
    if (fam === "step") {
      const steps = g.filter((l) => l.kind === "step");
      const cycles = g.filter((l) => l.kind === "measurement" && /cycle[_ ]time/i.test(l.raw ?? l.text));
      const secsOf = (l: LogLine) => Number(/(-?[\d.]+)\s*s\b/.exec(l.raw ?? "")?.[1]);
      const rest = g.filter((l) => !steps.includes(l) && !cycles.includes(l)).map((l) => (l.kind === "measurement" ? { ...l, text: measureText(l.raw ?? l.text) } : l));
      if (steps.length === 1 && cycles.length === 1 && Number.isFinite(secsOf(cycles[0]))) {
        out.push({ ...steps[0], text: `${steps[0].text} (${Math.round(secsOf(cycles[0]))} s)` }, ...rest);
      } else if (steps.length > 1 && cycles.length) {
        // A backfill writes a whole build in one second: which time is which station isn't recorded, so the
        // times go under the first station line instead of standing alone.
        const times = cycles.map(secsOf).filter(Number.isFinite).map((x) => `${Math.round(x)} s`);
        out.push({ ...steps[0], more: [...(steps[0].more ?? []), `Station times: ${times.join(", ")}`] }, ...steps.slice(1), ...rest);
      } else out.push(...steps, ...cycles.map((l) => ({ ...l, text: measureText(l.raw ?? l.text) })), ...rest);
      continue;
    }
    if (g.length === 1 || key.startsWith("solo|")) {
      out.push(...g);
      continue;
    }
    const kinds = g.map((l) => l.kind ?? "");
    const checks = g.filter((l) => l.kind === "commission_item");
    const failed = checks.filter((l) => /\bfail/i.test(l.raw ?? l.text)).length;
    const online = kinds.includes("ems_online");
    const enrolled = kinds.some((k) => k === "ems_enroll" || k === "ems_link_created" || k === "ems_linked");
    const done = kinds.includes("commissioning_completed");
    const head = enrolled
      ? `Enrolled in the site EMS${online ? " and online now" : ""}${done ? "; commissioning finished" : ""}`
      : done
        ? "Commissioning finished"
        : `${checks.length} check${checks.length === 1 ? "" : "s"} ${failed ? `run, ${failed} failed` : "passed"}`;
    const top = g.find((l) => l.level && l.level !== "info") ?? g[0];
    const more = [...new Set(g.map((l) => l.text))].filter((t) => t !== head);
    out.push({ ...top, id: `fold:${g[0].id}`, text: head, level: failed ? "warning" : top.level, more });
  }
  // Two sources saying the same thing within a minute ("Now operating" from the record and the controller): once.
  const kept: LogLine[] = [];
  return out.filter((l) => {
    const t = Date.parse(l.at);
    if (kept.some((k) => k.text === l.text && k.source !== l.source && Math.abs(Date.parse(k.at) - t) < 60_000)) return false;
    kept.push(l);
    return true;
  });
}

/** "station_cycle_time 73.737 s" alone (no step beside it): "Took 74 s at the station". */
function measureText(title: string): string {
  const m = /cycle_time\s+(-?[\d.]+)\s*s\b/i.exec(title);
  return m ? `Took ${Math.round(Number(m[1]))} s at the station` : historyTitle(cap(title));
}

/** Who wrote a log line, in words: an agent's name ("is-deployment-sim" → "Deployment simulation"); a person as they are. */
export function whoWords(name: string | null | undefined): string | null {
  if (!name) return null;
  const n = name.trim();
  if (n === "an agent") return null;
  // The controller's command origins.
  const ORIGIN: Record<string, string> = { operator: "An operator", policy: "Site policy", auto: "Site policy", scheduler: "Site policy", sim: "Simulator", "sim-driver": "Simulator" };
  if (ORIGIN[n.toLowerCase()]) return ORIGIN[n.toLowerCase()];
  return describeActor({ kind: /\s/.test(n) && !/^Omega Star \(/.test(n) ? "person" : "agent", name: n }).primary;
}

// ---------- commands ----------

/** What the controller can be asked, in words, for one sentence. */
export function canDo(supported: string[]): string[] {
  const NAME: Record<string, string> = {
    estop: "emergency stop",
    nebula_reset: "reset",
    nebula_manual_mode: "run a manual mode",
    nebula_set_operating_mode: "switch between automatic and manual",
    nebula_set_optical_intent: "point or stow the hives",
    nebula_set_demand: "set demand",
    start: "start",
    stop: "stop",
    bess_set_power: "set battery power",
  };
  return supported.map((c) => NAME[c] ?? c.replace(/^nebula_/, "").replace(/_/g, " "));
}

// ---------- controller signals ----------

const SIGNAL_ENUM: Record<string, Parameters<typeof enumWords>[0]> = {
  PCU_Engine_ControlState: "PCU_Engine_ControlState",
  system_status: "SystemStatus",
  operating_mode: "OperatingMode",
  opt_intent_actual: "OpticalIntent",
  ModeActual: "Diag_ModeActual",
  ModeSubState: "ModeSubState",
};

export interface SignalRow {
  name: string;
  value: string;
  raw: string;
}

const round = (v: number, d = 1) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString("en-US") : (Math.round(v * 10 ** d) / 10 ** d).toLocaleString("en-US"));

/** One controller signal for people: a name without its unit, the value with its unit, enums in words. */
export function signalRow(label: string, raw: string, v: unknown): SignalRow {
  let name = label.replace(/\s*\((kW|kVAr|%|°C|°)\)\s*$/, "");
  const unitInLabel = /\((kW|kVAr|%|°C|°)\)\s*$/.exec(label)?.[1] ?? "";
  if (raw.startsWith("PCU_Engine_")) {
    const rest = raw
      .slice("PCU_Engine_".length)
      .replace(/_(W|C|Pct|Deg)$/i, "")
      .replace(/_Control$/, "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/_/g, " ")
      .replace(/\bTemp\b/i, "temperature")
      .replace(/\bControl State\b/i, "state")
      .toLowerCase();
    name = `Engine ${rest}`.replace(/\s+/g, " ").trim();
  }
  if (/^Hive\d+_State$/.test(raw)) name = "State";
  let value: string;
  const e = /^Hive\d+_State$/.test(raw) ? "Diag_Hive_State" : SIGNAL_ENUM[raw];
  if (typeof v === "boolean") value = raw === "e_stop_button_state" ? (v ? "pressed" : "not pressed") : v ? "yes" : "no";
  else if (e && enumWords(e, v)) value = enumWords(e, v)!;
  else if (typeof v === "number") {
    if (/_W$/.test(raw)) value = Math.abs(v) >= 1000 ? `${round(v / 1000)} kW` : `${round(v)} W`;
    else if (/(_C|_temp_c|TempC)$/i.test(raw) || /^(BOP|REC)_TT/.test(raw)) value = `${round(v)} °C`;
    else if (/_pct$/i.test(raw)) value = `${round(v)} %`;
    else if (/_k_w$|_kw$|^engine_electric_power$/i.test(raw)) value = `${round(v)} kW`;
    else if (/_k_var$/i.test(raw)) value = `${round(v)} kVAr`;
    else if (/_Deg$/i.test(raw)) value = `${round(v)}°`;
    else if (unitInLabel) value = `${round(v)} ${unitInLabel}`;
    else value = round(v, 2);
  } else value = v === null || v === undefined || v === "" ? "—" : String(v);
  if (raw === "machine_status" && typeof v === "string") value = machineWords(v);
  return { name, value, raw };
}

/** The signals of a tile as rows, duplicates (the engine's power read twice) dropped. */
export function signalRows(signals: [string, string, unknown][]): SignalRow[] {
  const rows = signals.map(([l, r, v]) => signalRow(l, r, v));
  const hasEnginePower = rows.some((r) => r.raw === "PCU_Engine_Power_W");
  return rows.filter((r) => !(hasEnginePower && r.raw === "engine_electric_power"));
}
