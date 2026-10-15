// A cycle-count file (.xlsx / .csv: Part no., Location, Lot, Counted) as a preview of the adjust
// stock moves it implies; Apply records them in order (each optimistic, resumable on failure).

import { X } from "lucide-react";
import { uuidv7 } from "../../../omega/data";
import { fmtQty } from "../live/format";
import { Tracking } from "../live/labels";
import { step, useSteps, type Step } from "../live/steps";
import { WriteError } from "./InventoryDetail";
import { adjustMove, locLabel, type CountLine, type CountPlan } from "./model";

const MAX_SHOWN = 200;

function moveSteps(plan: CountPlan, reference: string): Step[] {
  const now = new Date().toISOString();
  return plan.lines.flatMap((l) => {
    const move = adjustMove(l.level, l.to, uuidv7(), reference);
    if (!move) return [];
    return [step("POST", "/stock-moves", move, { type: "stock_levels", row: { ...l.level, qty: l.to, updated_at: now } })];
  });
}

export function CountImport({ name, plan, onClose, onApplied }: { name: string; plan: CountPlan; onClose(): void; onApplied(n: number): void }) {
  const steps = useSteps();
  const apply = async () => {
    if (await steps.run(moveSteps(plan, `count import: ${name}`))) onApplied(plan.lines.length);
  };
  return (
    <aside className="lt-panel inv-panel" aria-label="Count import">
      <div className="lt-panel-head">
        <b>Import counts</b>
        <span className="muted mono inv-file">{name}</span>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close import" onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      <p className="sub">
        {plan.lines.length} adjustment{plan.lines.length === 1 ? "" : "s"} · {plan.unchanged} unchanged · {plan.problems.length} skipped
      </p>
      {plan.lines.length > 0 && (
        <ul className="lt-list">
          {plan.lines.slice(0, MAX_SHOWN).map((l) => (
            <CountItem key={l.level.id} l={l} />
          ))}
        </ul>
      )}
      {plan.problems.length > 0 && (
        <section className="lt-sec">
          <span className="eyebrow">Skipped</span>
          <ul className="lt-list inv-problems">
            {plan.problems.slice(0, MAX_SHOWN).map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </section>
      )}
      {steps.error && <WriteError error={steps.error} onRetry={() => void steps.retry().then((ok) => ok && onApplied(plan.lines.length))} />}
      <div className="inv-import-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn primary" disabled={!plan.lines.length || steps.pending} onClick={() => void apply()}>
          {steps.pending ? "Recording…" : `Record ${plan.lines.length} adjust move${plan.lines.length === 1 ? "" : "s"}`}
        </button>
      </div>
    </aside>
  );
}

function CountItem({ l }: { l: CountLine }) {
  const d = Math.round((l.to - l.from) * 1000) / 1000;
  return (
    <li>
      <span className="grow">
        <span className="mono">{l.part.part_number}</span> <span className="muted">{locLabel(l.location, l.level.location_id)} · </span>
        <Tracking lotId={l.level.lot_id} serialId={l.level.serial_id} />
      </span>
      <span className="muted">
        {fmtQty(l.from)} → {fmtQty(l.to)}
      </span>
      <span className={"num " + (d < 0 ? "inv-neg" : "inv-pos")}>{d > 0 ? `+${fmtQty(d)}` : fmtQty(d)}</span>
    </li>
  );
}
