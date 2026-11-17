// The files a model refers to (a .gltf's .bin and textures), wherever they come from: a folder on
// desktop (paths through the bridge) or files a person picked or dropped in a browser. One `Resolve`.

import { baseName, detectFormat, EXTENSIONS } from "./formats";

/** Bytes of a file next to the model, by the relative URI the model uses. */
export type Resolve = (relative: string) => Promise<Uint8Array>;

/** A picked or dropped file with its path inside what was picked ("models/scene.bin", or just a name). */
export interface PickedFile {
  path: string;
  file: File;
}

/** Thrown when a model refers to files that were not given; `missing` are its relative URIs. */
export class MissingFiles extends Error {
  missing: string[];
  constructor(missing: string[]) {
    super(`This model refers to separate files that weren't found: ${missing.join(", ")}.`);
    this.name = "MissingFiles";
    this.missing = missing;
  }
}

const MAX_FILES = 4000;
const MAX_DEPTH = 8;

/** "./a\\b/../c.bin" → "a/c.bin": forward slashes, no dots, no leading slash. */
export function normalizeRel(p: string): string {
  const out: string[] = [];
  for (const part of p.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function dirOf(p: string) {
  const n = normalizeRel(p);
  const i = n.lastIndexOf("/");
  return i >= 0 ? n.slice(0, i) : "";
}

/** Look up `rel` next to `modelPath`; a name that appears only once anywhere is found too. */
export function fileResolver(files: PickedFile[], modelPath: string): Resolve {
  const byPath = new Map(files.map((f) => [normalizeRel(f.path).toLowerCase(), f.file]));
  const byName = new Map<string, File | null>();
  for (const f of files) {
    const k = baseName(f.path).toLowerCase();
    byName.set(k, byName.has(k) ? null : f.file);
  }
  const dir = dirOf(modelPath);
  return async (rel) => {
    const key = normalizeRel(dir ? `${dir}/${rel}` : rel).toLowerCase();
    const f = byPath.get(key) ?? byName.get(baseName(rel).toLowerCase());
    if (!f) throw new Error(`${rel} wasn't among the files given`);
    return new Uint8Array(await f.arrayBuffer());
  };
}

/** Desktop: files next to a model on disk, read through the bridge. */
export function pathResolver(dir: string, read: (path: string) => Promise<Uint8Array>): Resolve {
  return (rel) => read(joinPath(dir, rel));
}

export function joinPath(dir: string, rel: string) {
  if (!dir) return rel;
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return dir.replace(/[\\/]$/, "") + sep + rel.replace(/^\.\//, "").replace(/[\\/]/g, sep);
}

/** Keeps what a resolver read, so a browser tab can reopen a separate-file model later. */
export function recording(resolve: Resolve, into: Record<string, Uint8Array>): Resolve {
  return async (rel) => (into[rel] = await resolve(rel));
}

export function storedResolver(files: Record<string, Uint8Array>): Resolve {
  return async (rel) => {
    const b = files[rel];
    if (!b) throw new Error(`${rel} wasn't kept`);
    return b;
  };
}

const RANK: Record<string, number> = { gltf: 0, glb: 1 };
const depth = (p: string) => normalizeRel(p).split("/").length;

/** The model to open out of several files: glTF first, then the shallowest, then by name. */
export function primaryModel(files: PickedFile[]): PickedFile | null {
  const models = files.filter((f) => detectFormat(f.path) !== null);
  const rank = (f: PickedFile) => RANK[detectFormat(f.path) ?? ""] ?? 2;
  models.sort((a, b) => rank(a) - rank(b) || depth(a.path) - depth(b.path) || a.path.localeCompare(b.path));
  return models[0] ?? null;
}

/** Where to look for a model already opened from its bytes: the shallowest file of that name. */
export function locate(files: PickedFile[], name: string): string {
  const want = baseName(name).toLowerCase();
  const hits = files.filter((f) => baseName(f.path).toLowerCase() === want).sort((a, b) => depth(a.path) - depth(b.path));
  return hits[0]?.path ?? name;
}

/** From an `<input type=file multiple [webkitdirectory]>`: the folder-relative path when there is one. */
export function fromFileList(list: FileList | File[] | null | undefined): PickedFile[] {
  return Array.from(list ?? []).map((file) => ({ path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name, file }));
}

type DirHandle = { kind: "directory"; name: string; values(): AsyncIterable<DirHandle | FileHandle> };
type FileHandle = { kind: "file"; name: string; getFile(): Promise<File> };
type DirPicker = (o?: { id?: string; mode?: "read" }) => Promise<DirHandle>;

export const canPickDirectory = () => typeof (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";

/** A folder through the File System Access API; null when the person cancels. */
export async function pickDirectory(): Promise<PickedFile[] | null> {
  const picker = (globalThis as unknown as { showDirectoryPicker: DirPicker }).showDirectoryPicker;
  let dir: DirHandle;
  try {
    dir = await picker({ id: "cad-models", mode: "read" });
  } catch (e) {
    if ((e as Error).name === "AbortError") return null;
    throw e;
  }
  const out: PickedFile[] = [];
  await walkHandle(dir, "", 0, out);
  return out;
}

async function walkHandle(dir: DirHandle, prefix: string, level: number, out: PickedFile[]) {
  for await (const h of dir.values()) {
    if (out.length >= MAX_FILES) return;
    const path = prefix + h.name;
    if (h.kind === "file") out.push({ path, file: await h.getFile() });
    else if (level < MAX_DEPTH && !h.name.startsWith(".")) await walkHandle(h, path + "/", level + 1, out);
  }
}

type Entry = { isFile: boolean; isDirectory: boolean; name: string; fullPath: string };
type FileEntry = Entry & { file(ok: (f: File) => void, err: (e: unknown) => void): void };
type DirEntry = Entry & { createReader(): { readEntries(ok: (e: Entry[]) => void, err: (e: unknown) => void): void } };

/** Files from a drop, folders included (read now: the DataTransfer empties after the event). */
export function dropped(dt: DataTransfer): Promise<PickedFile[]> {
  const items = Array.from(dt.items ?? []).filter((i) => i.kind === "file");
  const entries = items.map((i) => (i as DataTransferItem & { webkitGetAsEntry?(): Entry | null }).webkitGetAsEntry?.() ?? null);
  if (!entries.length || entries.some((e) => !e)) return Promise.resolve(fromFileList(dt.files));
  return (async () => {
    const out: PickedFile[] = [];
    for (const e of entries as Entry[]) await walkEntry(e, 0, out);
    return out;
  })();
}

async function walkEntry(e: Entry, level: number, out: PickedFile[]): Promise<void> {
  if (out.length >= MAX_FILES) return;
  if (e.isFile) {
    const file = await new Promise<File>((ok, err) => (e as FileEntry).file(ok, err));
    out.push({ path: e.fullPath.replace(/^\//, "") || e.name, file });
  } else if (e.isDirectory && level < MAX_DEPTH) {
    for (const c of await readAll(e as DirEntry)) await walkEntry(c, level + 1, out);
  }
}

async function readAll(d: DirEntry): Promise<Entry[]> {
  const reader = d.createReader();
  const all: Entry[] = [];
  for (;;) {
    const batch = await new Promise<Entry[]>((ok, err) => reader.readEntries(ok, err));
    if (!batch.length) return all;
    all.push(...batch);
  }
}

/** The pickers' accept list: models plus the files a glTF refers to. */
export const ACCEPT_WITH_SIDECARS = [...EXTENSIONS.map((e) => "." + e), ".bin", ".png", ".jpg", ".jpeg", ".webp", ".ktx2"].join(",");
