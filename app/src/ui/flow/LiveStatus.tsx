// The connection pill for a live page (Activity, a live sheet): every state a push connection can be in,
// in words, with the last change and the connection on two tooltip lines. Built on ui/human's h-live look.

import { RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { when } from "../human/format";
import { Tip } from "../human/Tip";
import { cx } from "./util";

export type LiveState = "live" | "connecting" | "reconnecting" | "paused" | "signed-out" | "unavailable" | "offline";

export interface LiveStatusProps {
  state: LiveState;
  /** When the next reconnect attempt happens (reconnecting): shows "Reconnecting · 12 s". */
  retryAt?: number | null;
  /** Changes held back while paused: "Paused · 3 new". */
  newCount?: number;
  /** The last change seen (tooltip line 1). */
  lastChange?: string | number | Date | null;
  /** The connection in a few words (tooltip line 2): "Stream from omegastar.exowatt.com", "Retry 3 of 10". */
  detail?: ReactNode;
  /** Makes the pill a button: retry now / reconnect / sign in. */
  onRetry?(): void;
  className?: string;
}

const LOOK: Record<LiveState, "ok" | "busy" | "bad" | "off"> = {
  live: "ok",
  connecting: "busy",
  reconnecting: "busy",
  paused: "off",
  "signed-out": "off",
  unavailable: "bad",
  offline: "off",
};

function useSecondsLeft(at: number | null | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!at) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [at]);
  return at ? Math.max(0, Math.ceil((at - now) / 1000)) : null;
}

/** "Live" · "Reconnecting · 12 s" · "Paused · 3 new" · "Signed out" · "Not available" · "Offline". */
export function LiveStatus({ state, retryAt, newCount, lastChange, detail, onRetry, className }: LiveStatusProps) {
  const left = useSecondsLeft(state === "reconnecting" ? retryAt : null);
  const text =
    state === "live" ? "Live"
    : state === "connecting" ? "Connecting…"
    : state === "reconnecting" ? (left ? `Reconnecting · ${left} s` : "Reconnecting…")
    : state === "paused" ? (newCount ? `Paused · ${newCount.toLocaleString("en-US")} new` : "Paused")
    : state === "signed-out" ? "Signed out"
    : state === "unavailable" ? "Not available"
    : "Offline";
  const w = when(lastChange ?? null);
  const tip = (
    <span className="f-live-tip">
      <span>{w.abs ? `Last change ${w.abs}` : "No changes yet"}</span>
      {detail ? <span>{detail}</span> : null}
    </span>
  );
  const cls = cx("h-live f-live", LOOK[state], className);
  const body = (
    <>
      <span className="h-live-dot" aria-hidden />
      <span>{text}</span>
      {onRetry && <RefreshCw size={11} aria-hidden className="h-live-icon" />}
    </>
  );
  return (
    <Tip content={tip}>
      {onRetry ? (
        <button type="button" className={cls} onClick={onRetry} aria-live="polite">{body}</button>
      ) : (
        <span className={cls} tabIndex={0} aria-live="polite">{body}</span>
      )}
    </Tip>
  );
}
