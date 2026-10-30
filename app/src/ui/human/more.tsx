import { RefreshCw } from "lucide-react";
import { useNow } from "../../omega/replay/clock";
import { when } from "./format";
import { Tip } from "./Tip";

export * from "../../../../packages/omegastar-ui/src/human/more";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** The app's live indicator reads its replay-aware clock. */
export function LivePill({ at, loading, error, onRefresh, label = "Live", className, streaming, paused, offline }: {
  at: string | number | Date | null | undefined; loading?: boolean; error?: unknown; onRefresh?(): void; label?: string; className?: string;
  streaming?: boolean;
  paused?: boolean;
  offline?: boolean;
}) {
  const now = useNow();
  const w = when(at, { now });
  const failed = error !== null && error !== undefined && error !== false;
  const rel = w.rel.replace(/^(Today|Yesterday)\b/, (m) => m.toLowerCase());
  const text = offline ? `Offline${rel ? ` · updated ${rel}` : ""}` : paused ? `Paused${rel ? ` · ${rel}` : ""}` : loading ? "Updating…" : failed ? (w.rel ? `Couldn't update · showing ${w.rel.toLowerCase()}` : "Couldn't load") : rel && !streaming ? `${label} · ${rel}` : label;
  const tip = offline ? `Not connected, so this isn't updating${w.abs ? `; the data is from ${w.abs}` : ""}.`
    : paused ? `Updates are paused${w.abs ? `; the data is from ${w.abs}` : ""}.`
    : failed ? `The last update failed${w.abs ? `; the data is from ${w.abs}` : ""}.${onRefresh ? " Click to retry." : ""}`
    : streaming ? `Updates as Omega Star changes${w.abs ? `; last change ${w.abs}` : ""}.`
    : w.abs ? `Loaded ${w.abs}.${onRefresh ? " Click to refresh." : ""}` : "Not loaded yet.";
  const cls = cx("h-live", offline || paused ? "off" : failed ? "bad" : loading ? "busy" : "ok", className);
  const body = (
    <>
      <span className="h-live-dot" aria-hidden />
      <span>{text}</span>
      {onRefresh && <RefreshCw size={11} aria-hidden className="h-live-icon" />}
    </>
  );
  return (
    <Tip content={tip}>
      {onRefresh ? (
        <button type="button" className={cls} onClick={onRefresh} disabled={loading} aria-live="polite">{body}</button>
      ) : (
        <span className={cls} tabIndex={0} aria-live="polite">{body}</span>
      )}
    </Tip>
  );
}
