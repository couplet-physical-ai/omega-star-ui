// The canonical bundle index and digest Omegastar computes at ingest (CONTRACT §5.2). The digest, not the zip hash,
// is the version identity clients verify, so this must agree byte for byte with the server.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson, sha256Hex } from "./canonical";

export const BUNDLE_SCHEMA = "omegastar-plugin-bundle/1";
export const MANIFEST_FILE = "omegastar-plugin.json";
export const LIMITS = { files: 1000, bytes: 20 * 1024 * 1024, ratio: 100, path: 200 } as const;

/** Content type per extension: lowercase, case-sensitive match. Anything else is rejected by the server. */
export const CONTENT_TYPES: Readonly<Record<string, string>> = {
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json",
  map: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  woff2: "font/woff2",
  wasm: "application/wasm",
  txt: "text/plain; charset=utf-8",
};

export interface BundleFile {
  path: string;
  bytes: Uint8Array;
}
export interface IndexEntry {
  path: string;
  sha256: string;
  size: number;
  type: string;
}
export interface BundleIndex {
  schema: typeof BUNDLE_SCHEMA;
  manifest: unknown;
  files: IndexEntry[];
}
export interface BuiltIndex {
  index: BundleIndex;
  /** The exact bytes that are hashed (canonical JSON). */
  json: string;
  digest: string;
}

const PATH_RE = /^[A-Za-z0-9._/-]{1,200}$/;

export function contentType(path: string): string | null {
  const dot = path.lastIndexOf(".");
  if (dot < 0 || dot < path.lastIndexOf("/")) return null;
  return CONTENT_TYPES[path.slice(dot + 1)] ?? null;
}

/** Why the server would refuse `path` as a bundle path, or null when it is fine. */
export function pathProblem(path: string): string | null {
  if (!PATH_RE.test(path)) return "must match ^[A-Za-z0-9._/-]{1,200}$";
  if (path.startsWith("/")) return "must be relative";
  const parts = path.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return "has an empty, '.' or '..' segment";
  return contentType(path) ? null : `has an extension Omegastar does not accept (${Object.keys(CONTENT_TYPES).join(" ")})`;
}

function entryOf(file: BundleFile): IndexEntry {
  const problem = pathProblem(file.path);
  if (problem) throw new Error(`bundle file ${file.path}: ${problem}`);
  return { path: file.path, sha256: sha256Hex(file.bytes), size: file.bytes.byteLength, type: contentType(file.path)! };
}

/** Builds the canonical index for `manifest` + `files` and its sha256 digest. */
export function buildIndex(manifest: unknown, files: readonly BundleFile[]): BuiltIndex {
  const entries = files.map(entryOf).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const dup = entries.find((e, i) => i > 0 && entries[i - 1].path === e.path);
  if (dup) throw new Error(`bundle file ${dup.path} appears twice`);
  const index: BundleIndex = { schema: BUNDLE_SCHEMA, manifest, files: entries };
  const json = canonicalJson(index);
  return { index, json, digest: sha256Hex(Buffer.from(json, "utf8")) };
}

/** Problems against the server's ingest limits (count, decoded size, remote entry present). */
export function bundleProblems(manifest: { remote?: { entry?: string } }, files: readonly BundleFile[]): string[] {
  const out: string[] = [];
  const total = files.reduce((n, f) => n + f.bytes.byteLength, 0);
  if (files.length > LIMITS.files) out.push(`${files.length} files: Omegastar accepts at most ${LIMITS.files}`);
  if (total > LIMITS.bytes) out.push(`${total} bytes: Omegastar accepts at most ${LIMITS.bytes} (20 MiB)`);
  const entry = manifest.remote?.entry;
  if (entry && !files.some((f) => f.path === entry)) out.push(`remote.entry ${entry} is not in the bundle`);
  return out;
}

export interface BundleDir {
  manifest: unknown;
  manifestText: string;
  files: BundleFile[];
  /** Built files left out because Omegastar does not accept their extension (e.g. index.html). */
  skipped: string[];
}

function walk(root: string, rel: string, out: string[]): void {
  for (const name of readdirSync(join(root, rel)).sort()) {
    const path = rel ? `${rel}/${name}` : name;
    const st = lstatSync(join(root, path));
    if (st.isSymbolicLink()) throw new Error(`${path} is a symlink: bundles may not contain symlinks`);
    if (st.isDirectory()) walk(root, path, out);
    else out.push(path);
  }
}

/** Reads a built plugin directory (`dist/`): the root manifest, the accepted files, and what was skipped. */
export function readBundleDir(dir: string): BundleDir {
  const paths: string[] = [];
  walk(dir, "", paths);
  if (!paths.includes(MANIFEST_FILE)) throw new Error(`${dir} has no ${MANIFEST_FILE}: build with omegastarPlugin() first`);
  const manifestText = readFileSync(join(dir, MANIFEST_FILE), "utf8");
  const rest = paths.filter((p) => p !== MANIFEST_FILE);
  const skipped = rest.filter((p) => !contentType(p));
  const files = rest.filter((p) => contentType(p)).map((path) => ({ path, bytes: new Uint8Array(readFileSync(join(dir, path))) }));
  return { manifest: JSON.parse(manifestText), manifestText, files, skipped };
}
