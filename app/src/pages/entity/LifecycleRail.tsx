// The serial's lifetime stepper under its header (DESIGN §1.7, the kit's Lifetime look). A top-level unit shows
// the six P3 stages (Parts · Build · Ship · Install · Commission · Operate) from the server's Journey stages, with a
// date under each reached one; a component shows its own short story ("Parts in → Built → Fitted into P3 #0088")
// and hands the rest to its unit. Replay and older servers derive it from history (lifecycle.ts). Pressing a
// stage opens the timeline filtered to its events; each stage's steps and exact time are in its tooltip.

import { memo, useMemo } from "react";
import { Check, X } from "lucide-react";
import { mirror, useQuery, type HistoryItem } from "../../omega/data";
import { useAsOf, useItemsAt, useUnitStateAt } from "../../omega/replay/context";
import { GENEALOGY, TREE_PARAMS, tracePath, useTrace, type Trace } from "./Genealogy";
import { railItems, railOf, type Phase } from "./lifecycle";
import { EntityChip } from "./parts";
import { useSerialJourney } from "./serial/journey";
import { componentRail, historyRail, STATE_WORDS, unitRail, type Rail, type RailGroup } from "./serial/rail";
import { useRole, useSerialCommissionings, useSerialWorkOrders } from "./serial/role";
import { clock, dayKey, moment, shortDay, utcTip } from "./serial/words";
import { useMilestones, useTrail } from "./trail";
import { useEntity } from "./useEntity";
import "./serial/serial.css";

const NONE: readonly HistoryItem[] = [];

/** A stage's date: the clock today, else the day (the full moment is in the tooltip). */
export const railWhen = (iso: string, now = new Date().toISOString()) => (dayKey(iso) === dayKey(now) ? clock(iso) : shortDay(iso));

/** The line under a stage: Now ("Then" on a replayed page) / its date / Next / No record. */
function subOf(g: RailGroup, now?: string): string {
  if (g.state === "current") return now ? "Then" : "Now";
  if (g.state === "failed") return "Failed";
  if (g.state === "gap") return g.note ? "" : "No record";
  if (g.state === "done") return g.at ? railWhen(g.at, now) : "Done";
  return g.next ? "Next" : "";
}

const Node = ({ g }: { g: RailGroup }) => (
  <span className="sr-node" aria-hidden>
    {g.state === "done" ? <Check size={11} strokeWidth={3} /> : g.state === "failed" ? <X size={11} strokeWidth={3} /> : g.state === "current" ? <i /> : null}
  </span>
);

const STEP_WORD = (s: RailGroup["steps"][number]) => (s.unrecorded ? "no record" : s.state === "done" ? "done" : s.waiting ? "next" : s.state === "current" ? "now" : "not yet");

/** The stage's hover text: its note, its steps and their state, the exact time (the stepper itself shows one date). */
function tipOf(g: RailGroup, note: string | null): string | undefined {
  const steps = g.steps.length > 1 ? g.steps.map((s) => `${s.label} (${STEP_WORD(s)})`).join(" · ") : "";
  return [note, steps, g.at && utcTip(g.at)].filter(Boolean).join("\n") || undefined;
}

const Stage = memo(function Stage({ g, on, pick, now }: { g: RailGroup; on: boolean; pick(p: Phase): void; now?: string }) {
  const sub = subOf(g, now);
  // A replayed page is about a past instant: the unit was online then, not "now".
  const note = now && g.note === "Online now" ? "Online" : g.note;
  const current = g.state === "current" || g.state === "failed";
  return (
    <li className="sr-g" data-state={g.state} data-next={g.next || undefined} aria-current={current ? "step" : undefined}>
      <button
        type="button"
        className={`sr-g-btn${on ? " on" : ""}`}
        aria-pressed={on}
        aria-label={`${g.label}: ${STATE_WORDS[g.state]}${g.at && g.state !== "current" ? `, ${moment(g.at)}` : ""}${note ? `. ${note}` : ""}. Show its events in the timeline`}
        onClick={() => pick(g.phase)}
        title={tipOf(g, note)}
      >
        <Node g={g} />
        <span className="sr-g-label">{g.label}</span>
        <span className="sr-g-sub">{sub || "\u00a0"}</span>
      </button>
    </li>
  );
});

type TreeNode = { child_type: string; child_id?: string; depth: number; valid_from: string };

/**
 * From the build tree: when its parts came in (procure: the first lot's receipt, as the Journey and the normal
 * rail date it; its use when the receipt isn't mirrored), when the last part was built in.
 */
function treeDates(nodes: readonly TreeNode[]) {
  let lotAt: string | null = null;
  let builtAt: string | null = null;
  for (const n of nodes) {
    const got = n.child_type === "lot" ? ((mirror.row("lots", n.child_id ?? null) as { received_at?: string | null } | null)?.received_at ?? null) : null;
    const lotIn = got && got < n.valid_from ? got : n.valid_from;
    if (n.child_type === "lot" && (!lotAt || lotIn < lotAt)) lotAt = lotIn;
    if (n.child_type !== "lot" && n.depth === 1 && (!builtAt || n.valid_from > builtAt)) builtAt = n.valid_from;
  }
  return { lotAt, builtAt };
}

