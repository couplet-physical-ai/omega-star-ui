// InvenTree's warehouse view of a part for Procurement's line items: on hand, suppliers and a
// link, read through Omegastar only when a row is drawn, at most 4 requests at once, kept for the session.

import { useEffect, useState } from "react";
import { data, toOsError, useOsStatus } from "../../../omega/data";

export interface ItSupplier {
  supplier: string | null;
  sku: string | null;
  mpn: string | null;
}
interface ItSummary {
  id: number;
  ipn: string | null;
  units?: string | null;
  in_stock?: number | null;
  url?: string | null;
  stock?: { total: number; truncated?: boolean };
  suppliers?: ItSupplier[];
}
interface PartInventree {
  link: { inventree_part_id: number; matched_by: string } | null;
  inventree: ItSummary | null;
}

export type Warehouse =
  | { kind: "ok"; id: number; total: number | null; units: string | null; suppliers: ItSupplier[]; url: string | null; truncated: boolean }
  | { kind: "none" }
  | { kind: "unavailable"; why: string }
  | { kind: "signed-out" };

/** An Omegastar part id when known (Inbound's lots), else the part number (a local purchase request line). */
export interface PartRef {
  partId?: string | null;
  partNumber: string;
}

const MAX_CONCURRENT = 4;
const RETRY_MS = 60_000;
const STOCK_PAGES = 5;
const NOT_LINKED: Warehouse = { kind: "none" };

export const refKey = (r: PartRef) => (r.partId ? `id:${r.partId}` : `pn:${r.partNumber.trim().toLowerCase()}`);

// ---------- loading ----------

function summary(it: ItSummary, total: number | null): Warehouse {
  return { kind: "ok", id: it.id, total, units: it.units ?? null, suppliers: it.suppliers ?? [], url: it.url ?? null, truncated: !!it.stock?.truncated };
}

async function byPart(id: string): Promise<Warehouse> {
  const r = await data.query<PartInventree>(`/parts/${encodeURIComponent(id)}/inventree`, undefined, { maxAgeMs: RETRY_MS * 5 });
  if (!r?.link || !r.inventree) return NOT_LINKED;
  return summary(r.inventree, r.inventree.stock?.total ?? r.inventree.in_stock ?? null);
}

/** InvenTree's stock items for a part, summed (paged by next_offset). */
async function stockTotal(partId: number): Promise<number> {
  let total = 0;
  let offset: number | null = 0;
  for (let i = 0; i < STOCK_PAGES && offset !== null; i++) {
    const page: { items?: { quantity?: number }[]; next_offset?: number | null } = await data.query("/integrations/inventree/stock", { part_id: partId, limit: 200, offset });
    total += (page?.items ?? []).reduce((s, x) => s + Number(x.quantity ?? 0), 0);
    offset = page?.next_offset ?? null;
  }
  return total;
}

/** A part number with no Omegastar part: InvenTree's part whose IPN is that number. */
async function byNumber(pn: string): Promise<Warehouse> {
  const r = await data.query<{ items?: ItSummary[] }>("/integrations/inventree/parts", { q: pn, limit: 10 }, { maxAgeMs: RETRY_MS * 5 });
  const hit = (r?.items ?? []).find((p) => (p.ipn ?? "").toLowerCase() === pn.trim().toLowerCase());
  if (!hit) return NOT_LINKED;
  return summary(hit, hit.in_stock ?? (await stockTotal(hit.id)));
}

const SIGNED_OUT = new Set(["signed_out", "unauthorized"]);

function failed(e: unknown): Warehouse {
  const err = toOsError(e);
  if (SIGNED_OUT.has(err.code ?? "") || err.status === 401) return { kind: "signed-out" };
  if (err.status === 503) return { kind: "unavailable", why: "InvenTree isn't connected on this Omega Star server." };
  return { kind: "unavailable", why: err.status ? `InvenTree didn't answer (${err.status} ${err.code ?? ""}).` : err.message };
}

// ---------- a small session cache with a concurrency limit ----------

interface Entry {
  value: Warehouse | null;
  promise: Promise<Warehouse>;
  at: number;
  /** Rows showing this part now; a queued read no row waits for any more is dropped. */
  waiters: number;
  watched: boolean;
}

const cache = new Map<string, Entry>();
const queue: (() => void)[] = [];
let active = 0;
/** 503 integration_not_configured is server-wide: stop asking for the rest of the session. */
let offAtServer: Warehouse | null = null;

function pump() {
  while (active < MAX_CONCURRENT && queue.length) queue.shift()!();
}

/** Run `fn` when a slot is free, unless nobody wants the answer by then. */
function limited(key: string, fn: () => Promise<Warehouse>): Promise<Warehouse> {
  return new Promise((resolve) => {
    queue.push(() => {
      const e = cache.get(key);
      if (e?.watched && e.waiters <= 0) return void (cache.delete(key), resolve(NOT_LINKED));
      active++;
      fn()
        .catch(failed)
        .then(resolve)
        .finally(() => (active--, pump()));
    });
    pump();
  });
}

const expired = (e: Entry) => e.value?.kind === "signed-out" || (e.value?.kind === "unavailable" && Date.now() - e.at > RETRY_MS);

/**
 * The warehouse view of a part: cached for the session; transient failures are asked again after
 * a minute. `watch`: a row on screen waits for it (release with `unwatch` when it goes).
 */
export function warehouseOf(ref: PartRef, watch = false): Promise<Warehouse> {
  if (offAtServer) return Promise.resolve(offAtServer);
  const key = refKey(ref);
  const hit = cache.get(key);
  const add = watch ? 1 : 0;
  if (hit && !expired(hit)) {
    hit.waiters += add;
    return hit.promise;
  }
  const entry: Entry = { value: null, at: Date.now(), waiters: (hit?.waiters ?? 0) + add, watched: watch || !!hit?.watched, promise: Promise.resolve(NOT_LINKED) };
  cache.set(key, entry);
  entry.promise = limited(key, () => (ref.partId ? byPart(ref.partId) : byNumber(ref.partNumber))).then((w) => {
    entry.value = w;
    entry.at = Date.now();
    if (w.kind === "unavailable" && w.why.includes("isn't connected")) offAtServer = w;
    return w;
  });
  return entry.promise;
}

/** The answer already in the cache, if any (rows drawn again paint at once). */
export const peekWarehouse = (ref: PartRef): Warehouse | null => offAtServer ?? cache.get(refKey(ref))?.value ?? null;

function unwatch(key: string) {
  const e = cache.get(key);
  if (e) e.waiters--;
}

const SIGNED_OUT_VIEW: Warehouse = { kind: "signed-out" };

/** A row's warehouse view: null while it loads; asks only while the row is on screen and signed in. */
export function useWarehouse(ref: PartRef | null): Warehouse | null {
  const key = ref ? refKey(ref) : "";
  const signedIn = useOsStatus().signedIn;
  const [w, setW] = useState<Warehouse | null>(() => (ref ? peekWarehouse(ref) : null));
  useEffect(() => {
    if (!ref || !signedIn) return;
    let alive = true;
    setW(peekWarehouse(ref));
    void warehouseOf(ref, true).then((x) => alive && setW(x));
    return () => {
      alive = false;
      unwatch(key);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, signedIn]);
  if (!ref) return null;
  return signedIn ? w : SIGNED_OUT_VIEW;
}

/** For tests. */
export function resetWarehouses() {
  cache.clear();
  queue.length = 0;
  active = 0;
  offAtServer = null;
}
