// A small keyed store for page data too big for tab params (a sheet's cells, a model file).
// IndexedDB in every runtime: the desktop webview keeps it in the app's data directory.
// Keys are "<kind>/<tab or doc id>[/<part>]".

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

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(d.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const store = {
  get: <T = unknown>(key: string) => run<T | undefined>("readonly", (s) => s.get(key)),
  set: (key: string, value: unknown) => run<void>("readwrite", (s) => s.put(value, key)),
  delete: (key: string) => run<void>("readwrite", (s) => s.delete(key)),
  keys: (prefix: string) =>
    run<IDBValidKey[]>("readonly", (s) => s.getAllKeys(IDBKeyRange.bound(prefix, prefix + "￿"))).then((k) =>
      k.map(String),
    ),
};

/** Calls `fn` at most once per `ms`, always with the latest value (for autosave). */
export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms = 400) {
  let t: ReturnType<typeof setTimeout> | undefined;
  let last: A;
  const d = (...a: A) => {
    last = a;
    clearTimeout(t);
    t = setTimeout(() => fn(...last), ms);
  };
  d.flush = () => {
    if (t !== undefined) {
      clearTimeout(t);
      t = undefined;
      fn(...last);
    }
  };
  return d;
}
