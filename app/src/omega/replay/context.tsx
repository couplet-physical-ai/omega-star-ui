// The as-of instant a serial page renders at (null: today, the normal page). Entity-page hooks pass
// their data through these so every surface shows only what existed by then.

import { createContext, useContext, useMemo } from "react";
import { mirror, useTypeVersion, type Commissioning, type EmsLink, type HistoryItem, type InstalledAsset } from "../data";
import { useUnitState, type UnitView } from "../data/operating";
import { commissioningsAsOf, historyAsOf, installsAsOf, statusAsOf, traceAsOf, unitAsOf } from "./asOf";

export interface AsOf {
  serialId: string;
  /** The instant (ms) the page renders at. */
  at: number;
  /** The serial's whole history (newest first), not yet filtered; empty while it loads. */
  all: readonly HistoryItem[];
  /** `all` at or before `at`. */
  items: readonly HistoryItem[];
  /** Everything is loaded (history, so the instant can be trusted). */
  ready: boolean;
  /** Presentation mode: one card per idea (the live commissioning only). */
  present?: boolean;
  /** The replay clock is running. */
  playing?: boolean;
}

export const AsOfContext = createContext<AsOf | null>(null);

/** The as-of view for this serial (any serial when omitted; none for null), or null on a normal page. */
export function useAsOf(serialId?: string | null): AsOf | null {
  const a = useContext(AsOfContext);
  if (!a || serialId === null) return null;
  return serialId === undefined || a.serialId === serialId ? a : null;
}

function rowsOf<T extends { serial_id: string | null }>(type: "installed_assets" | "commissionings" | "ems_links", serialId: string): T[] {
  return [...(mirror.table(type).values() as Iterable<T>)].filter((r) => r.serial_id === serialId);
}

/** History rows (e.g. the rail's milestones) cut at the instant. */
export function useItemsAt<T extends readonly HistoryItem[] | undefined>(items: T, serialId: string): T {
  const a = useAsOf(serialId);
  return useMemo(() => (a && items ? (historyAsOf(items, a.at) as unknown as T) : items), [a, items]);
}

/** A build-tree answer cut at the instant. */
export function useTraceAt<Q extends { data?: { nodes: N[] } | undefined }, N extends { valid_from: string; valid_to: string | null }>(q: Q, serialId: string): Q {
  const a = useAsOf(serialId);
  return useMemo(() => (a && q.data ? { ...q, data: { ...q.data, nodes: traceAsOf(q.data.nodes, a.at) } } : q), [a, q]);
}

/** The serial's status then (the row's status on a normal page). */
export function useStatusAt(serialId: string, status: string | null, createdAt?: string | null): string | null {
  const a = useAsOf(serialId);
  return useMemo(() => (!a ? status : a.ready ? statusAsOf(a.all, a.at, createdAt) : null), [a, status, createdAt]);
}

/** Installs begun by then. */
export function useInstallsAt(rows: InstalledAsset[], serialId: string): InstalledAsset[] {
  const a = useAsOf(serialId);
  return useMemo(() => (a ? installsAsOf(rows, a.at) : rows), [a, rows]);
}

/** Commissionings opened by then, as they stood, newest first (present mode: the newest only). */
export function useCommissioningsAt(rows: Commissioning[], serialId: string): Commissioning[] {
  const a = useAsOf(serialId);
  return useMemo(() => {
    if (!a) return rows;
    const then = commissioningsAsOf(rows, a.all, a.at).sort((x, y) => (x.id < y.id ? 1 : x.id > y.id ? -1 : 0));
    return a.present ? then.slice(0, 1) : then;
  }, [a, rows]);
}

/** useUnitState, as of the instant when there is one (from the mirror rows and the history). */
export function useUnitStateAt(serialId: string | null, status: string | null): UnitView {
  const now = useUnitState(serialId, status);
  const a = useAsOf(serialId);
  const v = useTypeVersion("installed_assets") + useTypeVersion("commissionings") + useTypeVersion("ems_links");
  const on = !!a;
  const rows = useMemo(() => {
    void v;
    if (!on || !serialId) return null;
    return { installs: rowsOf<InstalledAsset>("installed_assets", serialId), commissionings: rowsOf<Commissioning>("commissionings", serialId), links: rowsOf<EmsLink>("ems_links", serialId) };
  }, [on, serialId, v]);
  return useMemo(() => {
    if (!a || !rows) return now;
    return a.ready ? unitAsOf(status, rows, a.all, a.at) : { state: null, online: false, inputs: { openInstall: null, commissioning: null, link: null } };
  }, [a, rows, now, status]);
}
