// A small keyed store for page data too big for tab params (a sheet's cells, a model file).
// IndexedDB in every runtime: the desktop webview keeps it in the app's data directory.
// Keys are "<kind>/<tab or doc id>[/<part>]".
//
// Every write is announced (./storeEvents): `store.subscribe(prefix, fn)` hears it, in this
// window and in others. A writer that isn't the page itself (a page tool) passes an origin,
// `store.set(key, value, { origin: "tool" })`, and the open page reloads (useStoreReload).
// `store.sync()` flushes every pending debounced autosave and waits for writes in flight, so
// a tool reads what the person sees.

import { announce, subscribe } from "./storeEvents";

export { subscribe, useStoreReload, isExternal, type StoreChange } from "./storeEvents";

const DB = "omega-star";
const STORE = "docs";

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

const inflight = new Set<Promise<unknown>>();

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const p = db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(d.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
      }),
  );
  if (mode === "readwrite") {
    inflight.add(p);
    const done = () => inflight.delete(p);
    p.then(done, done);
  }
  return p;
}

export interface WriteOptions {
  /** Who is writing, when it isn't the page that owns the key (e.g. "tool"). Open pages reload on it. */
  origin?: string;
}

/** Debounced autosaves waiting to run (see debounce); store.sync() flushes them. */
const pending = new Set<{ flush(): void }>();

export const store = {
  get: <T = unknown>(key: string) => run<T | undefined>("readonly", (s) => s.get(key)),
  set: (key: string, value: unknown, opts: WriteOptions = {}) =>
    run<void>("readwrite", (s) => s.put(value, key)).then(() => announce(key, opts.origin ?? null)),
  delete: (key: string, opts: WriteOptions = {}) =>
    run<void>("readwrite", (s) => s.delete(key)).then(() => announce(key, opts.origin ?? null, true)),
  keys: (prefix: string) =>
    run<IDBValidKey[]>("readonly", (s) => s.getAllKeys(IDBKeyRange.bound(prefix, prefix + "￿"))).then((k) =>
      k.map(String),
    ),
  /** Hear every change under `prefix` (see storeEvents.ts). */
  subscribe,
  /** Flush pending autosaves and wait for every write in flight. */
  async sync() {
    for (const d of [...pending]) d.flush();
    // A flushed autosave starts its write synchronously, or one microtask later.
    await Promise.resolve();
    while (inflight.size) await Promise.allSettled([...inflight]);
  },
};

/** Calls `fn` at most once per `ms`, always with the latest value (for autosave). */
export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms = 400) {
  let t: ReturnType<typeof setTimeout> | undefined;
  let last: A;
  const run = () => {
    t = undefined;
    pending.delete(d);
    fn(...last);
  };
  const d = (...a: A) => {
    last = a;
    clearTimeout(t);
    t = setTimeout(run, ms);
    pending.add(d);
  };
  d.flush = () => {
    if (t !== undefined) {
      clearTimeout(t);
      run();
    }
  };
  /** Drop the pending call (the data was replaced from outside). */
  d.cancel = () => {
    clearTimeout(t);
    t = undefined;
    pending.delete(d);
  };
  return d;
}
