// Audit / ChangeWatch events as one human sentence: "Frame + brackets kit was used in P3 #0088",
// "Build of P3 #0064 started", "Shipment LV0017 left for the site". Takes either shape (a ChangeWatch
// event with label + changes, or an audit row with payload) and never throws.

import { checkWords, cleanLabel, explainCode, lowerFirst, measureLabel, scenarioInfo, shortenCodes, stepParts, type CodeInfo } from "./codes";
import { agentName, describeActor, deviceName, duration, num, plural, quantity, seconds, type ActorInput, type ActorText } from "./format";
import { dropSpaced, findRe } from "./scan";
import { fieldLabel, kindWord, statusWord, valueText } from "./vocab";

export interface EventInput {
  action: string;
  entity_type?: string | null;
  op?: string | null;
  /** The subject's human handle (ChangeWatch `label`): a code, a name or "code @ place". */
  label?: string | null;
  summary?: string | null;
  changes?: readonly { field: string; from?: unknown; to?: unknown }[] | null;
  /** An audit row's payload (the new values). */
  payload?: Record<string, unknown> | null;
  /**
   * Display-ready facts (ChangeWatch `facts`): `qty` + `unit`, `from_label` / `to_label` (places),
   * `value` + `unit` + `pass` (measurements), `result` (steps), `scan_kind` + `location_label` + `device`
   * (scans), `child_label` (genealogy). Older keys still work: `kind`, `to`, `from`, `location`, `child`, `name`.
   */
  facts?: Record<string, unknown> | null;
  actor?: ActorInput | null;
  scenario?: string | null;
  /** A subject the caller already resolved ("PCU power-stage kit for P3 #0099", "P3 #0094 at Austin Nucleus"); wins over `label`'s own words. */
  subject?: string | null;
}

