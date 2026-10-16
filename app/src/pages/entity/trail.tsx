// One serial's audit trail, shared by the lifecycle rail and the timeline: the first page of
// GET /serials/{id}/history (one cached query both read), older pages chained on its cursor,
// the phase filter, and scrolling the timeline into view (a stage click or a #timeline link).
// The rail also reads the milestone kinds alone (useMilestones), past any soak-test noise.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { data, useQuery, type HistoryItem, type OsError, type Page } from "../../omega/data";
import { GENEALOGY, TREE_PARAMS, tracePath, whereUsedPath } from "./Genealogy";
import { itemKey, MILESTONE_KINDS, type Phase } from "./lifecycle";

export { itemKey };
export const HISTORY_LIMIT = 100;
/** Older pages (and the milestones) ask for the server's page cap. */
export const MORE_LIMIT = 200;
/** What a history answer depends on: a change to any of these refreshes the first page. */
export const HISTORY_TYPES = [
  "genealogy_edges", "genealogy_events", "serials", "faults", "ncrs", "installed_assets", "work_orders",
  "commissionings", "ems_links", "stock_moves", "measurements", "step_executions", "provisionings",
];
export const historyPath = (serialId: string) => `/serials/${serialId}/history`;
const MILESTONE_PARAMS = { limit: MORE_LIMIT, kinds: MILESTONE_KINDS.join(",") };

/** The rows that prove lifecycle stages (one cached query, refreshed with the trail); an older server answers every kind. */
export function useMilestones(serialId: string): readonly HistoryItem[] | undefined {
  return useQuery<Page<HistoryItem>>(historyPath(serialId), MILESTONE_PARAMS, { types: HISTORY_TYPES }).data?.items;
}

export interface Trail {
  serialId: string;
  /** Loaded so far, newest first. */
  items: readonly HistoryItem[];
  /** The first page hasn't arrived yet. */
  loading: boolean;
  error: OsError | null;
  hasMore: boolean;
  loadingMore: boolean;
  moreError: string | null;
  more(): void;
  phase: Phase | null;
  setPhase(p: Phase | null): void;
  /** Scroll the timeline into view, filtered to `phase` when one is given. */
  reveal(phase?: Phase | null): void;
  /** The timeline's section (a callback ref). */
  anchor(el: HTMLElement | null): void;
}

export const TrailContext = createContext<Trail | null>(null);
export const useTrail = () => useContext(TrailContext);

interface Chain {
  /** The first page's last row this chain continues from. */
  from: string;
  items: HistoryItem[];
  cursor: string | null;
}

function merge(first: readonly HistoryItem[], older: readonly HistoryItem[]): HistoryItem[] {
  const seen = new Set(first.map(itemKey));
  return [...first, ...older.filter((h) => !seen.has(itemKey(h)))];
}

/** Older pages hang off the first page's tail; if a refresh moved that tail, they no longer join and are dropped. */
function useHistory(serialId: string) {
  const path = historyPath(serialId);
  const q = useQuery<Page<HistoryItem>>(path, { limit: HISTORY_LIMIT }, { types: HISTORY_TYPES });
  const [chain, setChain] = useState<Chain | null>(null);
  const [busy, setBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const first = q.data;
  const joined = useMemo(() => {
    const items = first?.items ?? [];
    const ok = !!chain && items.some((h) => itemKey(h) === chain.from);
    return { items: ok ? merge(items, chain!.items) : items, cursor: ok ? chain!.cursor : (first?.next_cursor ?? null), chain: ok ? chain : null };
  }, [first, chain]);

  const live = useRef(true);
  useEffect(() => () => void (live.current = false), []);
  const state = useRef({ joined, first, busy });
  state.current = { joined, first, busy };
  const more = useCallback(() => {
    const { joined, first, busy } = state.current;
    if (busy || !joined.cursor || !first?.items.length) return;
    const from = joined.chain?.from ?? itemKey(first.items[first.items.length - 1]);
    const prev = joined.chain?.items ?? [];
    state.current = { ...state.current, busy: true };
    setBusy(true);
    setMoreError(null);
    data.query<Page<HistoryItem>>(path, { limit: MORE_LIMIT, cursor: joined.cursor }).then(
      (p) => live.current && (setChain({ from, items: [...prev, ...p.items], cursor: p.next_cursor }), setBusy(false)),
      (e: unknown) => live.current && (setMoreError(e instanceof Error ? e.message : String(e)), setBusy(false)),
    );
  }, [path]);

  const loading = !first && q.loading;
  const error = first ? null : q.error;
  return useMemo(
    () => ({ items: joined.items, loading, error, hasMore: !!joined.cursor, loadingMore: busy, moreError, more }),
    [joined, loading, error, busy, moreError, more],
  );
}

/** The build tree and where-used above the timeline have their answers (shared cache entries, no new request). */
function useAboveSettled(serialId: string, enabled: boolean) {
  const trace = useQuery(tracePath(serialId), TREE_PARAMS, { types: GENEALOGY, enabled });
  const used = useQuery(whereUsedPath(serialId), TREE_PARAMS, { types: GENEALOGY, enabled });
  return [trace, used].every((s) => s.data !== undefined || !!s.error);
}

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Scroll the page (not the shell around it) so `el` sits near the top: one read, one write. */
function scrollToTop(el: HTMLElement, smooth: boolean) {
  const page = el.closest<HTMLElement>(".page");
  if (!page) return;
  const top = el.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop - 12;
  page.scrollTo?.({ top: Math.max(0, top), behavior: smooth && !reducedMotion() ? "smooth" : "auto" });
}

export function TrailProvider({ serialId, focus = false, onFocused, children }: { serialId: string; focus?: boolean; onFocused?(): void; children: ReactNode }) {
  const h = useHistory(serialId);
  const [phase, setPhase] = useState<Phase | null>(null);
  const el = useRef<HTMLElement | null>(null);
  const [mounted, setMounted] = useState(false);
  const anchor = useCallback((node: HTMLElement | null) => {
    el.current = node;
    setMounted(!!node);
  }, []);
  const reveal = useCallback((p?: Phase | null) => {
    if (p !== undefined) setPhase(p);
    requestAnimationFrame(() => el.current && scrollToTop(el.current, true));
  }, []);

  // A #timeline link: once the sections above have their answers (and so their height), scroll once.
  const settled = useAboveSettled(serialId, focus) && !h.loading;
  const done = useRef(onFocused);
  done.current = onFocused;
  useEffect(() => {
    if (!focus || !mounted || !settled) return;
    const raf = requestAnimationFrame(() => {
      if (el.current) scrollToTop(el.current, false);
      done.current?.();
    });
    return () => cancelAnimationFrame(raf);
  }, [focus, mounted, settled]);

  const value = useMemo<Trail>(() => ({ serialId, ...h, phase, setPhase, reveal, anchor }), [serialId, h, phase, reveal, anchor]);
  return <TrailContext.Provider value={value}>{children}</TrailContext.Provider>;
}
