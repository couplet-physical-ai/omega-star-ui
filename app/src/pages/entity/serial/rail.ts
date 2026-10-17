// One progress rail for a serial (pure). A top-level unit groups the server's Journey stages
// under the six lifecycle headings, made truthful where the server lags (a tested unit has
// finished final assembly; a passed ship check means shipping is under way) and with
// commissioning from its records. A component gets its own short story: parts in → built →
// fitted into its unit. Replay and older servers fall back to the history-derived railOf.

import type { Commissioning, WorkOrder } from "../../../omega/data";
import { STAGES, type Phase, type StageId, type StageView } from "../lifecycle";
import { recordsOf, withEvidence } from "../journey/evidence";
import { siteCodeIn } from "../journey/words";
import type { JourneyData, JStage } from "./journey";
import { moment, placeText, unitWords } from "./words";

export type StepState = "done" | "current" | "pending";
export type GroupState = "done" | "current" | "todo" | "gap" | "failed";

export interface RailStep {
  key: string;
  label: string;
  state: StepState;
  at: string | null;
  /** The server's detail, kept for the tooltip. */
  detail: string;
  /** Where the unit stands but the step hasn't happened yet (a tested unit waiting to be loaded). */
  waiting?: boolean;
  /** Reached, but nothing on record shows it happened (a later stage implies it): "No record", as on the Journey. */
  unrecorded?: boolean;
}

export interface RailGroup {
  id: string;
  /** The timeline phase a click filters to. */
  phase: Phase;
  label: string;
  state: GroupState;
  /** done: when it finished; current: since when. */
  at: string | null;
  /** One short line under the date ("Waiting to ship", "35 runs · passed"). */
  note: string | null;
  steps: RailStep[];
  /** The stage right after the current one. */
  next: boolean;
  /** A record the group links to (the build's work order, the unit a component went into). */
  link?: { type: "work_order" | "serial"; id: string; label: string } | null;
}

export interface Rail {
  groups: RailGroup[];
  source: "journey" | "history" | "component";
}

const STEP_LABEL: Record<string, string> = {
  received: "Parts in", subassemblies: "Sub-assemblies", black_box: "Black box", final_assembly: "Final assembly",
  shipped: "Loaded", in_transit: "In transit", in_deployment: "Arrived", installed: "Installed", commissioning: "Commissioned", operating: "Online",
};
const STEP_GROUP: Record<string, StageId> = {
  received: "procure", subassemblies: "build", black_box: "build", final_assembly: "build",
  shipped: "ship", in_transit: "ship", in_deployment: "deploy", installed: "deploy", commissioning: "commission", operating: "operate",
};

/** Which heading a server stage sits under (new keys by their wording, else their section). */
export function groupOfStage(s: Pick<JStage, "key" | "section">): StageId {
  if (STEP_GROUP[s.key]) return STEP_GROUP[s.key];
  if (/commission/.test(s.key)) return "commission";
  if (/receiv|procure|lot/.test(s.key)) return "procure";
  if (/ship|transit/.test(s.key)) return "ship";
  if (/install|deploy|site/.test(s.key)) return "deploy";
  if (/operat|online/.test(s.key)) return "operate";
  return s.section === "deployment" ? "deploy" : "build";
}

const label = (s: JStage) => STEP_LABEL[s.key] ?? s.label;

/** A current stage's server detail as a short line: places in words, counts and part lists left out. */
function stepNote(s: RailStep): string {
  const d = (s.detail ?? "").trim();
  const at = d.match(/^at (\S+)$/);
  if (at) return `At ${placeText(at[1])}`;
  if (!d || /^(black box|\d+ )/i.test(d) || /[A-Z0-9]{3,}-[A-Z0-9-]{4,}/.test(d)) return `${s.label} in progress`;
  return d.charAt(0).toUpperCase() + d.slice(1);
}
const latest = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

/** Statuses that prove the build is finished, and the furthest server stage they imply. */
const BUILT = new Set(["built", "tested"]);

export interface UnitRailInputs {
  status: string | null;
  journey: JourneyData;
  /** This serial's commissionings (any order). */
  commissionings: readonly Commissioning[];
  /** This serial's work orders (any order). */
  workOrders: readonly WorkOrder[];
}

