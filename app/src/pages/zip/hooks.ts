// React reads of My Zip over useQuery (cached per URL, re-read when invalidateZip() bumps the "zip" type).
// Every hook answers parsed records; a failed read leaves `error` set and the page decides what it means.

import { useCallback, useEffect, useMemo, useState } from "react";
import { mirror, toOsError, useQuery, type OsError, type QueryParams } from "../../omega/data";
import {
  fetchZipApprovals, fetchZipPurchaseOrders, fetchZipRequests, hasRecords, matchQuery, parseApproval, parseMatches, parsePage, parsePurchaseOrder,
  parseRequest, parseRequestDetail, parseSummary, PATHS, syncZip, zipMode, type Page, type ZipApproval, type ZipMode, type ZipPurchaseOrder,
  type ZipRecord, type ZipRequest, type ZipRequestDetail, type ZipSummary,
} from "./api";

/** The query "type" every Zip read depends on. */
export const ZIP_TYPE = "zip";
const LIVE = { types: [ZIP_TYPE], maxAgeMs: 60_000 };

/** Read every Zip answer again (after a sync, or Retry). */
export function invalidateZip() {
  mirror.delta({ seq: 0, touched: { [ZIP_TYPE]: ["*"] } });
}

export interface ZipSummaryState {
  summary: ZipSummary | null;
  mode: ZipMode;
  error: OsError | null;
  loading: boolean;
}

/** GET /zip/me (cheap: the server never calls Zip for it). An answer that isn't a summary = no Zip here. */
export function useZipSummary(enabled = true): ZipSummaryState {
  const q = useQuery<unknown>(enabled ? PATHS.summary : null, undefined, LIVE);
  const summary = useMemo(() => parseSummary(q.data), [q.data]);
  const answered = q.data !== undefined && q.data !== null;
  const mode: ZipMode = !enabled ? "loading" : answered && !summary ? "unavailable" : zipMode(summary, q.error);
  useRereadWhile(enabled && !!summary?.syncing);
  return { summary, mode, error: q.error, loading: q.loading };
}

/** The server is refreshing from Zip in the background: read the summary again a little later. */
function useRereadWhile(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(invalidateZip, 4000);
    return () => clearTimeout(t);
  }, [on]);
}

/** Sync now: busy only while the POST is in flight; the lists re-read when it answers. */
export function useZipSync() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<OsError | null>(null);
  const sync = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await syncZip();
    } catch (e) {
      setError(toOsError(e));
    } finally {
      setBusy(false);
      invalidateZip();
    }
  }, []);
  return { sync, busy, error };
}

export interface ZipList<T> {
  items: T[];
  loading: boolean;
  error: OsError | null;
  more: boolean;
  loadingMore: boolean;
  loadMore(): void;
}

const PAGE = 100;

/** The first page through useQuery; later pages fetched on "Show more" and kept until the first page changes. */
function useZipList<T>(path: string, q: QueryParams, enabled: boolean, item: (v: unknown) => T, next: (cursor: string) => Promise<Page<T>>): ZipList<T> {
  const r = useQuery<unknown>(enabled ? path : null, { ...q, limit: PAGE }, LIVE);
  const first = useMemo(() => (r.data === undefined || r.data === null ? null : parsePage(r.data, item)), [r.data, item]);
  const [extra, setExtra] = useState<{ items: T[]; cursor: string | null }>({ items: [], cursor: null });
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => setExtra({ items: [], cursor: null }), [first]);
  const cursor = extra.cursor ?? first?.next_cursor ?? null;
  const loadMore = useCallback(() => {
    if (!cursor) return;
    setLoadingMore(true);
    next(cursor).then(
      (p) => setExtra((x) => ({ items: [...x.items, ...p.items], cursor: p.next_cursor ?? "" })),
      () => setExtra((x) => ({ ...x, cursor: "" })),
    ).finally(() => setLoadingMore(false));
  }, [cursor, next]);
  return {
    items: useMemo(() => [...(first?.items ?? []), ...extra.items], [first, extra.items]),
    loading: r.loading && !first,
    error: first ? null : r.error,
    more: !!cursor,
    loadingMore,
    loadMore,
  };
}

const nextRequests = (cursor: string) => fetchZipRequests({ cursor, limit: PAGE });
const nextApprovals = (cursor: string) => fetchZipApprovals({ cursor, limit: PAGE });
const nextOrders = (cursor: string) => fetchZipPurchaseOrders({ cursor, limit: PAGE });

export const useZipRequests = (enabled: boolean): ZipList<ZipRequest> => useZipList(PATHS.requests, {}, enabled, parseRequest, nextRequests);
export const useZipApprovals = (enabled: boolean): ZipList<ZipApproval> => useZipList(PATHS.approvals, {}, enabled, parseApproval, nextApprovals);
export const useZipPurchaseOrders = (enabled: boolean): ZipList<ZipPurchaseOrder> => useZipList(PATHS.purchaseOrders, {}, enabled, parsePurchaseOrder, nextOrders);

export interface ZipOne<T> {
  data: T | null;
  loading: boolean;
  error: OsError | null;
}

function useOne<T>(path: string | null, parse: (v: unknown) => T): ZipOne<T> {
  const q = useQuery<unknown>(path, undefined, LIVE);
  const data = useMemo(() => (q.data === undefined || q.data === null ? null : parse(q.data)), [q.data, parse]);
  return { data, loading: q.loading && !data, error: q.error };
}

export const useZipRequest = (id: string | null): ZipOne<ZipRequestDetail> => useOne(id ? PATHS.request(id) : null, parseRequestDetail);
export const useZipPurchaseOrder = (id: string | null): ZipOne<ZipPurchaseOrder> => useOne(id ? PATHS.purchaseOrder(id) : null, parsePurchaseOrder);

/** My Zip records matched to an Omegastar PO; [] while loading, on failure, or with Zip off (fail quiet). */
export function useZipMatches(entityId: string | null, enabled: boolean): ZipRecord[] {
  const q = useQuery<unknown>(enabled && entityId ? PATHS.matches : null, entityId ? matchQuery(entityId) : undefined, LIVE);
  return useMemo(() => (q.error || q.data === undefined || q.data === null ? [] : parseMatches(q.data)), [q.data, q.error]);
}

/** Zip on this server, for pages that only add a little Zip to what they show: off unless it has records. */
export function useZipOn(enabled = true): { on: boolean; summary: ZipSummary | null } {
  const s = useZipSummary(enabled);
  return { on: enabled && hasRecords(s.mode) && !!s.summary, summary: s.summary };
}
