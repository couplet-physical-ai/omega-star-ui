// One ChangeWatch subscription per tab: Omegastar's live stream feeding that tab's Feed.
// Kept in a registry by tab id so changewatch_list reads what the tab shows, and the stream keeps
// running while the tab is mounted but hidden (Stage keeps recent pages mounted).

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ChangeStream, type CwConnect, type StreamState } from "../../omega/changewatch/stream";
import { liveConnect, transportKind, type TransportKind } from "../../omega/changewatch/transport";
import { Feed, type FeedSnapshot } from "./model";
import { OlderPages, type FetchPage } from "./older";

export type Source = TransportKind;

export interface CwSession {
  tabId: string;
  source: Source;
  feed: Feed;
  /** Pages older than the live window, per set of server filters ("Load older"). */
  older: OlderPages;
  stream: ChangeStream;
  state(): StreamState;
  onState(fn: () => void): () => void;
  dispose(): void;
}

const BACKFILL = 300;
const sessions = new Map<string, CwSession>();

export function createSession(tabId: string, connect: CwConnect, source: Source, backfill = BACKFILL, fetch?: FetchPage): CwSession {
  const feed = new Feed();
  const older = new OlderPages(fetch);
  const subs = new Set<() => void>();
  let st: StreamState | null = null;
  const stream = new ChangeStream({
    connect,
    backfill,
    sink: {
      events: (items, info) => feed.add(items, info),
      reset: () => feed.markGap(),
      state: (s) => {
        st = s;
        for (const f of subs) f();
      },
    },
  });
  const s: CwSession = {
    tabId,
    source,
    feed,
    older,
    stream,
    state: () => st ?? stream.state,
    onState: (fn) => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    dispose: () => {
      stream.stop();
      subs.clear();
    },
  };
  stream.start();
  return s;
}

/** The session a ChangeWatch tab is showing, if it is mounted. */
export const sessionFor = (tabId: string) => sessions.get(tabId) ?? null;
/** Every mounted ChangeWatch tab's session. */
export const allSessions = () => [...sessions.values()];

/** For tests: put a session in the registry (and take it out with the returned function). */
export function registerSession(s: CwSession): () => void {
  sessions.set(s.tabId, s);
  return () => {
    if (sessions.get(s.tabId) === s) sessions.delete(s.tabId);
  };
}

export interface UseSessionOpts {
  /** Tests: the socket to use. */
  connect?: CwConnect;
  /** Tests: where older pages come from. */
  fetch?: FetchPage;
}

interface Pooled {
  s: CwSession;
  refs: number;
  timer: ReturnType<typeof setTimeout> | null;
}
const pool = new Map<string, Pooled>();

function letGo(k: string, p: Pooled, ms: number) {
  if (p.timer) clearTimeout(p.timer);
  p.timer = setTimeout(() => {
    if (p.refs > 0 || pool.get(k) !== p) return;
    pool.delete(k);
    if (sessions.get(p.s.tabId) === p.s) sessions.delete(p.s.tabId);
    p.s.dispose();
  }, ms);
}

/** The pooled session for this tab and source; one nobody holds within a second is closed. */
function peek(k: string, mk: () => CwSession): CwSession {
  let p = pool.get(k);
  if (!p) {
    p = { s: mk(), refs: 0, timer: null };
    pool.set(k, p);
    letGo(k, p, 1000);
  }
  return p.s;
}

/** For tests: close every session now. */
export function disposeAllSessions() {
  for (const p of pool.values()) {
    if (p.timer) clearTimeout(p.timer);
    p.s.dispose();
  }
  pool.clear();
  sessions.clear();
}

/** Opens (and on unmount closes) this tab's session; a different source makes a new one. StrictMode's
 *  unmount/mount keeps the same one (it is let go a tick later, only if nobody took it back). */
export function useCwSession(tabId: string, o: UseSessionOpts): CwSession {
  const k = `${tabId}|${o.connect ? "custom" : "live"}`;
  const s = useMemo(() => peek(k, () => make(tabId, o)), [k]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let p = pool.get(k);
    if (p && p.s !== s) return;
    if (!p) {
      // A slow first mount (over a second) found its session already let go: take it back and reconnect.
      p = { s, refs: 0, timer: null };
      pool.set(k, p);
      s.stream.start();
    }
    if (p.timer) clearTimeout(p.timer);
    p.timer = null;
    p.refs++;
    sessions.set(tabId, s);
    return () => {
      p.refs--;
      if (p.refs <= 0) letGo(k, p, 0);
    };
  }, [k, s, tabId]);
  return s;
}

function make(tabId: string, o: UseSessionOpts): CwSession {
  if (o.connect) return createSession(tabId, o.connect, transportKind(), BACKFILL, o.fetch);
  return createSession(tabId, liveConnect(), transportKind(), BACKFILL, o.fetch);
}

/** The older pages' version, re-rendering when one lands. */
export function useOlder(s: CwSession): number {
  return useSyncExternalStore(s.older.subscribe, s.older.version);
}

/** The stream's state, re-rendering on change. */
export function useStreamState(s: CwSession): StreamState {
  return useSyncExternalStore(s.onState, s.state);
}

/** The feed, at most once per frame (a storm of events doesn't re-render per event). */
export function useFeed(feed: Feed): FeedSnapshot {
  const subscribe = useMemo(() => throttled(feed), [feed]);
  return useSyncExternalStore(subscribe, feed.snapshot);
}

/** Regrouping 10k changes costs ~10 ms, so a big feed re-renders a few times a second, not every frame. */
export const minRenderGapMs = (size: number) => (size > 5000 ? 150 : size > 1500 ? 60 : 0);

function throttled(feed: Feed) {
  return (fn: () => void) => {
    let frame: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastAt = 0;
    const raf = typeof requestAnimationFrame === "function" && typeof document !== "undefined";
    const visible = () => raf && !document.hidden;
    const fire = () => {
      frame = timer = null;
      lastAt = Date.now();
      fn();
    };
    // A hidden window gets no frames: a timer still lets the feed catch up.
    const later = () => {
      timer = null;
      if (visible()) frame = requestAnimationFrame(fire);
      else fire();
    };
    const off = feed.subscribe(() => {
      if (frame !== null || timer !== null) return;
      const wait = Math.max(0, lastAt + minRenderGapMs(feed.size) - Date.now());
      if (wait === 0 && visible()) frame = requestAnimationFrame(fire);
      else timer = setTimeout(later, wait || 120);
    });
    return () => {
      off();
      if (frame !== null) cancelAnimationFrame(frame);
      if (timer !== null) clearTimeout(timer);
    };
  };
}
