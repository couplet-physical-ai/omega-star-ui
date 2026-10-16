import { useCallback, useEffect, useState } from "react";
import { omega, type Op, type OpArgs, type Session, type Space, type Tab } from "../omega";

/** The session, kept current from the "session" event (UI and agent changes alike). */
export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const off = omega.onSession((s) => alive && setSession((prev) => share(prev, s)));
    omega.session().then((s) => alive && setSession((prev) => share(prev, s)), (e) => alive && setError(String(e)));
    return () => {
      alive = false;
      off();
    };
  }, []);

  /** Run an op; the event updates the session, but set it from the reply too so the UI never lags. */
  const call = useCallback(async <O extends Op>(op: O, args: OpArgs[O]) => {
    try {
      const s = await omega.call(op, args);
      setSession((prev) => share(prev, s));
      return s;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);
  return { session, call, error, clearError };
}

/** Deep equality for JSON values (the session is plain JSON). */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
}

/**
 * Structural sharing: every session event and op reply is a fresh object tree (JSON from Rust,
 * a clone in the browser fallback). Keep the previous Tab and Space objects wherever they are
 * unchanged, so memoised rows and pages skip re-rendering; return `prev` itself when nothing
 * changed at all (the reply and the event for one op), so React bails out entirely.
 */
export function share(prev: Session | null, next: Session): Session {
  if (!prev || prev === next) return next;
  let tabsSame = Object.keys(prev.tabsById).length === Object.keys(next.tabsById).length;
  const tabsById: Record<string, Tab> = {};
  for (const id in next.tabsById) {
    const p = prev.tabsById[id];
    const n = next.tabsById[id];
    if (p && same(p, n)) tabsById[id] = p;
    else {
      tabsById[id] = n;
      tabsSame = false;
    }
  }
  let spacesSame = prev.spaces.length === next.spaces.length;
  const spaces = next.spaces.map((n, i) => {
    const p = prev.spaces.find((x) => x.id === n.id);
    if (p && same(p, n)) {
      if (prev.spaces[i] !== p) spacesSame = false;
      return p;
    }
    spacesSame = false;
    // A changed space (its active tab, say) keeps its unchanged bookmark objects, so bookmark rows skip re-rendering.
    if (p && n.bookmarks.length === p.bookmarks.length && n.bookmarks.every((b, j) => same(b, p.bookmarks[j]))) return { ...n, bookmarks: p.bookmarks };
    if (p) return { ...n, bookmarks: n.bookmarks.map((b) => p.bookmarks.find((x) => x.id === b.id && same(x, b)) ?? b) };
    return n;
  });
  const closed = same(prev.closed, next.closed) ? prev.closed : next.closed;
  const out: Session = {
    ...next,
    tabsById: tabsSame ? prev.tabsById : tabsById,
    spaces: spacesSame ? prev.spaces : spaces,
    closed,
  };
  const keys = Object.keys(out) as (keyof Session)[];
  if (keys.length === Object.keys(prev).length && keys.every((k) => out[k] === prev[k] || same(out[k], prev[k]))) return prev;
  return out;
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
