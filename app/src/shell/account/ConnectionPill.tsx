// The live/offline pill (HUMAN-UI §12): one quiet line in the sidebar's foot (and the narrow bar)
// that appears only when the data on screen isn't live — "Offline · updated 3 min ago",
// "Reconnecting…", "Couldn't update · updated 3 min ago". When everything is up to date it is gone:
// nothing to read. Hosts, seq numbers and raw errors go in the tooltip only. Click tries again.

import { useEffect, useState } from "react";
import { data, useOsStatus, type OsStatus } from "../../omega/data";
import { agoWords, hostOf } from "../osFormat";

export interface Connection {
  tone: "warn" | "busy";
  text: string;
  tip: string;
}

/** What the pill says, or null when the data is live (or nobody is signed in: the gate handles that). */
export function connectionState(s: OsStatus, now = Date.now()): Connection | null {
  if (!s.signedIn) return null;
  const ago = agoWords(s.lastSyncAt, now);
  const updated = s.lastSyncAt ? `updated ${ago}` : "nothing saved yet";
  const host = hostOf(s.serverUrl);
  if (!s.online && s.syncing) return { tone: "busy", text: "Reconnecting…", tip: `Trying to reach Exowatt data${host ? ` (${host})` : ""}.` };
  if (!s.online)
    return {
      tone: "warn",
      text: `Offline · ${updated}`,
      tip: `Can't reach Exowatt data${host ? ` (${host})` : ""}. Showing what's saved on this computer. Click to try again.${s.error ? `\n${s.error}` : ""}`,
    };
  if (s.error && !s.syncing) return { tone: "warn", text: `Couldn't update · ${updated}`, tip: `The last update failed. Click to try again.\n${s.error}` };
  return null;
}

export function ConnectionPill({ className = "" }: { className?: string }) {
  const s = useOsStatus();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const c = connectionState(s, now);
  useEffect(() => {
    if (!c) return;
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [!c]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!c) return null;
  const retry = () => {
    setBusy(true);
    data
      .syncNow()
      .catch(() => {})
      .finally(() => setBusy(false));
  };
  return (
    <button type="button" className={`conn-pill ${c.tone} ${className}`} title={c.tip} aria-live="polite" disabled={busy || c.tone === "busy"} onClick={retry}>
      <span className="conn-dot" aria-hidden />
      <span className="conn-text">{busy ? "Trying again…" : c.text}</span>
    </button>
  );
}
