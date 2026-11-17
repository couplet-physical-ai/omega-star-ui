// The web build's copy of the mirror on disk, like omega-data's mirror.bin.zst: IndexedDB, one copy per
// server + person, read before the network and written (debounced, one transaction) after each change.
// One tab writes at a time (Web Locks), so a write may carry only the types that changed.
// No IndexedDB (tests, a locked-down browser): nothing is kept and the app syncs as before.

import { PLUGIN_CACHE } from "../../shell/offline/swRoutes";
import type { Tables } from "./tables";
import type { Row } from "./types";

const DB = "omega-star-mirror";
const ROWS = "rows";
const META = "meta";
const LOCK = "omega-star.mirror-writer";
/** Past this many rows the copy is dropped, not written: a reload then syncs from the server. */
export const MAX_ROWS = 500_000;
/** At most one write per this (sync.rs PERSIST_EVERY). */
export const PERSIST_EVERY_MS = 2000;
const ACCOUNT_KEY = "omega-star.os-web.account.v1";

export interface DiskMirror {
  seq: number;
  savedAt: string | null;
  entities: Record<string, Row[]>;
}

/** One write: the changed types' rows (all of them for `replace`), the types gone, and the mirror's types. */
export interface DiskWrite {
  replace: boolean;
  seq: number;
  savedAt: string;
  tables: Record<string, Row[]>;
  removed: string[];
  types: string[];
}

export interface MirrorDisk {
  load(owner: string): Promise<DiskMirror | null>;
  save(owner: string, w: DiskWrite): Promise<void>;
  /** Forget one owner's copy (sign-out, another person, Clear cache). */
  drop(owner: string): Promise<void>;
}

/** The verified account a browser last signed in with (who, never a credential), per server. */
export interface SavedAccount {
  server: string;
  email: string;
  name: string;
  personId: string;
  via: string;
}

/** The copy's key: the server and the person, like omega-data's mirror dir. */
export const ownerKey = (server: string, personId: string | null | undefined) => (personId ? `${server}\n${personId}` : null);

const rowKey = (owner: string, type: string) => `${owner}\u0000${type}`;
const ownerRange = (owner: string) => IDBKeyRange.bound(`${owner}\u0000`, `${owner}\u0000\uffff`);

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(ROWS);
        req.result.createObjectStore(META);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });

const result = <T>(req: IDBRequest) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });

type Meta = { seq: number; savedAt: string | null; types: string[] };

async function load(d: IDBDatabase, owner: string): Promise<DiskMirror | null> {
  const tx = d.transaction([ROWS, META], "readonly");
  const meta = await result<Meta | undefined>(tx.objectStore(META).get(owner));
  if (!meta) return null;
  const lists = await Promise.all(meta.types.map((t) => result<Row[] | undefined>(tx.objectStore(ROWS).get(rowKey(owner, t)))));
  // A type the meta names without its rows: a damaged copy, start over from a snapshot.
  if (lists.some((l) => !Array.isArray(l))) return null;
  const entities: Record<string, Row[]> = {};
  meta.types.forEach((t, i) => (entities[t] = lists[i]!));
  return { seq: meta.seq, savedAt: meta.savedAt, entities };
}

function write(d: IDBDatabase, owner: string, w: DiskWrite): Promise<void> {
  const tx = d.transaction([ROWS, META], "readwrite");
  const rows = tx.objectStore(ROWS);
  if (w.replace) rows.delete(ownerRange(owner));
  for (const t of w.removed) rows.delete(rowKey(owner, t));
  for (const [type, list] of Object.entries(w.tables)) rows.put(list, rowKey(owner, type));
  tx.objectStore(META).put({ seq: w.seq, savedAt: w.savedAt, types: w.types } satisfies Meta, owner);
  return done(tx);
}

async function drop(d: IDBDatabase, owner: string): Promise<void> {
  const tx = d.transaction([ROWS, META], "readwrite");
  tx.objectStore(ROWS).delete(ownerRange(owner));
  tx.objectStore(META).delete(owner);
  await done(tx);
}

export function idbDisk(): MirrorDisk {
  let opening: Promise<IDBDatabase | null> | null = null;
  const db = () => (opening ??= open());
  return {
    async load(owner) {
      const d = await db();
      return d ? load(d, owner).catch(() => null) : null;
    },
    async save(owner, w) {
      const d = await db();
      if (d) await write(d, owner, w);
    },
    async drop(owner) {
      const d = await db();
      if (d) await drop(d, owner).catch(() => undefined);
      await dropPluginCache();
    },
  };
}

