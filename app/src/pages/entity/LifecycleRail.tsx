// The lifecycle rail at the top of a serial (OS 3.2): procure → build → ship → deploy →
// commission → operate, with Current on the stage the unit is in. Built from the milestone rows
// (one `kinds` query, so a soak test's hundreds of cycle rows can't push the build story out of
// reach), whatever the timeline has loaded, the build tree and the mirror. A stage filters the timeline.

import { memo, useMemo } from "react";
import { ArrowDown, Check } from "lucide-react";
import type { HistoryItem } from "../../omega/data";
import { useItemsAt, useUnitStateAt } from "../../omega/replay/context";
import { useTrace } from "./Genealogy";
import { railItems, railOf, type StageView } from "./lifecycle";
import { when } from "./parts";
import { useMilestones, useTrail } from "./trail";

const NONE: readonly HistoryItem[] = [];

const STATE_WORDS: Record<StageView["state"], string> = { done: "done", active: "under way", gap: "no record", todo: "not yet" };

function sub(s: StageView): string {
  if (s.state === "gap") return "No record";
  if (s.note && (s.state !== "done" || s.id === "operate")) return s.note;
  if (s.at) return when(s.at);
  if (s.state === "todo") return s.current ? "Not started" : "";
  return s.state === "done" ? "Done" : "Under way";
}

const Stage = memo(function Stage({ s, on, pick }: { s: StageView; on: boolean; pick(s: StageView): void }) {
  const text = sub(s);
  return (
    <li className="ent-stage" data-state={s.state} data-current={s.current || undefined} aria-current={s.current ? "step" : undefined}>
      {s.current && <span className="ent-stage-cur" aria-hidden>Current</span>}
      <button
        type="button"
        className={`ent-stage-btn${on ? " on" : ""}`}
        aria-pressed={on}
        aria-label={`${s.label}: ${STATE_WORDS[s.state]}${s.current ? ", current" : ""}. Show its events in the timeline`}
        onClick={() => pick(s)}
      >
        <span className="ent-stage-node" aria-hidden>
          {s.state === "done" ? <Check size={12} strokeWidth={3} /> : s.state === "active" ? <i /> : null}
        </span>
        <span className="ent-stage-label">{s.label}</span>
        <span className="ent-stage-sub" title={s.at ? when(s.at, true) : undefined}>
          {text}
        </span>
      </button>
    </li>
  );
});

/** From the shared /trace answer: the first lot anywhere in the tree (procure), the last part built into this unit (build). */
function useTreeDates(serialId: string): { lotAt: string | null; builtAt: string | null } {
  const trace = useTrace(serialId).data;
  return useMemo(() => {
    let lotAt: string | null = null;
    let builtAt: string | null = null;
    for (const n of trace?.nodes ?? []) {
      if (n.child_type === "lot" && (!lotAt || n.valid_from < lotAt)) lotAt = n.valid_from;
      if (n.child_type !== "lot" && n.depth === 1 && (!builtAt || n.valid_from > builtAt)) builtAt = n.valid_from;
    }
    return { lotAt, builtAt };
  }, [trace]);
}

export function LifecycleRail({ serialId, status }: { serialId: string; status: string | null }) {
  const trail = useTrail();
  const unit = useUnitStateAt(serialId, status);
  const { lotAt, builtAt } = useTreeDates(serialId);
  const milestones = useItemsAt(useMilestones(serialId), serialId);
  const loaded = trail?.serialId === serialId ? trail.items : NONE;
  const items = useMemo(() => railItems(milestones, loaded), [milestones, loaded]);
  const stages = useMemo(
    () => railOf({ status, items, lotAt, builtAt, openInstall: unit.inputs.openInstall, commissioning: unit.inputs.commissioning, operating: unit.state === "operating" }),
    [status, items, lotAt, builtAt, unit],
  );
  const phase = trail?.phase ?? null;
  const reveal = trail?.reveal;
  const pick = useMemo(() => (s: StageView) => reveal?.(phase === s.id ? null : s.id), [reveal, phase]);
  return (
    <section className="ent-section ent-rail" aria-label="Lifecycle">
      <header>
        <h2>Lifecycle</h2>
        <span className="spacer" />
        {reveal && (
          <button type="button" className="btn ghost ent-rail-jump" onClick={() => reveal(null)}>
            <ArrowDown /> Timeline
          </button>
        )}
      </header>
      <div className="ent-rail-scroll">
        <ol className="ent-rail-track">
          {stages.map((s) => <Stage key={s.id} s={s} on={phase === s.id} pick={pick} />)}
        </ol>
      </div>
    </section>
  );
}
