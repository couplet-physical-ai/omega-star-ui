// The journey as a P3's six-step life (DESIGN §1.7): the server's ten stages folded into Parts → Build →
// Ship → Install → Commission → Operate, the one-line Now, and which step each timeline row belongs to. Pure.

import type { LifeStage, LifeState, Tone } from "../../../ui/flow";
import { commissioning, ems, lede, looseWords, partsCount, rootOf, stagesOf, vehicleName, where, type Provenance } from "./model";
import type { TlRow } from "./timeline";
import type { Journey, JourneyStage } from "./types";
import { siteCodeIn, stageLabel, unitTitle } from "./words";

export type StepKey = "procure" | "build" | "ship" | "deploy" | "commission" | "operate";

/** The six steps with the section id each one's `?section=` deep link uses. Labels = the kit's P3_LIFE. */
export const STEPS: readonly { key: StepKey; label: string; id: string }[] = [
  { key: "procure", label: "Parts", id: "parts" },
  { key: "build", label: "Build", id: "build" },
  { key: "ship", label: "Ship", id: "ship" },
  { key: "deploy", label: "Install", id: "install" },
  { key: "commission", label: "Commission", id: "commission" },
  { key: "operate", label: "Operate", id: "operate" },
];

/** Older links named the old sections; they open the step that holds them now. */
const OLD_SECTION: Record<string, string> = { people: "build", checks: "build", shipping: "ship", site: "install", raw: "details" };
export const sectionOf = (param: string | null | undefined) => (param ? (OLD_SECTION[param] ?? param) : "");

const STAGE_STEP: Record<string, StepKey> = {
  received: "procure", subassemblies: "build", black_box: "build", final_assembly: "build",
  shipped: "ship", in_transit: "ship", in_deployment: "deploy", installed: "deploy", commissioning: "commission", operating: "operate",
};

/** Which step a server stage sits under (new keys by their wording, else their section). */
export function stepOfStage(s: Pick<JourneyStage, "key" | "section">): StepKey {
  if (STAGE_STEP[s.key]) return STAGE_STEP[s.key];
  if (/commission/.test(s.key)) return "commission";
  if (/receiv|procure|lot/.test(s.key)) return "procure";
  if (/ship|transit/.test(s.key)) return "ship";
  if (/install|deploy|site/.test(s.key)) return "deploy";
  if (/operat|online/.test(s.key)) return "operate";
  return s.section === "deployment" ? "deploy" : "build";
}

export interface SubStep {
  key: string;
  label: string;
  state: "done" | "current" | "pending";
  at: string | null;
  /** Reached, but only a later stage implies it. */
  unrecorded: boolean;
}

export interface LifeStep extends LifeStage {
  key: StepKey;
  id: string;
  state: LifeState;
  date: string | null;
  note?: string;
  subs: SubStep[];
}

const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : Date.parse(b) > Date.parse(a) ? b : a);
const reached = (s: LifeStep) => s.state !== "upcoming";

function subOf(s: JourneyStage): SubStep {
  const state = s.state === "done" || s.state === "current" ? s.state : "pending";
  return { key: s.key, label: stageLabel(s.key, s.label), state, at: s.at, unrecorded: state !== "pending" && s.evidenced === false };
}

function fold(def: (typeof STEPS)[number], subs: SubStep[]): LifeStep {
  const base: LifeStep = { key: def.key, id: def.id, label: def.label, state: "upcoming", date: null, subs };
  const done = subs.filter((x) => x.state === "done");
  const dated = subs.filter((x) => x.state !== "pending" && !x.unrecorded).reduce<string | null>((a, x) => later(a, x.at), null);
  const cur = subs.find((x) => x.state === "current");
  if (cur) return { ...base, state: "current", date: cur.unrecorded ? null : (cur.at ?? dated) };
  if (!done.length) return base;
  const all = done.length === subs.length;
  // Reached with nothing dated: "Done", as on the serial's stepper (no "no record" noise, DESIGN §5).
  const note = !dated ? "Done" : undefined;
  return { ...base, state: all ? "done" : "current", date: dated, note };
}

/** An older server lists no commissioning stage: its runs date it. */
function fromRun(def: (typeof STEPS)[number], c: NonNullable<ReturnType<typeof commissioning>>): LifeStep {
  const done = c.latest.status === "complete";
  return { key: def.key, id: def.id, label: def.label, state: done ? "done" : "current", date: c.latest.completed_at ?? c.latest.created_at ?? null, subs: [] };
}

/** The six steps: done ✓ with a date (or "Done"), the one it is in now, a failed commissioning as a problem. */
export function lifeOf(j: Journey, stages: readonly JourneyStage[] = stagesOf(j)): { steps: LifeStep[]; current: StepKey } {
  const by = new Map<StepKey, SubStep[]>(STEPS.map((s) => [s.key, []]));
  for (const s of stages) by.get(stepOfStage(s))!.push(subOf(s));
  const c = commissioning(j);
  let steps = STEPS.map((def) => (def.key === "commission" && !by.get(def.key)!.length && c ? fromRun(def, c) : fold(def, by.get(def.key)!)));
  const last = steps.reduce((n, s, i) => (reached(s) ? i : n), -1);
  // A step the server never reached but a later one did happened off the record.
  steps = steps.map((s, i) => (s.state === "upcoming" && i < last ? { ...s, state: "done", note: "Done" } : s));
  if (c?.failed) steps = steps.map((s) => (s.key === "commission" ? { ...s, state: "problem", note: `${c.failed} failed` } : s));
  // Several "current" (a lagging server): the furthest one is where it stands; the earlier read done.
  const curIdx = steps.reduce((n, s, i) => (s.state === "current" || s.state === "problem" ? i : n), -1);
  steps = steps.map((s, i) => (s.state === "current" && i < curIdx ? { ...s, state: "done" } : s));
  if (curIdx >= 0) return { steps, current: steps[curIdx].key };
  // Nothing current: a planned unit stands at its first step; a finished one at its last.
  const first = steps.findIndex((s) => s.state === "upcoming");
  const at = first >= 0 ? first : steps.length - 1;
  steps[at] = { ...steps[at], state: "current" };
  return { steps, current: steps[at].key };
}

