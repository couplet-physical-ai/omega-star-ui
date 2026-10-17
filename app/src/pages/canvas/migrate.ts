// "Upload to Omegastar": the local log seeds a new server canvas's cache, the board syncs it up, and the
// local copy is marked (never deleted) once the server reads back every shape the board has.

import type { CanvasApi, CanvasInfo } from "./api";
import { fromJson } from "./json";
import { hasContent, normalizeDoc, openSharedLog, type BlobStore, type CanvasDoc } from "./canvasHost";

export const LOCAL_PREFIX = "canvas/";
export const serverKey = (id: string) => `canvas/os/${id}`;
export const migratingKey = (id: string) => `canvas/migrating/${id}`;

/** A local board's key is `canvas/<tab id>`; server caches and markers have a second segment. */
export const isLocalKey = (k: string) => k.startsWith(LOCAL_PREFIX) && !k.slice(LOCAL_PREFIX.length).includes("/");

export interface LocalBoard {
  key: string;
  doc: CanvasDoc;
}

export interface KeyedStore extends BlobStore {
  keys(prefix: string): Promise<string[]>;
}

/** The boards on this device that have something on them, uploaded or not. */
export async function localBoards(s: KeyedStore): Promise<LocalBoard[]> {
  const keys = (await s.keys(LOCAL_PREFIX)).filter(isLocalKey);
  const docs = await Promise.all(keys.map(async (key) => ({ key, doc: normalizeDoc(await s.get(key)) })));
  return docs.filter((b) => hasContent(b.doc));
}

export interface Migration {
  from: string;
  at: number;
}

/** Creates the server canvas and seeds its cache with the local board; the board then uploads it. */
export async function startMigration(api: CanvasApi, s: BlobStore, from: string, name: string): Promise<CanvasInfo> {
  const doc = normalizeDoc(await s.get(from));
  if (!hasContent(doc)) throw new Error("That board is empty: there is nothing to move.");
  if (doc.migratedTo) throw new Error("That board is already on Omega Star.");
  const created = await api.create(name.trim().slice(0, 200) || "Canvas");
  // The whole local log counts as pending until the first sync carries it up.
  const seed: CanvasDoc = { v: 1, snapshot: doc.snapshot, updates: doc.updates.slice(), pending: doc.updates.length + 1 };
  await s.set(serverKey(created.id), seed);
  await s.set(migratingKey(created.id), { from, at: Date.now() } satisfies Migration);
  return created;
}

/**
 * A new shared canvas seeded with a copy of the board under `from` (the scratchpad's cache): its
 * first sync carries everything up. The source stays as it is and isn't marked.
 */
export async function copyBoard(api: CanvasApi, s: BlobStore, from: string, name: string): Promise<CanvasInfo> {
  const doc = normalizeDoc(await s.get(from));
  if (!hasContent(doc)) throw new Error("Your scratchpad is empty: there is nothing to copy yet.");
  const created = await api.create(name.trim().slice(0, 200) || "Canvas");
  const seed: CanvasDoc = { v: 1, snapshot: doc.snapshot, updates: doc.updates.slice(), pending: doc.updates.length + 1 };
  await s.set(serverKey(created.id), seed);
  return created;
}

export async function pendingMigration(s: BlobStore, id: string): Promise<Migration | null> {
  const m = (await s.get(migratingKey(id))) as Partial<Migration> | undefined;
  return m && typeof m.from === "string" ? { from: m.from, at: Number(m.at) || 0 } : null;
}

interface ReadOut {
  shapes?: { id?: unknown }[];
}

/** Every shape id a read result names (arrows are shapes too). */
export function readIds(r: unknown): Set<string> {
  const shapes = ((fromJson(r) ?? {}) as ReadOut).shapes;
  const ids = Array.isArray(shapes) ? shapes.map((x) => x?.id).filter((x): x is string => typeof x === "string") : [];
  return new Set(ids);
}

/** Ids the board has that the server's copy is missing. */
export function missing(local: Set<string>, server: Set<string>): string[] {
  return [...local].filter((id) => !server.has(id));
}

export interface VerifyDeps {
  /** The live board's read (copperCanvas.read). */
  localRead(): unknown;
  /** The server's read (GET /canvases/{id}/read). */
  serverRead(): Promise<unknown>;
  sleep?(ms: number): Promise<void>;
  tries?: number;
}

/** True once the server has every id the board has (it may lag the sync by a moment). */
export async function verifyUpload(d: VerifyDeps): Promise<boolean> {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const local = readIds(d.localRead());
  for (let i = 0; i < (d.tries ?? 8); i++) {
    if (missing(local, readIds(await d.serverRead())).length === 0) return true;
    await sleep(500 * (i + 1));
  }
  return false;
}

/** The upload is safe on the server: mark the local board (kept as is) and drop the marker. */
export async function finishMigration(s: KeyedStore & { delete(k: string): Promise<void> }, id: string, m: Migration) {
  // Through the shared log, so a tab still showing the local board doesn't write the mark away.
  const shared = openSharedLog(s, m.from);
  try {
    await shared.loaded;
    shared.log.markMigrated(id);
    await shared.log.flush();
  } finally {
    shared.release();
  }
  await s.delete(migratingKey(id));
}
