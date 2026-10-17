// A counted file (.xlsx / .csv: Part no., Location, Lot, Counted) reviewed before anything is saved:
// the changes it implies (by name, from → to), the rows that need attention, then Save N counts.

import { Download, X } from "lucide-react";
import { uuidv7 } from "../../../omega/data";
import { count, quantity } from "../../../ui/human";
import { TrackingLabel } from "../live/labels";
import { partName, placeName } from "../live/places";
import { step, useSteps, type Step } from "../live/steps";
import { WriteError } from "./InventoryDetail";
import { adjustMove, type CountLine, type CountPlan } from "./model";

const MAX_SHOWN = 200;

function moveSteps(plan: CountPlan, reference: string): Step[] {
  const now = new Date().toISOString();
  return plan.lines.flatMap((l) => {
    const move = adjustMove(l.level, l.to, uuidv7(), reference);
    if (!move) return [];
    return [step("POST", "/stock-moves", move, { type: "stock_levels", row: { ...l.level, qty: l.to, updated_at: now } })];
  });
}

interface Props {
  name: string;
  plan: CountPlan;
  onClose(): void;
  onApplied(n: number): void;
  /** Saves a blank count sheet for the rows in view. */
  onTemplate?(): void;
  sheet?: boolean;
}

export function CountImport({ name, plan, onClose, onApplied, onTemplate, sheet }: Props) {
  const steps = useSteps();
  const n = plan.lines.length;
  const apply = async () => {
    if (await steps.run(moveSteps(plan, `count import: ${name}`))) onApplied(n);
  };
  const summary = [count(n, "change"), `${plan.unchanged.toLocaleString("en-US")} already match`, plan.problems.length ? `${count(plan.problems.length, "row")} need${plan.problems.length === 1 ? "s" : ""} attention` : ""].filter(Boolean).join(" · ");
  return (
    <aside className={"lt-panel inv-panel" + (sheet ? " lt-sheet" : "")} aria-label="Count import">
      <div className="lt-panel-head">
        <b>Review counts</b>
        <span className="muted inv-file" title={name}>
          {name}
        </span>
        <span className="spacer" />
        <button type="button" className="btn icon ghost" aria-label="Close import" onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      <p className="sub">{summary}</p>
      {n > 0 && (
        <section className="lt-sec">
          <span className="eyebrow">Changes</span>
          <ul className="lt-list">
            {plan.lines.slice(0, MAX_SHOWN).map((l) => (
              <CountItem key={l.level.id} l={l} />
            ))}
          </ul>
          {n > MAX_SHOWN && <p className="lt-none">…and {(n - MAX_SHOWN).toLocaleString("en-US")} more</p>}
        </section>
      )}
      {plan.problems.length > 0 && (
        <section className="lt-sec">
          <span className="eyebrow">Needs attention (not saved)</span>
          <ul className="lt-list inv-problems">
            {plan.problems.slice(0, MAX_SHOWN).map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
          {plan.problems.length > MAX_SHOWN && <p className="lt-none">…and {(plan.problems.length - MAX_SHOWN).toLocaleString("en-US")} more</p>}
        </section>
      )}
      {steps.error && <WriteError error={steps.error} onRetry={() => void steps.retry().then((ok) => ok && onApplied(n))} />}
      <div className="inv-import-actions">
        {onTemplate && (
          <button type="button" className="btn ghost" onClick={onTemplate}>
            <Download aria-hidden /> Download a count sheet
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn primary" disabled={!n || steps.pending} onClick={() => void apply()}>
          {steps.pending ? "Saving…" : `Save ${count(n, "count")}`}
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
        {partName(l.part)} <span className="muted">· {placeName(l.location, l.level.location_id)} · </span>
        <TrackingLabel lotId={l.level.lot_id} serialId={l.level.serial_id} />
      </span>
      <span className="muted">
        {quantity(l.from)} → {quantity(l.to)}
      </span>
      <span className={"num " + (d < 0 ? "inv-neg" : "inv-pos")}>{d > 0 ? `+${quantity(d)}` : quantity(d)}</span>
    </li>
  );
}
