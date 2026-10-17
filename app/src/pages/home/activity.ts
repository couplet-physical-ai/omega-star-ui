// "What changed" on the Overview: audit rows as one human sentence each (ui/human eventSentence),
// with the subject named from the mirror (an audit row carries ids, not names), and bursts folded
// so six stock moves by the manufacturing sim read as one line. Pure; SpaceDashboard draws it.

import type { Commissioning, EmsLink, Fault, FunctionalLocation, Lot, Machine, Part, Site, WorkOrder } from "../../omega/data/types";
import type { PageRef } from "../../omega/types";
import { ENTITY_TYPES } from "../../shell/deepLink";
import { eventSentence, explainCode, isSimulated, kindWord, parseSimNote, stepLabel, type ActorInput } from "../../ui/human";
import { distinctUnitNames } from "../../ui/human/helpers";
import { checkLabel, chipCode, emsSiteName, machineLabel, serialOfWo, siteName, unitName, withoutSimTail } from "./words";

export interface AuditEvent {
  seq: number;
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  payload: Record<string, unknown> | null;
  person_id: string | null;
  agent_id: string | null;
  occurred_at: string;
}

/** The mirrored rows an audit row's ids are named from. */
export interface ActivitySource {
  sites?: readonly Site[];
  lots?: readonly Lot[];
  parts?: readonly Part[];
  work_orders?: readonly WorkOrder[];
  commissionings?: readonly Commissioning[];
  ems_links?: readonly EmsLink[];
  faults?: readonly Fault[];
  machines?: readonly Machine[];
  locations?: readonly { id: string; name?: string; code?: string }[];
  functional_locations?: readonly Pick<FunctionalLocation, "id" | "code">[];
  people?: readonly { id: string; name: string; email: string }[];
  agents?: readonly { id: string; name: string; kind: string }[];
}

type ById<T> = Map<string, T>;
const byId = <T extends { id: string }>(rows: readonly T[] | undefined): ById<T> => new Map((rows ?? []).map((r) => [r.id, r]));

/** Lookups built once per mirror change. */
export interface Lookups {
  sites: ById<Site>;
  lots: ById<Lot>;
  parts: ById<Part>;
  wos: ById<WorkOrder>;
  woBySerial: Map<string, string>;
  comms: ById<Commissioning>;
  links: ById<EmsLink>;
  linkBySerial: Map<string, EmsLink>;
  faults: ById<Fault>;
  machines: ById<Machine>;
  places: Map<string, string>;
  slots: Map<string, string>;
  people: Map<string, string>;
  agents: Map<string, { name: string; kind: string }>;
  /** Unit names told apart where runs reuse a number in one list ("P3 #0001 · Live demo 2"), set by activityRows. */
  names?: ReadonlyMap<string, string>;
}