// ---------- the Now line ----------

export interface JourneyNow {
  text: string;
  at?: string | null;
  badge?: { label: string; tone?: Tone; tip?: string } | null;
  tip?: string | null;
}

const kw = (j: Journey) => j.deployment?.provisionings.at(-1)?.nameplate_kw ?? null;

/** One line: a badge only for what the status doesn't say (Online, failed checks, missing parts), the place, since when. */
export function nowOf(j: Journey, p: Provenance): JourneyNow {
  const w = where(j);
  const tip = lede(j, p);
  const me = rootOf(j);
  if (me && me.role !== "p3" && me.parent_serial_no) return { text: `Fitted into ${unitTitle(me.parent_serial_no)}`, at: me.installed_at, tip };
  const c = commissioning(j);
  if (c?.failed) return { text: `${c.passed} of ${c.checks.length} commissioning checks passed`, at: c.latest.completed_at ?? c.latest.created_at, badge: { label: "Failed", tone: "bad" }, tip };
  const since = j.status_since;
  const there = w.text || "its site";
  const missing = partsCount(j.bom)?.missing ?? 0;
  switch (j.journey_status) {
    case "operating": {
      const e = ems(j);
      const power = kw(j);
      const text = ["Running at", there].join(" ") + (power ? ` · ${power} kW` : "");
      return { text, at: since, badge: e?.link ? { label: "Online", tone: "good", tip: "Linked to the site EMS" } : null, tip: power ? `${tip} ${power} kW is its controller's nameplate rating.` : tip };
    }
    case "installed": {
      const step = !c ? "not commissioned yet" : c.latest.status === "complete" ? "commissioning passed" : `${c.passed} of ${c.checks.length} checks passed`;
      return { text: `At ${there} · ${step}`, at: w.since ?? since, tip };
    }
    case "in_deployment":
      return { text: `At ${there} · not in a slot yet`, at: w.since ?? since, tip };
    case "shipped":
    case "in_transit": {
      const to = j.in_transit?.tracking?.destination?.name ?? w.site?.name ?? "";
      const on = vehicleName(j.in_transit?.vehicle);
      return { text: `On the way${to ? ` to ${to}` : ""}${on ? ` · ${on}` : ""}`, at: j.in_transit?.since ?? since, tip };
    }
    case "in_build": {
      const pc = partsCount(j.bom);
      return { text: pc?.expected ? `Being built · ${pc.filled} of ${pc.expected} parts fitted` : "Being built", at: since, tip };
    }
    case "built":
    case "tested": {
      const text = j.journey_status === "tested" ? "Built and tested · waiting to ship" : "Built · waiting for its end-of-line test";
      return { text, at: since, badge: missing ? { label: `${missing} missing`, tone: "warn", tip: "BOM lines with no part fitted" } : null, tip };
    }
    case "planned":
      return { text: j.loose?.length ? `Planned · ${looseWords(j.loose)} built for it` : "Planned · build not started", at: since, tip };
    default:
      return { text: w.text || tip.replace(/\.$/, ""), at: since, tip };
  }
}

// ---------- which step a timeline row belongs to ----------

const STATUS_STEP: Record<string, StepKey> = {
  planned: "build", in_build: "build", built: "build", tested: "build", shipped: "ship", in_transit: "ship",
  in_deployment: "deploy", installed: "deploy", commissioning: "commission", operating: "operate",
};
const KIND_STEP: Record<string, StepKey> = {
  received: "procure", consumed: "procure", step: "build", installed_into: "build", test: "build",
  site_install: "deploy", scan: "deploy", cable: "deploy", provisioning: "commission", commissioning: "commission", ems: "operate",
};

/** "SERIAL → status" / "kind → place": the part after the arrow of a row's raw title. */
const target = (r: TlRow) => r.detail.split(" · ")[0].split(" → ")[1] ?? "";

export function stepOfRow(r: TlRow): StepKey {
  if (r.kind === "status") return STATUS_STEP[target(r)] ?? "build";
  if (r.kind === "move") {
    if (/^Shipped/.test(r.text)) return "ship";
    return siteCodeIn(target(r)) ? "deploy" : "build";
  }
  return KIND_STEP[r.kind] ?? (r.side === "site" ? "deploy" : "build");
}

/** Said by the step itself: status changes are its sub-steps, scans its Scans list, a run its checklist. */
const SAID = new Set(["status", "scan", "commissioning"]);

/** The rows a step's section lists: the unit's own facts the step doesn't already say, in time order. */
export function rowsByStep(rows: readonly TlRow[]): Map<StepKey, TlRow[]> {
  const out = new Map<StepKey, TlRow[]>(STEPS.map((s) => [s.key, []]));
  for (const r of rows) if (!r.sub && !r.repeat && !SAID.has(r.kind)) out.get(stepOfRow(r))!.push(r);
  return out;
}
