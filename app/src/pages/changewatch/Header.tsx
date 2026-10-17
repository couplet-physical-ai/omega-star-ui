// ChangeWatch's header pieces: the labelled changes-per-minute chart, the connection pill (state only:
// Live / Paused / Reconnecting… / Offline; the server is in its tooltip), pause/resume, and the keyboard
// shortcuts popover.

import { useEffect, useRef, useState } from "react";
import { Keyboard, Pause, Play, RefreshCw } from "lucide-react";
import type { StreamState } from "../../omega/changewatch/stream";
import type { Source } from "./session";

export function Sparkline({ buckets, perMin }: { buckets: number[]; perMin: number }) {
  const W = 120;
  const H = 22;
  const n = buckets.length;
  const peak = Math.max(0, ...buckets);
  const max = Math.max(4, peak);
  const bw = W / n;
  const total = buckets.reduce((a, b) => a + b, 0);
  const title = `Changes per minute over the last ${n} minutes: ${total.toLocaleString("en-US")} in all, at most ${peak.toLocaleString("en-US")} in one minute, ${perMin.toLocaleString("en-US")} in the last minute`;
  return (
    <span className="cw-spark" title={title}>
      <span className="cw-spark-chart">
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
          <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} className="base" />
          {buckets.map((v, i) => {
            const h = v ? Math.max(2, (v / max) * (H - 3)) : 0;
            return <rect key={i} x={i * bw + 0.75} y={H - 1 - h} width={Math.max(1, bw - 1.5)} height={h} rx={1} className={i === n - 1 ? "now" : undefined} />;
          })}
        </svg>
        <span className="cw-spark-cap" aria-hidden>
          Per minute, last {n} min · peak {peak.toLocaleString("en-US")}
        </span>
      </span>
      <span className="cw-rate" aria-hidden>
        <b>{perMin.toLocaleString("en-US")}</b>
        <span>last min</span>
      </span>
    </span>
  );
}

const SOURCE: Record<Source, string> = {
  desktop: "through the desktop app",
  web: "from this page",
  dev: "through the dev server",
  poll: "checking every few seconds through the dev server",
};

function retryIn(st: StreamState, now: number) {
  if (!st.retryAt) return "";
  const s = Math.max(0, Math.ceil((st.retryAt - now) / 1000));
  return s > 0 ? `retrying in ${s} s` : "";
}

export interface PillProps {
  st: StreamState;
  source: Source;
  host: string;
  now: number;
  paused: boolean;
  buffered: number;
  onRetry(): void;
}

function pillText(st: StreamState, paused: boolean, buffered: number): { tone: string; text: string } {
  if (paused && (st.status === "live" || st.status === "connecting"))
    return { tone: "paused", text: buffered > 0 ? `Paused · ${buffered > 999 ? "999+" : buffered.toLocaleString("en-US")} new` : "Paused" };
  const map: Record<StreamState["status"], { tone: string; text: string }> = {
    idle: { tone: "idle", text: "Not connected" },
    connecting: { tone: "idle", text: "Connecting…" },
    live: { tone: "live", text: "Live" },
    reconnecting: { tone: "warn", text: "Reconnecting…" },
    offline: { tone: "bad", text: "Offline" },
    unauthorized: { tone: "bad", text: "Signed out" },
    unavailable: { tone: "warn", text: "Not available" },
  };
  return map[st.status];
}

export function ConnectionPill({ st, source, host, now, paused, buffered, onRetry }: PillProps) {
  const m = pillText(st, paused, buffered);
  const where = host ? `Connected to ${host} ${SOURCE[source]}` : `Connected ${SOURCE[source]}`;
  const why = st.status === "live" || !st.error ? "" : `\nLast error: ${st.error}`;
  const title = st.status === "live" || st.status === "connecting" ? `${where}${paused ? ". New changes wait until you resume." : ""}` : `${m.text} · ${host || "Omega Star"}${why}`;
  const retryable = st.status === "offline" || st.status === "reconnecting" || st.status === "unavailable";
  const wait = retryable ? retryIn(st, now) : "";
  return (
    <span className={`cw-conn ${m.tone}`} title={title} role="status" aria-live="polite">
      <span className="dot" aria-hidden />
      <span className="t">{m.text}</span>
      {wait && <span className="h">{wait}</span>}
      {retryable && (
        <button type="button" className="cw-conn-retry" onClick={onRetry} aria-label="Reconnect now" title="Reconnect now">
          <RefreshCw />
        </button>
      )}
    </span>
  );
}

export function PauseButton({ paused, onToggle }: { paused: boolean; onToggle(): void }) {
  return (
    <button
      type="button"
      className={`btn cw-pause${paused ? " on" : ""}`}
      onClick={onToggle}
      aria-pressed={paused}
      title={paused ? "Show what arrived and keep updating (P)" : "Hold new changes so the list stays still (P)"}
    >
      {paused ? <Play /> : <Pause />}
      {paused ? "Resume" : "Pause"}
    </button>
  );
}

const KEYS: [string[], string][] = [
  [["j", "↓"], "Next change"],
  [["k", "↑"], "Previous change"],
  [["↵"], "Open the record"],
  [["i"], "Show details"],
  [["space"], "Expand a group"],
  [["p"], "Pause or resume"],
  [["/"], "Search"],
  [["Esc"], "Close details"],
  [["?"], "This list"],
];

export function Shortcuts({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) {
        e.stopPropagation();
        onOpenChange(false);
      }
    };
    addEventListener("mousedown", off, true);
    addEventListener("keydown", off, true);
    return () => {
      removeEventListener("mousedown", off, true);
      removeEventListener("keydown", off, true);
    };
  }, [open, onOpenChange]);
  return (
    <div className="cw-pop cw-keys-pop" ref={ref}>
      <button type="button" className="btn ghost icon cw-keys-btn" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        <Keyboard />
      </button>
      {open && (
        <div className="cw-pop-panel right" role="dialog" aria-label="Keyboard shortcuts">
          <div className="cw-pop-head">Keyboard shortcuts</div>
          <dl className="cw-keys">
            {KEYS.map(([k, what]) => (
              <div key={what}>
                <dt>
                  {k.map((x) => (
                    <kbd key={x}>{x}</kbd>
                  ))}
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

/** Whether a popover anchored at `el` would run off the right edge of the window. */
export function overflowsRight(el: HTMLElement | null, width: number): boolean {
  if (!el || typeof window === "undefined") return false;
  const r = el.getBoundingClientRect();
  return r.left + width > window.innerWidth - 8;
}

export function useOverflow(open: boolean, width: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [right, setRight] = useState(false);
  useEffect(() => {
    if (open) setRight(overflowsRight(ref.current, width));
  }, [open, width]);
  return { ref, right };
}
