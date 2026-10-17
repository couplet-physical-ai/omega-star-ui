// The banner above a replayed serial: which instant the page shows, what is hidden, and the way back
// to today. Present mode (a film) shows the small tag instead.

import { Callout } from "../../ui/human";
import { displayZone } from "./clock";
import { useAsOf } from "./context";
import { asOfLabel } from "./engine";

export function ReplayBanner({ serialId, onBack }: { serialId: string; onBack?: () => void }) {
  const a = useAsOf(serialId);
  if (!a || a.present) return null;
  const when = asOfLabel(a.at, displayZone() ?? null);
  return (
    <div className="omega-replay-banner" data-replay-ignore>
      <Callout
        tone="info"
        title={`${a.playing ? "Replaying · " : "Replaying as of "}${when}`}
        action={onBack && <button type="button" className="btn" onClick={onBack}>Back to now</button>}
      >
        Faults, quality reports, Tuesday links and today's details are hidden.
      </Callout>
    </div>
  );
}