/** The history rail (replay, or no Journey on this server), as before. */
function useHistoryRail(serialId: string, status: string | null, nodes: readonly TreeNode[], milestones: readonly HistoryItem[] | undefined) {
  const trail = useTrail();
  const unit = useUnitStateAt(serialId, status);
  const loaded = trail?.serialId === serialId ? trail.items : NONE;
  const items = useMemo(() => railItems(milestones, loaded), [milestones, loaded]);
  const tree = useMemo(() => treeDates(nodes), [nodes]);
  // As of an instant the build tree holds only lots already used; a lot received by then (not used yet) already
  // means the parts are in, as the Journey's "Parts in" says.
  const at = useAsOf(serialId)?.at;
  const full = useQuery<Trace>(tracePath(serialId), TREE_PARAMS, { types: GENEALOGY, enabled: at !== undefined }).data?.nodes;
  const lotAt = useMemo(() => {
    let first = tree.lotAt;
    for (const n of full ?? []) {
      const got = n.child_type === "lot" ? (mirror.row("lots", n.child_id) as { received_at?: string | null } | null)?.received_at : null;
      if (got && at !== undefined && Date.parse(got) <= at && (!first || got < first)) first = got;
    }
    return first;
  }, [tree.lotAt, full, at]);
  const builtAt = tree.builtAt;
  return useMemo(
    () => historyRail(railOf({ status, items, lotAt, builtAt, openInstall: unit.inputs.openInstall, commissioning: unit.inputs.commissioning, operating: unit.state === "operating" })),
    [status, items, lotAt, builtAt, unit],
  );
}

/** The newest milestone of a kind (optionally about one code). */
const newest = (items: readonly HistoryItem[] | undefined, kind: string, test?: (h: HistoryItem) => boolean) =>
  items?.find((h) => h.kind === kind && (!test || test(h)))?.at ?? null;

function useRail(serialId: string, status: string | null): { rail: Rail; component: boolean } {
  const asOf = !!useAsOf(serialId);
  const serial = useEntity<{ serial_no?: string }>("serial", serialId).row;
  const role = useRole(serialId, serial?.serial_no);
  const component = role.kind === "component";
  const journey = useSerialJourney(serialId, !asOf && !component && !role.loading);
  const cxs = useSerialCommissionings(serialId);
  const wos = useSerialWorkOrders(serialId);
  const trace = useTrace(serialId).data?.nodes;
  const nodes = trace ?? [];
  const milestones = useItemsAt(useMilestones(serialId), serialId);
  const fallback = useHistoryRail(serialId, status, nodes, milestones);
  const rail = useMemo<Rail>(() => {
    if (component && !asOf) {
      const parentNo = role.parent?.serial_no ?? null;
      const builtStatus = newest(milestones, "status", (h) => /(?:->|→)\s*(built|tested)\s*$/i.test(h.title));
      const lastStep = newest(milestones, "step");
      return componentRail({
        status,
        hasParts: nodes.length > 0,
        partsAt: nodes.reduce<string | null>((a, n) => (n.child_type === "lot" && (!a || n.valid_from < a) ? n.valid_from : a), null) ?? (nodes[0]?.valid_from ?? null),
        builtAt: builtStatus ?? lastStep ?? treeDates(nodes).builtAt,
        parent: role.parent ? { id: role.parent.serial_id, serialNo: role.parent.serial_no } : null,
        fittedAt: newest(milestones, "installed_in", (h) => !parentNo || h.title.endsWith(parentNo)),
      });
    }
    if (!asOf && journey.data) return unitRail({ status, journey: journey.data, commissionings: cxs, workOrders: wos });
    // Replayed: a stage a later one proves happened reads "Done" with no date, as today's page says it
    // (never "No record" in the past and "Done" today).
    if (asOf) return { ...fallback, groups: fallback.groups.map((g) => (g.state === "gap" && !g.at ? { ...g, state: "done" as const, note: null } : g)) };
    return fallback;
  }, [component, asOf, role.parent, milestones, status, nodes, journey.data, cxs, wos, fallback]);
  return { rail, component };
}

export function LifecycleRail({ serialId, status }: { serialId: string; status: string | null }) {
  const trail = useTrail();
  const { rail, component } = useRail(serialId, status);
  const phase = trail?.phase ?? null;
  const reveal = trail?.reveal;
  const pick = useMemo(() => (p: Phase) => reveal?.(phase === p ? null : p), [reveal, phase]);
  const parent = rail.groups.find((g) => g.id === "fitted" && g.link)?.link;
  // "Today" on a replayed page is the as-of instant's day.
  const at = useAsOf(serialId)?.at;
  const now = at === undefined ? undefined : new Date(at).toISOString();
  // The kit's lifetime stepper, with stages you can press (each filters the timeline to its events).
  return (
    <section className="ent-section sr-rail" aria-label="Lifecycle" data-kind={component ? "component" : "unit"} data-present-card="rail">
      <ol className="sr-track" style={{ ["--n" as string]: rail.groups.length + (parent ? 1 : 0) }}>
        {rail.groups.map((g) => <Stage key={g.id} g={g} on={phase === g.phase && g.id !== "fitted"} pick={pick} now={now} />)}
        {parent && (
          <li className="sr-g sr-follows" data-state="todo">
            <span className="sr-follows-in">
              <span className="sr-node" aria-hidden />
              <EntityChip type="serial" id={parent.id} label={parent.label} />
              <span className="sr-g-sub">Then follows its unit</span>
            </span>
          </li>
        )}
      </ol>
    </section>
  );
}
