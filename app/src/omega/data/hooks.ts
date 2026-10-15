// React hooks over the mirror (docs/omegastar-ui.md). Each subscribes to exactly the types it
// reads, so a delta re-renders only the components showing a type it changed.

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { OsError, toOsError, uuidv7, type WriteOpts } from "./backend";
import { data } from "./client";
import { mirror, type LocalChange, type MirrorMeta } from "./mirror";
import type { Id, MirrorRows, MirrorType, OsStatus, WriteMethod } from "./types";

const subscribeType = (type: string) => (fn: () => void) => {
  mirror.start();
  return mirror.subscribe(type, fn);
};
const subscribeStatus = (fn: () => void) => {
  mirror.start();
  return mirror.subscribeStatus(fn);
};

/** Sign-in and sync state (os_status). */
export function useOsStatus(): OsStatus {
  return useSyncExternalStore(subscribeStatus, () => mirror.status);
}

/** Whether the status and the first mirror have arrived. */
export function useMirrorMeta(): MirrorMeta {
  return useSyncExternalStore(subscribeStatus, () => mirror.meta);
}

/** A type's version: bumps whenever its rows (or, for on-demand types, the server's) change. */
export function useTypeVersion(type: string): number {
  const sub = useMemo(() => subscribeType(type), [type]);
  return useSyncExternalStore(sub, () => mirror.version(type));
}

/** Ids of a type whose optimistic write hasn't been answered yet (rows show them as pending). */
export function usePending(type: MirrorType): ReadonlySet<Id> {
  return useSyncExternalStore(mirror.subscribePending, () => mirror.pendingIds(type));
}

/** Every row of a mirrored type; the same array until that type changes. */
export function useTable<K extends MirrorType>(type: K): readonly MirrorRows[K][] {
  const sub = useMemo(() => subscribeType(type), [type]);
  return useSyncExternalStore(sub, () => mirror.rows(type)) as readonly MirrorRows[K][];
}

/** One row by id (null while absent); re-renders only when that row object changes. */
export function useRow<K extends MirrorType>(type: K, id: Id | null | undefined): MirrorRows[K] | null {
  const sub = useMemo(() => subscribeType(type), [type]);
  return useSyncExternalStore(sub, () => mirror.row(type, id)) as MirrorRows[K] | null;
}

/** Rows grouped by a key (e.g. stock levels by part_id); rebuilt only when the type changes. */
export function useIndex<K extends MirrorType, Key>(type: K, keyFn: (row: MirrorRows[K]) => Key): Map<Key, MirrorRows[K][]> {
  const v = useTypeVersion(type);
  const fn = useRef(keyFn);
  fn.current = keyFn;
  return useMemo(() => {
    void v;
    const out = new Map<Key, MirrorRows[K][]>();
    for (const r of mirror.table(type).values() as Iterable<MirrorRows[K]>) {
      const k = fn.current(r);
      const list = out.get(k);
      if (list) list.push(r);
      else out.set(k, [r]);
    }
    return out;
  }, [type, v]);
}

/** Rows by a unique key (e.g. parts by part_number); the last row wins on a clash. */
export function useLookup<K extends MirrorType, Key>(type: K, keyFn: (row: MirrorRows[K]) => Key): Map<Key, MirrorRows[K]> {
  const v = useTypeVersion(type);
  const fn = useRef(keyFn);
  fn.current = keyFn;
  return useMemo(() => {
    void v;
    const out = new Map<Key, MirrorRows[K]>();
    for (const r of mirror.table(type).values() as Iterable<MirrorRows[K]>) out.set(fn.current(r), r);
    return out;
  }, [type, v]);
}

export interface WriteRequest {
  method: WriteMethod;
  path: string;
  body?: unknown;
  opts: WriteOpts & { idempotencyKey: string };
  optimistic?: LocalChange[];
}

export interface UseWriteOpts extends WriteOpts {
  /** Shown at once, rolled back if the server says no (give new rows a client `id`: uuidv7()). */
  optimistic?: LocalChange | LocalChange[];
}

export interface WriteState {
  pending: boolean;
  error: OsError | null;
}

/**
 * Writes with optimistic local rows. `write` rejects on failure (after rolling back);
 * `retry` re-sends the last failed write with the same Idempotency-Key.
 */
export function useWrite() {
  const [state, setState] = useState<WriteState>({ pending: false, error: null });
  const failed = useRef<WriteRequest | null>(null);

  const send = useCallback(async <T,>(req: WriteRequest): Promise<T> => {
    setState({ pending: true, error: null });
    const local = req.optimistic?.length ? mirror.local(req.optimistic) : null;
    try {
      const out = await data.write<T>(req.method, req.path, req.body, req.opts);
      local?.done();
      failed.current = null;
      setState({ pending: false, error: null });
      return out;
    } catch (e) {
      local?.undo();
      const err = toOsError(e);
      failed.current = req;
      setState({ pending: false, error: err });
      throw err;
    }
  }, []);

  const write = useCallback(
    <T = unknown,>(method: WriteMethod, path: string, body?: unknown, opts: UseWriteOpts = {}) => {
      const { optimistic, ...rest } = opts;
      const list = optimistic ? (Array.isArray(optimistic) ? optimistic : [optimistic]) : undefined;
      return send<T>({ method, path, body, optimistic: list, opts: { ...rest, idempotencyKey: rest.idempotencyKey ?? uuidv7() } });
    },
    [send],
  );

  const retry = useCallback(<T = unknown,>() => (failed.current ? send<T>(failed.current) : Promise.reject(new OsError("Nothing to retry"))), [send]);
  const clearError = useCallback(() => setState((s) => ({ ...s, error: null })), []);

  return { write, retry, clearError, ...state };
}
