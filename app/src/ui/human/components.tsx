import { useEffect, useState } from "react";
import { useNow } from "../../omega/replay/clock";
import { eventSentence, type EventInput } from "./events";
import { when } from "./format";
import { Code, SimBadge, Who } from "../../../../packages/omegastar-ui/src/human/components";

export * from "../../../../packages/omegastar-ui/src/human/components";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** Replay-aware relative time, with the app's as-of clock. */
export function When({ ts, className, prefix, sim, future }: { ts: string | number | Date | null | undefined; className?: string; prefix?: string; sim?: boolean; future?: "warn" }) {
  const now = useNow();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const w = when(ts, { now });
  if (!w.rel) return null;
  const ahead = Date.parse(w.iso) > now + 60_000;
  const simFuture = sim && ahead;
  const warn = future === "warn" && ahead;
  const title = warn ? `${w.abs} · dated in the future: a simulation clock or a wrong date` : simFuture ? `${w.abs} · a simulated time, in the future` : w.abs;
  return (
    <time className={cx("h-when", simFuture && "sim-future", warn && "future-warn", className)} dateTime={w.iso} title={title}>
      {prefix ? `${prefix} ${w.rel.replace(/^(Today|Yesterday|Tomorrow)\b/, (m) => m.toLowerCase())}` : w.rel}
      {warn && <span className="h-when-flag"> · future date</span>}
    </time>
  );
}

/** The host's event row pairs the portable event sentence with its replay-aware When. */
export function EventLine({ event, at, count = 1, code = true, actor = true, className }: { event: EventInput; at?: string | number | null; count?: number; code?: boolean; actor?: boolean; className?: string }) {
  const s = eventSentence(event);
  return (
    <div className={cx("h-event", className)}>
      <span className="h-event-text">
        {s.text}
        {count > 1 && (count === 2 ? " twice" : ` ${count} times`)}
        {s.isSim && s.who.kind !== "sim" && <SimBadge compact scenario={event.scenario} />}
      </span>
      <span className="h-event-meta">
        {actor && <Who actor={event.actor} />}
        {at != null && <When ts={at} />}
        {code && s.code && <Code value={s.code} />}
      </span>
    </div>
  );
}