/** The server's stages, corrected where the record says more than the stage list does. */
function truthful(x: UnitRailInputs): RailStep[] {
  // The Journey page's own evidence check, so both pages agree on what is on record and when.
  const records = recordsOf(x.journey, (to) => !!siteCodeIn(to));
  const steps: RailStep[] = x.journey.stages.map((raw) => {
    const s = withEvidence(raw, records);
    const state = (s.state === "done" || s.state === "current" ? s.state : "pending") as StepState;
    return { key: s.key, label: label(s), state, at: s.at, detail: s.detail, unrecorded: state === "done" && !s.evidenced };
  });
  const status = x.status ?? x.journey.status;
  const shipCheck = (x.journey.steps ?? []).find((s) => s.step_code === "station/ship" && (s.result ?? "pass") === "pass" && s.serial_no === x.journey.serial_no);
  const fa = steps.findIndex((s) => s.key === "final_assembly");
  const shipped = steps.findIndex((s) => s.key === "shipped");
  // Tested (or built) at the factory: final assembly is finished; the unit waits to ship (a newer server already says so).
  const waits = shipped > fa && fa >= 0 && (steps[fa].state === "current" ? steps[shipped].state === "pending" : steps[shipped].state === "current" && !steps[shipped].at);
  if (status && BUILT.has(status) && waits) {
    steps[fa] = { ...steps[fa], state: "done" };
    steps[shipped] = { ...steps[shipped], state: "current", waiting: true, at: shipCheck?.occurred_at ?? null, detail: shipCheck ? "Ship check passed · waiting to load" : "Waiting to ship" };
  }
  return steps;
}

function commissionGroup(cxs: readonly Commissioning[], laterDone: boolean): Pick<RailGroup, "state" | "at" | "note"> {
  if (!cxs.length) return { state: laterDone ? "gap" : "todo", at: null, note: laterDone ? "No record" : null };
  const sorted = [...cxs].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  const cur = sorted.find((c) => c.status === "open") ?? sorted[0];
  const runs = cxs.length > 1 ? `${cxs.length} runs · ` : "";
  if (cur.status === "open") {
    const done = cur.checklist.filter((c) => c.status === "pass").length;
    return { state: "current", at: cur.created_at, note: `${runs}${done} of ${cur.checklist.length} checks` };
  }
  if (cur.status === "failed") return { state: "failed", at: cur.completed_at ?? cur.updated_at, note: `${runs}failed` };
  return { state: "done", at: cur.completed_at, note: `${runs}passed` };
}

/** Mark the group after the current one as next. */
function markNext(groups: RailGroup[]): RailGroup[] {
  const i = groups.findIndex((g) => g.state === "current" || g.state === "failed");
  return groups.map((g, j) => (i >= 0 && j === i + 1 && g.state === "todo" ? { ...g, next: true } : g));
}

/** A top-level unit's rail from the server's Journey. */
export function unitRail(x: UnitRailInputs): Rail {
  const steps = truthful(x);
  const by = new Map<StageId, RailStep[]>(STAGES.map((s) => [s.id, []]));
  steps.forEach((s, i) => by.get(groupOfStage(x.journey.stages[i]))!.push(s));
  const operateLive = (by.get("operate") ?? []).some((s) => s.state !== "pending");
  const wos = [...x.workOrders].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  const groups: RailGroup[] = STAGES.map((st) => {
    const own = by.get(st.id)!;
    const base: RailGroup = { id: st.id, phase: st.id, label: st.label, state: "todo", at: null, note: null, steps: own, next: false };
    if (st.id === "commission") {
      const c = commissionGroup(x.commissionings, operateLive);
      // Not open yet but the unit is installed: commissioning is what comes next.
      return { ...base, ...c, steps: [] };
    }
    const cur = own.find((s) => s.state === "current");
    const done = own.filter((s) => s.state === "done");
    if (cur) {
      const operate = st.id === "operate";
      return { ...base, state: "current", at: cur.at, note: operate ? (cur.at ? `Since ${moment(cur.at)}` : null) : stepNote(cur) };
    }
    if (own.length && done.length === own.length) return { ...base, state: "done", at: done.reduce<string | null>((a, s) => latest(a, s.at), null) };
    if (done.length) return { ...base, state: "current", at: done.reduce<string | null>((a, s) => latest(a, s.at), null), note: `${own.find((s) => s.state === "pending")?.label ?? ""} next` };
    return base;
  });
  // Stages the server never reached but a later stage did read as "no record", not as upcoming.
  const lastDone = groups.reduce((n, g, i) => (g.state === "done" || g.state === "current" ? i : n), -1);
  const out = groups.map((g, i) => (g.state === "todo" && i < lastDone && g.id !== "commission" ? { ...g, state: "gap" as const, note: "No record" } : g));
  // The build group carries its work order when there is one.
  const build = out.find((g) => g.id === "build");
  if (build && wos.length) {
    const wo = wos[0];
    // One work order reads by its title ("Build of P3 #0001"); several by their count.
    build.link = { type: "work_order", id: wo.id, label: wos.length > 1 ? `${wos.length} work orders` : "" };
  }
  // Nothing current (a planned unit): the first unfinished stage is where it stands.
  if (!out.some((g) => g.state === "current" || g.state === "failed")) {
    const first = out.findIndex((g) => g.state === "todo");
    if (first >= 0) out[first] = { ...out[first], state: "current", note: first === 0 ? (x.status === "planned" ? "Planned" : "Not started") : out[first].note ?? "Next" };
  }
  return { groups: markNext(out), source: "journey" };
}