/** Plugin files the service worker kept for offline use belong to the person too (swRoutes.ts). */
export async function dropPluginCache(): Promise<void> {
  try {
    if (typeof caches !== "undefined") await caches.delete(PLUGIN_CACHE);
  } catch {
    /* no Cache API here */
  }
}

/** What the writer reads at write time: the tables, their seq, the last sync. */
export interface MirrorView {
  owner: string | null;
  tables: Tables;
  seq: number;
  savedAt: string | null;
}

const rowCount = (t: Tables) => [...t.values()].reduce((n, x) => n + x.size, 0);

/** Writes the mirror at most every PERSIST_EVERY_MS, while this tab holds the writer lock. */
export class DiskWriter {
  private dirty: Set<string> | "all" | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private writer = typeof navigator === "undefined" || !navigator.locks;
  private gen = 0;

  constructor(
    private readonly disk: MirrorDisk,
    private readonly view: () => MirrorView,
    private readonly every = PERSIST_EVERY_MS,
  ) {
    this.claim();
  }

  /** The first tab writes; the others wait for its lock and then write everything they hold. */
  private claim() {
    if (this.writer) return;
    void navigator.locks
      .request(LOCK, () => {
        this.writer = true;
        this.mark("all");
        return new Promise<void>(() => {});
      })
      .catch(() => void (this.writer = true));
  }

  /** `types` changed (or "all": a snapshot or a load; none: only the seq and the time); write soon. */
  mark(types: Iterable<string> | "all") {
    if (types === "all" || this.dirty === "all") this.dirty = "all";
    else this.dirty = new Set([...(this.dirty ?? []), ...types]);
    this.timer ??= setTimeout(() => void this.flush(), this.every);
  }

  /** Nothing pending is written (the copy is about to be wiped). */
  cancel() {
    this.gen++;
    this.dirty = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Write what is pending now; resolves after any write already under way. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const dirty = this.dirty;
    const v = this.view();
    if (!dirty || !this.writer || !v.owner || !v.seq) return this.writing;
    this.dirty = null;
    const gen = this.gen;
    this.writing = this.writing.then(() => (gen === this.gen ? this.store(this.view(), dirty) : undefined));
    return this.writing;
  }

  /** Waits out a write in progress (before a wipe, like data.rs's io lock). */
  settled = () => this.writing;

  private async store(v: MirrorView, dirty: Set<string> | "all") {
    const owner = v.owner;
    if (!owner || !v.seq) return;
    try {
      if (rowCount(v.tables) > MAX_ROWS) return await this.disk.drop(owner);
      await this.disk.save(owner, toWrite(v, dirty));
    } catch (e) {
      // Quota or a closed database: the last copy stays whole (one transaction), a delta catches it up.
      console.warn("[omega.data] keeping the mirror on disk", e);
    }
  }
}

/** The write for `dirty`, its rows taken now (IndexedDB clones them as the transaction is built). */
function toWrite(v: MirrorView, dirty: Set<string> | "all"): DiskWrite {
  const replace = dirty === "all";
  const names = replace ? [...v.tables.keys()] : [...dirty];
  const tables: Record<string, Row[]> = {};
  const removed: string[] = [];
  for (const t of names) {
    const table = v.tables.get(t);
    if (table) tables[t] = table.rows() as Row[];
    else removed.push(t);
  }
  return { replace, seq: v.seq, savedAt: v.savedAt ?? new Date().toISOString(), tables, removed, types: [...v.tables.keys()] };
}

export function readAccount(server: string): SavedAccount | null {
  try {
    const a = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? "null") as SavedAccount | null;
    return a && a.server === server && typeof a.personId === "string" && a.personId ? a : null;
  } catch {
    return null;
  }
}

export function writeAccount(a: SavedAccount | null) {
  try {
    if (a) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(a));
    else localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    /* private mode: this page load only */
  }
}

/** Another tab signed this browser out (null) or in as someone (their account). */
export function onAccountChanged(fn: (a: SavedAccount | null) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const on = (e: StorageEvent) => {
    if (e.key !== ACCOUNT_KEY) return;
    try {
      fn(e.newValue ? (JSON.parse(e.newValue) as SavedAccount) : null);
    } catch {
      /* not ours to read */
    }
  };
  window.addEventListener("storage", on);
  return () => window.removeEventListener("storage", on);
}
