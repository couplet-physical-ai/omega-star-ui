// ChangeWatch's header pieces: the events/min sparkline, the connection pill and pause/resume.

import { Pause, Play, RefreshCw } from "lucide-react";
import type { StreamState } from "../../omega/changewatch/stream";
import type { Source } from "./session";

export function Sparkline({ buckets, perMin }: { buckets: number[]; perMin: number }) {
  const W = 132;
  const H = 26;
  const n = buckets.length;
  const max = Math.max(4, ...buckets);
  const bw = W / n;
  const total = buckets.reduce((a, b) => a + b, 0);
  const title = `${total.toLocaleString()} changes in the last ${n} minutes · ${perMin} in the last minute`;
  return (
    <span className="cw-spark" title={title}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} className="base" />
        {buckets.map((v, i) => {
          const h = v ? Math.max(2, (v / max) * (H - 3)) : 0;
          return <rect key={i} x={i * bw + 0.75} y={H - 1 - h} width={Math.max(1, bw - 1.5)} height={h} rx={1} className={i === n - 1 ? "now" : undefined} />;
        })}
      </svg>
      <span className="cw-rate">
        <b>{perMin.toLocaleString()}</b>
        <span>/min</span>
      </span>
    </span>
  );
}

const SOURCE: Record<Source, string> = {
  desktop: "through the desktop app",
  web: "WebSocket, this origin",
  dev: "WebSocket through the dev server",
  poll: "polled through the dev proxy",
};

function retryIn(st: StreamState, now: number) {
  if (!st.retryAt) return "";
  const s = Math.max(0, Math.ceil((st.retryAt - now) / 1000));
  return s > 0 ? ` · retry in ${s}s` : "";
}

export function ConnectionPill({ st, source, host, now, onRetry }: { st: StreamState; source: Source; host: string; now: number; onRetry(): void }) {
  const seq = st.lastSeq !== null ? ` · seq ${st.lastSeq.toLocaleString()}` : "";
  const map: Record<StreamState["status"], { tone: string; text: string }> = {
    idle: { tone: "idle", text: "Paused" },
    connecting: { tone: "idle", text: "Connecting…" },
    live: { tone: "live", text: "Live" },
    reconnecting: { tone: "warn", text: "Reconnecting…" },
    offline: { tone: "bad", text: "Offline" },
    unauthorized: { tone: "bad", text: "Signed out" },
    unavailable: { tone: "warn", text: "Not on this server" },
  };
  const m = map[st.status];
  const why = st.status === "live" ? "" : st.error ? `\n${st.error}` : "";
  const title = `${m.text} · ${host} (${SOURCE[source]})${seq}${why}`;
  const retryable = st.status === "offline" || st.status === "reconnecting" || st.status === "unavailable";
  return (
    <span className={`cw-conn ${m.tone}`} title={title} role="status" aria-live="polite">
      <span className="dot" aria-hidden />
      <span className="t">{m.text}</span>
      {st.status === "live" && host && <span className="h">{host}</span>}
      {retryable && <span className="h">{retryIn(st, now).replace(/^ · /, "")}</span>}
      {retryable && (
        <button type="button" className="cw-conn-retry" onClick={onRetry} aria-label="Reconnect now" title="Reconnect now">
          <RefreshCw />
        </button>
      )}
    </span>
  );
}

export function PauseButton({ paused, buffered, onToggle }: { paused: boolean; buffered: number; onToggle(): void }) {
  return (
    <button
      type="button"
      className={`btn cw-pause${paused ? " on" : ""}`}
      onClick={onToggle}
      aria-pressed={paused}
      title={paused ? "Resume: show what arrived (P)" : "Pause: hold new changes so the list stays still (P)"}
    >
      {paused ? <Play /> : <Pause />}
      {paused ? "Resume" : "Pause"}
      {paused && buffered > 0 && <span className="cw-badge">{buffered > 999 ? "999+" : buffered} new</span>}
    </button>
  );
}
