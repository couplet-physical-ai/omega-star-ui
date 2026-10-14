import { useCallback, useEffect, useState } from "react";
import { omega, type Op, type OpArgs, type Session, type Space, type Tab } from "../omega";

/** The session, kept current from the "session" event (UI and agent changes alike). */
export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const off = omega.onSession((s) => alive && setSession(s));
    omega.session().then((s) => alive && setSession(s), (e) => alive && setError(String(e)));
    return () => {
      alive = false;
      off();
    };
  }, []);

  /** Run an op; the event updates the session, but set it from the reply too so the UI never lags. */
  const call = useCallback(async <O extends Op>(op: O, args: OpArgs[O]) => {
    try {
      const s = await omega.call(op, args);
      setSession(s);
      return s;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, []);

  return { session, call, error, clearError: () => setError(null) };
}

export const activeSpace = (s: Session): Space => s.spaces.find((x) => x.id === s.activeSpace) ?? s.spaces[0];

export const activeTab = (s: Session): Tab | null => {
  const id = activeSpace(s).activeTab;
  return id ? (s.tabsById[id] ?? null) : null;
};

/** A space's tabs in the order the column shows them: pinned first, then today's. */
export const orderedTabs = (s: Session, sp: Space): Tab[] =>
  [...sp.pinned, ...sp.tabs].map((id) => s.tabsById[id]).filter(Boolean);

/** Depth of a today tab in its trail (0 = opened from nowhere), capped for display. */
export function trailDepth(s: Session, sp: Space, tab: Tab): number {
  let d = 0;
  let p = tab.parent;
  const today = new Set(sp.tabs);
  while (p && today.has(p) && d < 3) {
    d++;
    p = s.tabsById[p]?.parent ?? null;
  }
  return d;
}

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const modKey = isMac ? "⌘" : "Ctrl+";
