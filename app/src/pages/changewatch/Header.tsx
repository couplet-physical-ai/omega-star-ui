// Activity's header pieces: the live badge (state only: Live / Paused · 3 new / Reconnecting… / Offline;
// how busy the feed is and the server are in its tip), pause/resume, and the keyboard shortcuts popover.

import { useEffect, useRef, useState } from "react";
import { Keyboard, Pause, Play, RefreshCw } from "lucide-react";
import { Tip } from "../../ui/human";
import type { StreamState } from "../../omega/changewatch/stream";
import type { Source } from "./session";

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
  /** "Last change 12 s ago · 34 in the last 5 min, mostly …": the tip's first line. */
  pulse?: string;
  onRetry(): void;
}

function pillText(st: StreamState, paused: boolean, buffered: number): { tone: string; text: string } {
  if (paused && (st.status === "live" || st.status === "connecting"))
    return { tone: "off", text: buffered > 0 ? `Paused · ${buffered > 999 ? "999+" : buffered.toLocaleString("en-US")} new` : "Paused" };
  const map: Record<StreamState["status"], { tone: string; text: string }> = {
    idle: { tone: "off", text: "Not connected" },
    connecting: { tone: "busy", text: "Connecting…" },
    live: { tone: "ok", text: "Live" },
    reconnecting: { tone: "bad", text: "Reconnecting…" },
    offline: { tone: "off", text: "Offline" },
    unauthorized: { tone: "bad", text: "Signed out" },
    unavailable: { tone: "bad", text: "Not available" },
  };
  return map[st.status];
}

/** The header's live badge, in the kit's LivePill look; Retry sits inside it while the stream is down. */
export function ConnectionPill({ st, source, host, now, paused, buffered, pulse, onRetry }: PillProps) {
  const m = pillText(st, paused, buffered);
  const where = host ? `Connected to ${host} ${SOURCE[source]}` : `Connected ${SOURCE[source]}`;
  const why = st.status === "live" || !st.error ? "" : ` · ${st.error}`;
  const conn = st.status === "live" || st.status === "connecting" ? `${where}.${paused ? " New changes wait until you resume." : ""}` : `${m.text} · ${host || "Omega Star"}${why}`;
  const retryable = st.status === "offline" || st.status === "reconnecting" || st.status === "unavailable";
  const wait = retryable ? retryIn(st, now) : "";
  const tip = (
    <>
      {pulse && <span className="cw-tip-l1">{pulse}</span>}
      <span className="cw-tip-l2">{conn}</span>
    </>
  );
  return (
    <span className="cw-conn-wrap">
      <Tip content={tip}>
        <span className={`h-live cw-conn ${m.tone}`} tabIndex={0} role="status" aria-live="polite">
          <span className="h-live-dot" aria-hidden />
          <span className="t">{m.text}</span>
          {wait && <span className="h">{wait}</span>}
        </span>
      </Tip>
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
      className={`btn${paused ? " primary" : ""} cw-pause`}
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
  [["space", "→"], "Expand a group or day"],
  [["←"], "Collapse, or step out"],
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