export interface EventText {
  /** The sentence, capitalised, no trailing full stop. */
  text: string;
  /** The subject in words ("Frame + brackets kit for P3 #0088"), or "" when the event has none. */
  subject: string;
  /** The code the subject came from, for a Code chip next to the sentence. */
  code: string | null;
  who: ActorText;
  isSim: boolean;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const low = (s: string) => (/^(Omega|Orb|Isaac|Middle)\b/.test(s) ? s : lowerFirst(s));

/** The subject as a noun phrase for a sentence. */
function subjectOf(label: string, info: CodeInfo | null, kind: string): string {
  if (!info) return label ? shortenCodes(label) : kindWord(kind).label.toLowerCase();
  switch (info.kind) {
    case "lot":
      return info.short.replace(" · ", " for ");
    case "serial":
      return info.short.replace(" · ", " for ");
    case "work_order":
      return info.short.replace(/^Build of/, "the build of");
    case "part":
      return `part “${info.short.replace(/ \(sim\)$/, "")}”`;
    case "revision":
      return info.short.replace(/^(.*) · rev (.*)$/, "rev $2 of $1");
    case "shipment":
    case "vehicle":
    case "site":
    case "location":
      return low(info.short);
    case "uuid":
      return kindWord(kind).label.toLowerCase();
    default:
      return info.short;
  }
}

const changed = (e: EventInput, field: string): unknown => {
  const c = e.changes?.find((x) => x.field === field);
  if (c) return c.to;
  return e.facts?.[field] ?? e.payload?.[field];
};

/** A fact as display words: names pass, codes shorten, UUIDs (unresolved ids) drop. */
const fact = (e: EventInput, ...keys: string[]): string => {
  for (const k of keys) {
    const v = changed(e, k);
    if (typeof v === "number") return String(v);
    if (typeof v !== "string" || !v.trim()) continue;
    const c = explainCode(v);
    if (c?.kind === "uuid") continue;
    return c ? c.short : v.trim();
  }
  return "";
};

const article = (w: string) => (/^[aeiou]/i.test(w) || /^(NCR|RFID|EMS|MCP|API)\b/.test(w) ? "An" : "A");

/** A number fact (numbers or numeric strings), else null. */
const numFact = (e: EventInput, ...keys: string[]): number | null => {
  for (const k of keys) {
    const v = changed(e, k);
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
};

/** pass / fail in words ("passed", "failed", "skipped"), "" when unknown. */
function verdictOf(v: unknown): string {
  if (v === true) return "passed";
  if (v === false) return "failed";
  if (typeof v !== "string") return "";
  const s = v.trim().toLowerCase();
  if (/^(pass|passed|ok|good|success)$/.test(s)) return "passed";
  if (/^(fail|failed|bad|error|reject|rejected)$/.test(s)) return "failed";
  if (/^(skip|skipped|n\/a|na)$/.test(s)) return "skipped";
  return "";
}

/** A role suffix the sims add to devices and people: "DEXI-5 drone (RFID) (robot)" → "DEXI-5 drone (RFID)". */
const noRole = (s: string) => deviceName(dropSpaced(s, PERSON_ROLE));
const PERSON_ROLE = findRe(/\((technician|operator|person)\)$/i);

/** A reading with its unit: "42 s", "1 h 5 min" (seconds past a minute), "37.5 °C". */
function reading(v: number, unit: string): string {
  const u = unit.trim();
  if (/^(s|sec|secs|seconds?)$/i.test(u)) return seconds(v);
  if (/^(ms)$/i.test(u)) return Math.abs(v) < 1000 ? `${num(v)} ms` : duration(v);
  return u ? quantity(v, u) : num(v);
}

/** "3 wiring harnesses for P3 #0094", "37.5 m of cable lot", or the subject alone for one item. */
function howMany(subject: string, info: CodeInfo | null, qty: number | null, unit: string): { text: string; many: boolean } {
  if (qty === null || !Number.isFinite(qty)) return { text: subject, many: false };
  const n = Math.abs(qty);
  const measured = unit && quantity(n, unit) !== num(n);
  if (measured) return { text: `${quantity(n, unit)} of ${low(subject)}`, many: false };
  if (n === 1) return { text: subject, many: false };
  if (info?.kind === "lot" && info.short.includes(" · ")) {
    const [kit, unitName] = info.short.split(" · ");
    return { text: `${num(n)} ${plural(lowerFirst(kit))} for ${unitName}`, many: true };
  }
  return { text: `${num(n)} × ${subject}`, many: true };
}

/** The stock move sentence: kind (when known), quantity, from / to places and the device that carried it. */
function stockMove(e: EventInput, S: string, info: CodeInfo | null): string {
  const k = changed(e, "kind") ?? changed(e, "move_kind");
  const to = fact(e, "to_label", "to", "to_name", "to_location", "to_location_id");
  const from = fact(e, "from_label", "from", "from_name", "from_location", "from_location_id");
  const qty = numFact(e, "qty", "quantity");
  const unit = fact(e, "unit", "uom");
  const by = noRole(fact(e, "device", "by"));
  const tail = by ? ` by ${by}` : "";
  if (k === "adjust") return qty !== null ? `Count of ${low(S)} corrected by ${qty > 0 ? "+" : ""}${reading(qty, unit).replace(/^-/, "−")}` : `${S} had its count corrected`;
  const lead = howMany(S, info, qty, unit);
  const was = lead.many ? "were" : "was";
  const L = lead.text;
  if (k === "receive" || k === "return") return `${L} came ${k === "return" ? "back " : ""}into stock${to ? ` at ${to}` : ""}${tail}`;
  if (k === "issue") return `${L} ${was} taken for a build${from ? ` from ${from}` : ""}${tail}`;
  if (k === "ship") return `${L} ${was} shipped${to ? ` to ${to}` : ""}${tail}`;
  if (from && to) return `${L} moved from ${from} to ${to}${tail}`;
  if (to) return `${L} moved to ${to}${tail}`;
  if (from) return `${L} moved out of ${from}${tail}`;
  return `${L} ${was} moved${tail}`;
}

const SCAN_VERB: Record<string, string> = { checkin: "was checked in", checkout: "was checked out", lookup: "was looked up", sighting: "was seen by a reader", inventory: "was counted", count: "was counted" };

function scanSentence(e: EventInput, S: string, info: CodeInfo | null): string {
  const where = fact(e, "location_label", "location", "location_name");
  const k = changed(e, "scan_kind") ?? changed(e, "kind");
  const by = noRole(fact(e, "device"));
  const verb = (typeof k === "string" && SCAN_VERB[k]) || "was scanned";
  const who = info?.kind === "qr" ? `The QR label on ${info.short.replace(/^QR label · /, "")}` : S;
  return `${who} ${verb}${where ? ` at ${where}` : ""}${by ? ` by ${by}` : ""}`;
}

/** The part that went in, without the unit when the unit is the subject ("Lens panel 3", not "Lens panel 3 · P3 #0093"). */
function childOf(e: EventInput, info: CodeInfo | null): { name: string; lot: boolean } {
  for (const key of ["child_label", "child"]) {
    const v = changed(e, key);
    if (typeof v !== "string" || !v.trim()) continue;
    const c = explainCode(v.trim());
    if (c?.kind === "uuid") continue;
    if (!c) return { name: v.trim(), lot: false };
    const [head, rest] = c.short.split(" · ");
    const sameUnit = !!rest && !!c.unit && c.unit === info?.unit;
    return { name: sameUnit ? head : c.short.replace(" · ", " for "), lot: c.kind === "lot" };
  }
  return { name: "", lot: false };
}

function genealogy(e: EventInput, subject: string, info: CodeInfo | null): string {
  const child = childOf(e, info);
  const k = changed(e, "kind");
  if (!child.name) return k === "remove" ? `A part was taken out of ${subject}` : `A part was fitted to ${subject}`;
  const C = cap(child.name);
  if (k === "remove") return `${C} was taken out of ${subject}`;
  return k === "consume" || (child.lot && k !== "install") ? `${C} was used in ${subject}` : `${C} was fitted to ${subject}`;
}

/** "<serial> <name>" or a bare dotted name ("X04R1.sim4.terraform.cells_within_tol_pct") → [what, on whom]. */
function measured(label: string, S: string, info: CodeInfo | null): [string, string] {
  if (info?.kind === "measurement") {
    const [what, on = ""] = info.short.split(" · ");
    return [what, on];
  }
  const parts = label.split(/\s+/).filter(Boolean);
  const name = parts.pop() ?? "";
  if (!/^[A-Za-z0-9]+(?:[._][A-Za-z0-9]+)+$/.test(name)) return [S, ""];
  const on = parts.length ? explainCode(parts.join(" "))?.short ?? parts.join(" ") : "";
  return [measureLabel(name), on];
}

function measurement(e: EventInput, S: string, info: CodeInfo | null): string {
  const [what, unitName] = measured((e.label ?? "").trim(), S, info);
  const v = numFact(e, "value");
  const verdict = verdictOf(changed(e, "pass") ?? changed(e, "result"));
  const on = unitName ? ` on ${unitName}` : "";
  if (v === null) return `${what} was measured${on}${verdict ? ` (${verdict})` : ""}`;
  // Check-style names ("Lens panels fitted") read as a result, readings ("Station cycle time") as measured.
  const check = /\b(fitted|closed|installed|done|ok|present)$/i.test(what);
  return `${what}${check ? "" : " measured"}${on}: ${reading(v, fact(e, "unit", "uom"))}${verdict ? ` · ${verdict}` : ""}`;
}

function stepSentence(e: EventInput, S: string, info: CodeInfo | null): string {
  const verdict = verdictOf(changed(e, "result") ?? changed(e, "pass"));
  const p = info?.kind === "step" && info.step ? stepParts(info.step) : null;
  const who = info?.kind === "step" ? info.of ?? info.short.split(" · ").pop() ?? S : S;
  if (!p) return `${S} went through a build step${verdict ? ` (${verdict})` : ""}`;
  if (p.type === "station") {
    const st = lowerFirst(p.label);
    return verdict === "passed" ? `${who} cleared the ${st}` : verdict === "failed" ? `${who} failed at the ${st}` : `${who} went through the ${st}`;
  }
  if (p.type === "test") return verdict === "passed" || verdict === "failed" ? `${who} ${verdict} its ${lowerFirst(p.what)}` : `${who} had its ${lowerFirst(p.what)}`;
  if (p.type === "install") return `${cap(p.what)} was fitted to ${who}${verdict && verdict !== "passed" ? ` (${verdict})` : ""}`;
  // (v4) A sub-assembly's own build names it once: "P3 #0097: black box build step 5 passed", not "Black box · P3 #0097: step 5 of the black box build".
  const [head, unit] = who.split(" · ");
  if (unit && head.toLowerCase() === p.what.toLowerCase()) return `${unit}: ${lowerFirst(p.what)} build${p.n ? ` step ${p.n}` : ""} ${verdict || "done"}`;
  const what = p.n ? `step ${p.n} of the ${p.what} build` : `the ${p.what} build`;
  return `${who}: ${what} ${verdict || "done"}`;
}

const SERIAL_STEPS: Record<string, string> = {
  planned: "was planned",
  in_build: "went on the line",
  built: "was built",
  tested: "passed its end-of-line test",
  shipped: "was shipped",
  in_transit: "is on the way to its site",
  in_deployment: "arrived on site for setup",
  installed: "was installed",
  operating: "started operating",
  returned: "was returned",
  retired: "was retired",
};

const LOT_STEPS: Record<string, string> = {
  expected: "is expected",
  received: "was received",
  quarantined: "was put on hold",
  released: "was released for builds",
  scrapped: "was scrapped",
};

function statusVerb(kind: string, s: string, info: CodeInfo | null, subject: string): string {
  if (kind === "lot" && s === "consumed") {
    const kit = info?.kind === "lot" ? info.short.split(" · ")[0] : subject;
    return info?.unit ? `${kit} was used in P3 #${info.unit}` : `${cap(subject)} was used up`;
  }
  if (kind === "lot" && LOT_STEPS[s]) return `${cap(subject)} ${LOT_STEPS[s]}`;
  if (kind === "serial" && SERIAL_STEPS[s]) return `${cap(subject)} ${SERIAL_STEPS[s]}`;
  if (kind === "work_order") {
    const b = cap(subject);
    if (s === "in_progress") return `${b} started`;
    if (s === "complete") return `${b} finished`;
    if (s === "cancelled") return `${b} was cancelled`;
  }
  if (kind === "part_revision" && s === "released") return `${cap(subject)} was released for builds`;
  const w = statusWord(kind, s);
  return `${cap(subject)} is now ${w.label.toLowerCase()}`;
}

/** `s.replace(/\s*\(.*\)$/, "")` in linear time: from the first "(" after the last line break, when `s` ends in ")". */
function noParenTail(s: string): string {
  if (!s.endsWith(")")) return s;
  const open = s.indexOf("(", Math.max(s.lastIndexOf("\n"), s.lastIndexOf("\r"), s.lastIndexOf("\u2028"), s.lastIndexOf("\u2029")) + 1);
  return open < 0 ? s : s.slice(0, open).trimEnd();
}

/** Who an API key is for, from its label: a simulation by name, an app by machine, anything else quoted. */
function keyOwner(label: string): string {
  const base = noParenTail(label).split(/\s+/)[0];
  if (/^heartbeat-/.test(base)) return `the ${agentName(base)} heartbeat`;
  const sc = scenarioInfo(base);
  if (sc) return `the ${sc.name}`;
  if (/^Omega Star \(/.test(label)) return agentName(label.replace(/\)$/, ")#000000"));
  if (/(^|-)sim(-\d+)?$/.test(base)) return agentName(base);
  return `“${label}”`;
}

/**
 * (v4) A fault by its own words (the record's title, else its description's first sentence), so the event,
 * the fault page and Tuesday call it one thing; the location label stays a "Where" fact. "" when unknown.
 */
function faultName(e: EventInput): string {
  for (const k of ["title", "description"]) {
    const v = changed(e, k);
    if (typeof v !== "string" || !v.trim()) continue;
    const t = cleanLabel(v.trim());
    const first = k === "description" ? (t.match(/^[^.!?]{8,}?[.!?](?=\s|$)/)?.[0] ?? t).replace(/[.]$/, "") : t;
    return first.length > 90 ? `${first.slice(0, 89).trimEnd()}…` : first;
  }
  return "";
}

const CHECK = /^Checklist ([A-Z0-9-]+): (\w+)$/;
const HEARTBEAT = /^Heartbeat: (\w+)$/;

/** One sentence for an event. */
export function eventSentence(input: EventInput): EventText {
  const e: EventInput = input && typeof input === "object" ? input : { action: "" };
  const who = describeActor(e.actor ?? null);
  try {
    return sentence(e, who);
  } catch {
    return { text: e.summary || "Something changed", subject: "", code: null, who, isSim: false };
  }
}

function sentence(e: EventInput, who: ActorText): EventText {
  const action = e.action ?? "";
  const [kindRaw, verb = ""] = action.split(".");
  const kind = e.entity_type || kindRaw;
  const label = (e.label ?? "").trim();
  const info = explainCode(label);
  const subject = e.subject?.trim() || subjectOf(label, info, kind);
  const S = cap(subject);
  const code = info && info.kind !== "uuid" ? label : null;
  const isSim = (info?.isSim ?? false) || who.kind === "sim" || !!e.scenario;
  const out = (text: string): EventText => ({ text: text.replace(/\s+/g, " ").trim(), subject, code, who, isSim });
  const status = changed(e, "status");
  const kw = kindWord(kind).label;

  switch (action) {
    case "lot.created":
      return out(`${S} was received`);
    case "lot.status_changed":
    case "serial.status_changed":
    case "work_order.started":
    case "work_order.completed":
    case "work_order.cancelled":
    case "part_revision.released":
      if (typeof status === "string") return out(statusVerb(kind, status, info, subject));
      break;
    case "serial.created":
      return out(`${S} got its serial number`);
    case "work_order.created":
      return out(`${S} was planned`);
    case "stock_move.recorded":
      return out(stockMove(e, S, info));
    case "scan.recorded":
      return out(scanSentence(e, S, info));
    case "genealogy_event.recorded":
      return out(genealogy(e, subject, info));
    case "genealogy_event.deleted":
      return out(`A build history entry${info ? ` of ${subject}` : ""} was removed`);
    case "measurement.created":
      return out(measurement(e, S, info));
    case "step_execution.created":
      return out(stepSentence(e, S, info));
    case "person.signed_in":
      return out(`${fact(e, "name") || (label ? shortenCodes(label) : "Someone")} signed in`);
    case "person.synced":
      return out(label ? `${shortenCodes(label)}'s profile was updated from the company directory` : "A profile was updated from the company directory");
    case "ncr.dispositioned": {
      const d = changed(e, "disposition");
      return out(`Quality problem${info || label ? ` ${info ? info.short : `“${label}”`}` : ""}: ${typeof d === "string" ? `${statusWord("ncr", d, "disposition").label.toLowerCase()} decided` : "decision made"}`);
    }
    case "commissioning.created":
      return out(`Commissioning of ${subject} started`);
    case "commissioning.completed":
      return out(status === "failed" ? `${S} failed commissioning` : `${S} was commissioned`);
    case "commissioning.ems_linked":
    case "ems_link.created":
      return out(`${S} was linked to EMS`);
    case "commissioning.item_recorded": {
      const m = (e.summary ?? "").match(CHECK);
      if (m) {
        const check = checkWords(m[1]);
        const r = statusWord("check", m[2]);
        return out(`${S} ${m[2] === "pass" ? "passed" : m[2] === "fail" ? "failed" : `got “${r.label.toLowerCase()}” on`} the ${check} check`);
      }
      return out(`A commissioning check was recorded for ${subject}`);
    }
    case "provisioning.created":
      return out(`${S} was set up to enroll with EMS`);
    case "provisioning.scanned":
      return out(`${S}'s QR label was scanned on site`);
    case "provisioning.enrolled":
      return out(`${S} was enrolled with EMS`);
    case "provisioning.failed":
      return out(`${S} failed to enroll with EMS`);
    case "provisioning.retired":
      return out(`An old EMS enrollment of ${subject} was retired`);
    case "vehicle_position.recorded":
      return out(info?.kind === "vehicle_position" ? `${cap(low(info.short.replace(/ position$/, "")))} reported its position` : `${S} reported its position`);
    case "shipment.created":
      return out(`${S} was booked`);
    case "shipment.departed":
      return out(`${S} left for the site`);
    case "shipment.arrived":
      return out(`${S} arrived at the site`);
    case "machine.heartbeat": {
      const m = (e.summary ?? "").match(HEARTBEAT);
      const machine = info && info.kind !== "uuid" ? info.short : label;
      return out(`${machine || "A machine"} checked in${m ? ` (${statusWord("machine", m[1]).label.toLowerCase()})` : ""}`);
    }
    case "installed_asset.installed":
      if (!label) return out("A unit was installed");
      return out(info?.kind === "installed" ? `${info.short.replace(" at ", " was installed at ")}` : `${S} was installed`);
    case "fault.acknowledged":
    case "fault.closed":
    case "fault.resolved":
    {
      const done = action === "fault.acknowledged" ? "acknowledged" : "closed";
      const own = faultName(e);
      const name = own || (info && info.kind !== "uuid" ? info.short : label ? `“${label}”` : "");
      return out(name ? `Fault ${done}: ${name}` : `A fault was ${done}`);
    }
    case "installed_asset.removed":
      return out(`${S} was removed`);
    case "fault.created":
      return out(`Fault reported: ${faultName(e) || subject}`);
    case "oauth_client.authorized":
    case "oauth_client.registered": {
      const base = label.replace(/#[0-9a-f]{6,}$/i, "").trim();
      const host = base.match(/^Omega Star \(([^)]+)\)$/)?.[1];
      const app = host ? `Omega Star on ${host}` : base ? agentName(base) : "";
      const named = app && (host || app !== base) ? app : base ? `“${base}”` : "";
      if (action === "oauth_client.registered") return out(named ? `${named} asked to sign in` : "An app asked to sign in");
      return out(named ? `${named} was allowed to sign in` : "An app was allowed to sign in");
    }
    case "ncr.created":
      return out(`Quality problem reported: ${subject}`);
    case "document.created":
      return out(label ? `Document “${shortenCodes(cleanLabel(label))}” was added` : "A document was added");
    case "blob.created": {
      const f = explainCode(label);
      return out(f?.kind === "other" && /log|report|video/i.test(f.short) ? `${f.short} was uploaded` : label ? `File “${label}” was uploaded` : "A file was uploaded");
    }
    case "intelligence.read":
      return out("Opened an Intelligence summary");
    case "api_key.created":
      return out(label ? `New API key for ${keyOwner(label)}` : "A new API key was created");
    case "api_key.revoked":
      return out(label ? `API key for ${keyOwner(label)} was revoked` : "An API key was revoked");
  }

  const op = e.op ?? (/(created|added|installed)$/.test(verb) ? "add" : /(deleted|removed|retired)$/.test(verb) ? "remove" : "edit");
  // The rest: "New station: Bench 3", "Removed machine: “CW-TEST-…”", "P3 #0008 was updated (additional details)".
  const named = info && info.kind !== "uuid" ? info.short : label ? `“${shortenCodes(cleanLabel(label))}”` : "";
  const kwl = /^[A-Z]{2,}/.test(kw) ? kw : kw.toLowerCase();
  const some = `${article(kwl)} ${kwl}`;
  if (op === "add") return out(named ? `New ${kwl}: ${named}` : `${some} was added`);
  if (op === "remove") return out(named ? `Removed ${kwl}: ${named}` : `${some} was removed`);
  const disp = kind === "ncr" ? changed(e, "disposition") : null;
  if (typeof disp === "string") return out(`Quality problem${named ? ` ${named}` : ""}: ${statusWord("ncr", disp, "disposition").label.toLowerCase()} decided`);
  if (kind === "ncr" && typeof status === "string") return out(`Quality problem${named ? ` ${named}` : ""} is now ${statusWord("ncr", status).label.toLowerCase()}`);
  if (typeof status === "string") return out(statusVerb(kind, status, info, subject));
  const lead = info && info.kind !== "uuid" ? S : named ? `${kw} ${named}` : some;
  const fields = (e.changes ?? []).map((c) => c.field).filter((f) => f !== "updated_at");
  if (fields.length) {
    const names = fields.slice(0, 3).map((f) => fieldLabel(f, kind).toLowerCase());
    const more = fields.length > 3 ? ` and ${fields.length - 3} more` : "";
    return out(`${lead} was updated (${names.join(", ")}${more})`);
  }
  return out(op === "event" ? `${lead}: ${e.summary ? lowerFirst(shortenCodes(e.summary)) : verb.replace(/_/g, " ")}` : `${lead} was updated`);
}

/** One field change in words: { label: "Status", from: "Received", to: "Used in a build" }. */
export function changeText(entity: string, c: { field: string; from?: unknown; to?: unknown }): { label: string; from: string; to: string } {
  const from = valueText(c.field, c.from, entity).text;
  const to = valueText(c.field, c.to, entity).text;
  const note = (v: unknown) => {
    const x = typeof v === "string" ? explainCode(v) : null;
    return x?.kind === "sim_step" ? x.short : null;
  };
  return { label: fieldLabel(c.field, entity), from: note(c.from) ?? from, to: note(c.to) ?? to };
}

export interface EventBurst<T extends EventInput> {
  /** The newest event of the burst (its sentence leads). */
  first: T;
  events: T[];
  /** "Frame + brackets kit for P3 #0088 was moved 4 times" for a burst, else the one sentence. */
  text: string;
}

/** True when two events were done by the same actor (name, kind and on-behalf-of person), e.g. to drop a repeated actor line. */
export function sameActor(a: EventInput | null | undefined, b: EventInput | null | undefined): boolean {
  if (!a || !b) return false;
  const key = (e: EventInput) => [e.actor?.kind ?? "", e.actor?.name ?? "", e.actor?.on_behalf_of ?? e.actor?.onBehalfOf ?? ""].join("\u0000");
  return key(a) === key(b);
}

/**
 * Collapse runs of the same sentence by the same actor within `windowMs` (default 10 min) into one line,
 * so five identical stock moves of one kit read as one, while moves between different places stay apart.
 * Input newest first; needs `at`.
 */
export function groupBursts<T extends EventInput & { at?: string | null }>(events: readonly T[], windowMs = 10 * 60_000): EventBurst<T>[] {
  const out: EventBurst<T>[] = [];
  let prevText = "";
  for (const e of events) {
    const last = out[out.length - 1];
    const prev = last?.events[last.events.length - 1];
    const text = eventSentence(e).text;
    const same = prev && text === prevText && (prev.actor?.name ?? "") === (e.actor?.name ?? "")
      && Math.abs(Date.parse(prev.at ?? "") - Date.parse(e.at ?? "")) <= windowMs;
    prevText = text;
    if (same && last) last.events.push(e);
    else out.push({ first: e, events: [e], text: "" });
  }
  for (const b of out) {
    const s = eventSentence(b.first).text;
    b.text = b.events.length > 1 ? `${s} ${b.events.length === 2 ? "twice" : `${b.events.length} times`}` : s;
  }
  return out;
}

/**
 * The Overview's fold: one line per action + actor across subjects, interleaved rows included, so 36 stock
 * moves by the Dodo simulation read "Wiring harness for P3 #0094 moved to Bench 3 and 35 more stock moves".
 * Input newest first; a row joins its action + actor's open group when within `windowMs` of its newest row.
 */
export function foldByAction<T extends EventInput & { at?: string | null }>(events: readonly T[], windowMs = 60 * 60_000): EventBurst<T>[] {
  const out: EventBurst<T>[] = [];
  const open = new Map<string, EventBurst<T>>();
  for (const e of events) {
    const key = `${e.action}\u0000${e.actor?.name ?? ""}\u0000${e.actor?.on_behalf_of ?? e.actor?.onBehalfOf ?? ""}`;
    const g = open.get(key);
    const newest = g?.events[g.events.length - 1];
    if (g && newest && Math.abs(Date.parse(newest.at ?? "") - Date.parse(e.at ?? "")) <= windowMs) g.events.push(e);
    else {
      const b: EventBurst<T> = { first: e, events: [e], text: "" };
      out.push(b);
      open.set(key, b);
    }
  }
  for (const b of out) {
    const s = eventSentence(b.first).text;
    const more = b.events.length - 1;
    const noun = kindWord(b.first.entity_type || b.first.action.split(".")[0]).label.toLowerCase();
    b.text = more ? `${s} and ${more} more ${more === 1 ? noun : plural(noun)}` : s;
  }
  return out;
}

export interface RecordEventContext {
  /** The subject's handle (lot code, serial number…), as ChangeWatch would label it. */
  label?: string | null;
  /** Resolves a record id (location, lot, serial) to a display name; unresolved ids are dropped. */
  name?(id: string): string | null | undefined;
  actor?: ActorInput | null;
}

type Row = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * A child-fact row from the REST lists (`/stock-moves`, `/scans`, `/step-executions`, `/measurements`,
 * `/genealogy-events`) as an `EventInput` + `at`, so record pages can merge them into Activity and render
 * them with `EventLine` in the same words ChangeWatch uses. `null` for other types.
 */
export function recordEvent(type: string, row: Row | null | undefined, ctx: RecordEventContext = {}): (EventInput & { at: string | null }) | null {
  if (!row || typeof row !== "object") return null;
  const nm = (id: unknown) => (typeof id === "string" ? ctx.name?.(id) ?? null : null);
  const meta = (row.meta && typeof row.meta === "object" ? row.meta : {}) as Row;
  const base = { entity_type: type, actor: ctx.actor ?? null, at: s(row.occurred_at) ?? s(row.recorded_at), scenario: s(row.scenario) ?? s(meta.scenario) };
  const label = s(ctx.label);
  switch (type) {
    case "stock_move":
      return { ...base, action: "stock_move.recorded", label, facts: { kind: row.kind, qty: row.qty, unit: row.uom ?? row.unit, from_label: nm(row.from_location_id), to_label: nm(row.to_location_id) } };
    case "scan":
      return { ...base, action: "scan.recorded", label: label ?? s(row.payload), facts: { scan_kind: row.kind, location_label: nm(row.location_id), device: s(row.device) ?? s(meta.device) } };
    case "step_execution":
      return { ...base, action: "step_execution.created", label: [label, s(row.step_code)].filter(Boolean).join(" ") || null, facts: { result: row.result } };
    case "measurement":
      return { ...base, action: "measurement.created", label: [label, s(row.name)].filter(Boolean).join(" ") || null, facts: { value: row.value, unit: row.unit, pass: row.pass } };
    case "genealogy_event":
      return { ...base, action: "genealogy_event.recorded", label, facts: { kind: row.kind, qty: row.qty, child_label: nm(row.child_id) } };
    default:
      return null;
  }
}