export function lookups(s: ActivitySource): Lookups {
  const woBySerial = new Map<string, string>();
  for (const w of s.work_orders ?? []) if (w.serial_id && serialOfWo(w.wo_number)) woBySerial.set(w.serial_id, serialOfWo(w.wo_number)!);
  const linkBySerial = new Map<string, EmsLink>();
  for (const l of s.ems_links ?? []) if (!linkBySerial.has(l.serial_id) || l.active) linkBySerial.set(l.serial_id, l);
  return {
    sites: byId(s.sites),
    lots: byId(s.lots),
    parts: byId(s.parts),
    wos: byId(s.work_orders),
    woBySerial,
    comms: byId(s.commissionings),
    links: byId(s.ems_links),
    linkBySerial,
    faults: byId(s.faults),
    machines: byId(s.machines),
    places: new Map((s.locations ?? []).map((l) => [l.id, (l.name || l.code || "").trim()])),
    slots: new Map((s.functional_locations ?? []).map((f) => [f.id, f.code])),
    people: new Map((s.people ?? []).map((p) => [p.id, p.name || p.email])),
    agents: new Map((s.agents ?? []).map((a) => [a.id, { name: a.name, kind: a.kind }])),
  };
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

/** The serial code a sim note or reference names: "mideast-deployment-sim/X04R1:X04R1-P3-SIM-0007:0063" → "X04R1-P3-SIM-0007". */
const SIM_REF = /([a-z0-9-]+(?:\/[A-Za-z0-9-]+)?):([A-Z0-9][A-Z0-9-]+):(\d+)/;
const refOf = (p: Record<string, unknown>) => (str(p.note) || str(p.notes) || str(p.reference)).match(SIM_REF);

/** A unit by serial id: its code when the mirror knows it (from its work order), else "P3 #0005" from its EMS id. */
function unitOf(L: Lookups, serialId: unknown): string {
  const id = str(serialId);
  if (!id) return "";
  const code = L.woBySerial.get(id);
  if (code) return code;
  const link = L.linkBySerial.get(id);
  const info = link ? explainCode(link.ems_system_id) : null;
  return info?.unit ? `P3 #${info.unit}` : "";
}

const placeOf = (L: Lookups, id: unknown) => L.places.get(str(id)) ?? "";
const siteOf = (L: Lookups, id: unknown) => siteName(L.sites.get(str(id)));

/** What the row is about, as a code (for the Code chip and the kit's wording) or a name. */
function subject(e: AuditEvent, L: Lookups): string {
  const p = e.payload ?? {};
  const ref = refOf(p);
  switch (e.entity_type) {
    case "lot":
      return str(p.lot_code) || L.lots.get(e.entity_id)?.lot_code || "";
    case "stock_move":
      return L.lots.get(str(p.lot_id))?.lot_code || unitOf(L, p.serial_id) || (ref?.[2] ?? "");
    case "work_order":
      return str(p.wo_number) || L.wos.get(e.entity_id)?.wo_number || "";
    case "serial":
      return str(p.serial_no) || (ref?.[2] ?? "") || unitOf(L, e.entity_id);
    case "commissioning": {
      const c = L.comms.get(e.entity_id);
      return unitOf(L, c?.serial_id ?? p.serial_id) || (c?.ems_link_id ? unitOf(L, L.links.get(c.ems_link_id)?.serial_id) : "");
    }
    case "installed_asset":
    case "ems_link":
    case "measurement":
      return unitOf(L, p.serial_id) || (ref?.[2] ?? "");
    case "step_execution":
      return (ref?.[2] ?? "") || unitOf(L, p.serial_id);
    case "scan":
      return str(p.entity_type) === "serial" ? unitOf(L, p.entity_id) : L.lots.get(str(p.entity_id))?.lot_code ?? "";
    case "fault":
      return withoutSimTail(str(p.title) || L.faults.get(e.entity_id)?.title || "");
    case "ncr":
      return str(p.ncr_number) || str(p.title);
    case "site":
      return siteName(str(p.name) || str(p.code) ? { name: str(p.name), code: str(p.code) } : L.sites.get(e.entity_id));
    case "part":
      return str(p.name) || L.parts.get(e.entity_id)?.name || str(p.part_number);
    case "machine": {
      const m = L.machines.get(e.entity_id);
      return m ? m.name : str(p.name);
    }
    default:
      return str(p.code) || str(p.name) || str(p.title);
  }
}

/** The person or agent behind a row, as the kit's Who reads it. */
export function actorOf(e: Pick<AuditEvent, "person_id" | "agent_id">, L: Lookups): ActorInput {
  const person = (e.person_id && L.people.get(e.person_id)) || null;
  const agent = (e.agent_id && L.agents.get(e.agent_id)) || null;
  if (agent) return { kind: "agent", name: agent.name, agentKind: agent.kind, onBehalfOf: person };
  if (person) return { kind: "person", name: person };
  return { kind: "system" };
}

/** The simulation the row came from: its payload's scenario, or the sim reference it carries. */
function scenarioOf(e: AuditEvent): string | null {
  const p = e.payload ?? {};
  const attrs = (p.attrs && typeof p.attrs === "object" ? p.attrs : {}) as Record<string, unknown>;
  return str(p.scenario) || str(attrs.scenario) || refOf(p)?.[1] || null;
}

const verdict = (s: string) => (/^(pass|passed|ok)$/i.test(s) ? "passed" : /^(fail|failed)$/i.test(s) ? "failed" : "");

/** Sentences the kit words poorly for audit rows ("Installed unit was installed"): ours, with the place. */
function ownSentence(e: AuditEvent, S: string, L: Lookups): string | null {
  const p = e.payload ?? {};
  const unit = L.names?.get(S) || unitName(S) || "A unit";
  switch (e.action) {
    case "installed_asset.installed": {
      const slot = explainCode(L.slots.get(str(p.functional_location_id)) ?? "");
      const site = siteOf(L, p.site_id);
      return `${unit} was installed${slot?.kind === "position" ? ` in ${slot.short.toLowerCase()}` : ""}${site ? ` at ${site}` : ""}`;
    }
    case "commissioning.item_recorded": {
      const code = str(p.code);
      if (!code) return null;
      const v = verdict(str(p.status));
      const check = checkLabel(code);
      return v ? `${unit} ${v} the ${(/^[A-Z][a-z]/.test(check) ? check.charAt(0).toLowerCase() + check.slice(1) : check)} check` : `${check} check on ${unit}: ${str(p.status).replace(/_/g, " ") || "recorded"}`;
    }
    case "commissioning.created":
    case "commissioning.completed": {
      const c = L.comms.get(e.entity_id);
      const site = siteOf(L, c?.site_id ?? p.site_id);
      const at = site ? ` at ${site}` : "";
      if (e.action === "commissioning.created") return `Commissioning of ${L.names?.get(S) || unitName(S) || "a unit"} started${at}`;
      return str(p.status) === "failed" ? `${unit} failed commissioning${at}` : `${unit} finished commissioning${at}`;
    }
    case "commissioning.ems_linked":
    case "ems_link.created": {
      const ems = str(p.ems_site_id);
      return `${unit} was linked to ${ems ? emsSiteName(ems, [...L.sites.values()]) : "its site EMS"}`;
    }
    case "step_execution.created": {
      // The step by name, as the traveler says it ("Build black box · step 5"), never the sim's global step number (R1 #10).
      const note = parseSimNote(str(p.notes));
      const code = str(p.step_code);
      const v = verdict(str(p.result));
      return `${unit}: ${code ? stepLabel(code) : "a build step"} ${v === "failed" ? "failed" : "done"}${note?.actor ? ` by ${note.actor}` : ""}`;
    }
    case "fault.created": {
      const site = siteOf(L, p.site_id);
      return `Fault reported${site ? ` at ${site}` : ""}${S ? `: ${withoutSimTail(S)}` : ""}`;
    }
    case "part_revision.created":
    case "part_revision.released": {
      const part = L.parts.get(str(p.part_id))?.name ?? "a part";
      const rev = str(p.rev) || "?";
      return e.action.endsWith("released") ? `Revision ${rev} of ${part} was released for builds` : `Revision ${rev} of ${part} was drafted`;
    }
    case "machine.heartbeat": {
      const m = L.machines.get(e.entity_id);
      const st = str(p.status);
      return `${m ? machineLabel(m) : S || "A machine"} checked in${st ? ` (${st})` : ""}`;
    }
  }
  return null;
}

export interface ActivityRow {
  id: string;
  text: string;
  /** The subject's code, for a Code chip (null when the subject is a name). */
  code: string | null;
  sim: boolean;
  scenario: string | null;
  actor: ActorInput;
  at: string;
  to: PageRef | null;
  /** Rows folded into this one (same change by the same writer within 10 min), including it. */
  count: number;
  /** What the folded rows are, plural: "stock moves". */
  noun: string;
  /** The sentence couldn't name its subject ("A unit finished commissioning"): left out of short lists (R1 #27). */
  vague: boolean;
}

const LINKABLE = new Set<string>(ENTITY_TYPES);
const entity = (type: string, id: string): PageRef => ({ kind: "os.entity", params: { type, id } });

/** Where a row opens: its record, or the record it is about (a stock move opens its lot, a step its unit). */
function targetOf(e: AuditEvent): PageRef | null {
  if (/deleted|removed/.test(e.action)) return null;
  const p = e.payload ?? {};
  if (LINKABLE.has(e.entity_type)) return entity(e.entity_type, e.entity_id);
  if (e.entity_type === "stock_move" && str(p.lot_id)) return entity("lot", str(p.lot_id));
  if (str(p.serial_id) && LINKABLE.has("serial")) return entity("serial", str(p.serial_id));
  return null;
}

/** What a folded row counts, [one, many]. */
const NOUN: Record<string, [string, string]> = {
  "commissioning.item_recorded": ["check", "checks"],
  "machine.heartbeat": ["check-in", "check-ins"],
  "step_execution.created": ["build step", "build steps"],
  "stock_move.recorded": ["stock move", "stock moves"],
  "scan.recorded": ["scan", "scans"],
  "measurement.created": ["measurement", "measurements"],
  "measurement.recorded": ["measurement", "measurements"],
  "fault.created": ["new fault", "new faults"],
  "serial.status_changed": ["unit moved on", "units moved on"],
  "serial.created": ["new serial", "new serials"],
  "lot.created": ["new lot", "new lots"],
  "lot.status_changed": ["lot change", "lot changes"],
  "work_order.created": ["new build", "new builds"],
};
const ONE = new Map(Object.values(NOUN).map(([one, many]) => [many, one]));
/** "stock moves", "lot changes", else "<kind> changes". */
const nounOf = (e: AuditEvent) => NOUN[e.action]?.[1] ?? `${kindWord(e.entity_type).label.toLowerCase()} changes`;
const singular = (noun: string) => ONE.get(noun) ?? noun.replace(/ changes$/, " change");

/** One audit row in words. */
export function activityRow(e: AuditEvent, L: Lookups): ActivityRow {
  const p = e.payload ?? {};
  const S = subject(e, L);
  const info = S ? explainCode(S) : null;
  const actor = actorOf(e, L);
  const scenario = scenarioOf(e);
  const own = ownSentence(e, S, L);
  const facts =
    e.entity_type === "stock_move"
      ? { kind: str(p.kind), qty: p.qty, to_label: placeOf(L, p.to_location_id), from_label: placeOf(L, p.from_location_id) }
      : null;
  const s = eventSentence({ action: e.action, entity_type: e.entity_type, label: S, payload: p, facts, actor, scenario });
  const sim = s.isSim || !!scenario || isSimulated(p) || !!info?.isSim;
  const text = own ?? s.text;
  return {
    id: e.id,
    text,
    vague: VAGUE.test(text),
    code: info && info.kind !== "uuid" && info.kind !== "other" ? chipCode(S) : null,
    sim,
    scenario,
    actor,
    at: e.occurred_at,
    to: targetOf(e),
    count: 1,
    noun: nounOf(e),
  };
}

/** Placeholder subjects: the row names nothing a person could find. */
const VAGUE = /^(A unit|Commissioning of a unit)\b|\bof a part\b|\bunnamed site EMS\b/;

const actorKey = (e: AuditEvent) => `${e.person_id ?? ""}|${e.agent_id ?? ""}`;

/**
 * The newest rows of these types in words, newest first, with runs of the same change by the same
 * writer within `windowMs` folded into one ("… · and 5 more stock moves"). Unlike the kit's
 * groupBursts this folds across subjects: a sim moving six different kits is one line, not six.
 */
export function activityRows(
  events: readonly AuditEvent[],
  keep: (e: AuditEvent) => boolean,
  L: Lookups,
  max = 6,
  windowMs = 10 * 60_000,
): ActivityRow[] {
  const sorted = events.filter(keep).sort((a, b) => b.seq - a.seq);
  // Runs reuse unit numbers: where two in this list share one, both carry their run's name (R1 #22, R5 F9).
  const names = distinctUnitNames(sorted.slice(0, 200).map((e) => subject(e, L)).filter((x) => explainCode(x)?.kind === "serial"));
  L = { ...L, names };
  const out: { row: ActivityRow; last: AuditEvent }[] = [];
  // The newest row for each action + actor: a burst folds into it even when two kinds of change interleave.
  const open = new Map<string, { row: ActivityRow; last: AuditEvent }>();
  for (const e of sorted) {
    const key = `${e.action}|${actorKey(e)}`;
    const g = open.get(key);
    if (g && Math.abs(Date.parse(g.last.occurred_at) - Date.parse(e.occurred_at)) <= windowMs) {
      g.row.count += 1;
      g.last = e;
      continue;
    }
    if (out.length >= max) {
      // Full: keep folding into the rows already shown, but start no new one.
      continue;
    }
    const n = { row: activityRow(e, L), last: e };
    if (n.row.vague) continue;
    out.push(n);
    open.set(key, n);
  }
  return out.map((g) => g.row);
}

/** The words after a folded row's sentence: "and 5 more stock moves". */
export const foldedText = (r: Pick<ActivityRow, "count" | "noun">) => (r.count > 1 ? `and ${r.count - 1} more ${r.count === 2 ? singular(r.noun) : r.noun}` : "");