/** The history-derived rail (replay, a server without /journey) in the same shape. */
export function historyRail(stages: readonly StageView[]): Rail {
  const stateOf = (s: StageView): GroupState => (s.current ? "current" : s.state === "done" ? "done" : s.state === "active" ? "current" : s.state === "gap" ? "gap" : "todo");
  const groups: RailGroup[] = stages.map((s): RailGroup => ({
    id: s.id, phase: s.id, label: s.label, steps: [], next: false, at: s.at, note: s.note, state: stateOf(s),
  }));
  // A stage that hasn't begun isn't where the unit stands: it waits at the last finished one
  // (shipped and nothing on site yet: Ship, on its way), and the unstarted stage reads Next.
  const i = stages.findIndex((s) => s.current);
  if (i > 0 && stages[i].state === "todo" && !stages[i].at && groups[i - 1].state === "done") {
    groups[i - 1] = { ...groups[i - 1], state: "current", note: groups[i - 1].id === "ship" ? "On its way" : groups[i - 1].note };
    groups[i] = { ...groups[i], state: "todo", note: null };
  }
  const out = groups.map((g) => (g.state === "current" && !g.note && !g.at ? { ...g, note: "Not started" } : g));
  return { groups: markNext(out), source: "history" };
}

export interface ComponentRailInputs {
  status: string | null;
  /** When its first lot or part went in (from its own build tree), if any. */
  partsAt: string | null;
  /** Its own build tree has parts (else "Parts in" doesn't apply: a bought-in part). */
  hasParts: boolean;
  /** When its build finished (last step / built status), if known. */
  builtAt: string | null;
  /** The unit it is fitted into now, and when. */
  parent: { id: string; serialNo: string } | null;
  fittedAt: string | null;
}

/** "Parts in → Built → Fitted into P3 #0088": a component's own story; what follows is its unit's. */
export function componentRail(x: ComponentRailInputs): Rail {
  const built = !!x.builtAt || (x.status ? ["built", "tested", "shipped", "installed", "operating"].includes(x.status) : false);
  const fitted = !!x.parent;
  const groups: RailGroup[] = [];
  if (x.hasParts) groups.push({ id: "parts", phase: "procure", label: "Parts in", state: x.partsAt ? "done" : "todo", at: x.partsAt, note: null, steps: [], next: false });
  const building = x.status === "in_build";
  groups.push({
    id: "built", phase: "build", label: "Built", steps: [], next: false, at: x.builtAt,
    state: built ? "done" : building ? "current" : fitted ? "gap" : "todo",
    note: built ? null : building ? "Being built" : fitted ? "No build record" : null,
  });
  groups.push({
    id: "fitted", phase: "build", label: fitted ? `Fitted into ${unitWords(x.parent!.serialNo)}` : "Fitted into a unit", steps: [], next: false,
    at: x.fittedAt, state: fitted ? "done" : "todo", note: null,
    link: fitted ? { type: "serial", id: x.parent!.id, label: unitWords(x.parent!.serialNo) } : null,
  });
  if (!groups.some((g) => g.state === "current")) {
    const first = groups.findIndex((g) => g.state === "todo");
    if (first >= 0) groups[first] = { ...groups[first], state: "current", note: groups[first].note ?? (first === 0 ? "Waiting for parts" : "Not yet") };
  }
  return { groups: markNext(groups), source: "component" };
}

/** Words for a group's state, for its accessible name. */
export const STATE_WORDS: Record<GroupState, string> = { done: "done", current: "now", todo: "not yet", gap: "no record", failed: "failed" };
