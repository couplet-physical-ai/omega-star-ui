// The one line above a replayed serial (DESIGN §1.3: no callout, no sentence): which instant the
// page shows and the way back to today; what is hidden sits in the ⓘ. Present mode (a film) shows the
// small tag instead. The time is the one the link asked for, the same as the tab's title.

import { History } from "lucide-react";
import { displayZone } from "../../../omega/replay/clock";
import { useAsOf } from "../../../omega/replay/context";
import { asOfLabel } from "../../../omega/replay/engine";
import { InfoTip } from "../../../ui/flow";

/** "Oct 16, 03:56" (with the zone when the link set one): the tab title and the line say the same time. */
export const replayTime = (asOf: string | number) => asOfLabel(typeof asOf === "number" ? asOf : Date.parse(asOf), displayZone() ?? null);

export function ReplayLine({ serialId, asOf, onBack }: { serialId: string; asOf?: string; onBack?: () => void }) {
  const a = useAsOf(serialId);
  if (!a || a.present) return null;
  const asked = asOf && !a.playing && !Number.isNaN(Date.parse(asOf)) ? asOf : a.at;
  return (
    <div className="ent-replay" data-replay-ignore role="status">
      <History size={14} aria-hidden className="ent-replay-icon" />
      <span className="ent-replay-text">{a.playing ? "Replaying · " : "Replaying as of "}{replayTime(asked)}</span>
      <InfoTip label="What a replay hides">Faults, quality reports, Tuesday links and today's details are hidden.</InfoTip>
      {onBack && <button type="button" className="btn ghost ent-replay-back" onClick={onBack}>Back to now</button>}
    </div>
  );
}
