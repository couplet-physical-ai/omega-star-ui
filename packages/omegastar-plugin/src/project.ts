// One plugin project on disk: manifest, built dist/, config API specs, and the checks `validate`/`pack` share.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildIndex, bundleProblems, MANIFEST_FILE, readBundleDir, type BuiltIndex, type BundleDir } from "./bundle";
import { canonicalJson } from "./canonical";
import { API_SLUG_RE, validateManifest, type ManifestOptions, type PluginManifest, type Problem } from "./manifest";
import { checkSharedRanges, HOST_SHARED } from "./shared";
import { zip } from "./zip";

export interface Report {
  errors: Problem[];
  warnings: Problem[];
}
export interface ApiSpecFile {
  file: string;
  slug: string;
  spec: Record<string, unknown>;
}
export interface Packed extends BuiltIndex {
  zipPath: string;
  zipBytes: Buffer;
  files: number;
  size: number;
  skipped: string[];
}

export function readManifest(root: string): PluginManifest {
  const path = join(root, MANIFEST_FILE);
  if (!existsSync(path)) throw new Error(`no ${MANIFEST_FILE} in ${root}`);
  return JSON.parse(readFileSync(path, "utf8")) as PluginManifest;
}

export function apiSpecs(root: string): ApiSpecFile[] {
  const dir = join(root, "apis");
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  return files.map((f) => {
    const spec = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;
    return { file: `apis/${f}`, slug: String(spec.slug ?? f.slice(0, -5)), spec };
  });
}

function checkApiSpec(a: ApiSpecFile, m: PluginManifest, r: Report): void {
  if (a.spec.schema !== "omegastar-api/1") r.errors.push({ path: `${a.file} schema`, message: 'must be "omegastar-api/1"' });
  if (!API_SLUG_RE.test(a.slug)) r.errors.push({ path: `${a.file} slug`, message: `must match ${API_SLUG_RE.source}` });
  if (a.file !== `apis/${a.slug}.json`) r.warnings.push({ path: a.file, message: `name it apis/${a.slug}.json (its slug)` });
  if (!(m.apis ?? []).includes(a.slug)) r.warnings.push({ path: a.file, message: `${a.slug} is not listed in the manifest's "apis"` });
}

const isKeyframe = (sel: string): boolean => /^(from|to|[\d.]+%)(\s*,\s*(from|to|[\d.]+%))*$/.test(sel.trim());

/** `css.replace(/\/\*[\s\S]*?\*\//g, "")`: closed comments dropped, an unclosed one left as is. */
function withoutComments(css: string): string {
  let out = "";
  let at = 0;
  for (let a = css.indexOf("/*"), b = a < 0 ? -1 : css.indexOf("*/", a + 2); b >= 0; a = css.indexOf("/*", at), b = a < 0 ? -1 : css.indexOf("*/", a + 2)) {
    out += css.slice(at, a);
    at = b + 2;
  }
  return out + css.slice(at);
}

/** Selectors in `css` that are not scoped to a `.<prefix>…` class (plugin CSS is global and never unloaded). */
export function unscopedSelectors(css: string, prefix: string): string[] {
  // Comments out, then each non-empty run before a "{" since the last "{", "}" or ";": linear, unlike the regexes.
  const src = withoutComments(css);
  const preludes: string[] = [];
  for (let i = 0, start = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch !== "{" && ch !== "}" && ch !== ";") continue;
    if (ch === "{" && i > start) preludes.push(src.slice(start, i).trim());
    start = i + 1;
  }
  const rules = preludes.filter((p) => !p.startsWith("@") && !isKeyframe(p));
  return rules.flatMap((p) => p.split(",").map((s) => s.trim())).filter((s) => s && !s.includes(`.${prefix}`));
}

function checkCss(dir: BundleDir, m: PluginManifest, r: Report): void {
  for (const f of dir.files.filter((x) => x.path.endsWith(".css"))) {
    const bad = unscopedSelectors(Buffer.from(f.bytes).toString("utf8"), m.remote.name);
    if (bad.length) r.warnings.push({ path: f.path, message: `${bad.length} selector(s) not scoped to .${m.remote.name}…: ${bad.slice(0, 3).join(" | ")}` });
  }
}

function checkMf(dir: BundleDir, m: PluginManifest, host: Readonly<Record<string, string>>, r: Report): void {
  const mf = dir.files.find((f) => f.path === "mf-manifest.json");
  if (!mf) return void r.errors.push({ path: "dist/mf-manifest.json", message: "missing: build with omegastarPlugin()" });
  const parsed = JSON.parse(Buffer.from(mf.bytes).toString("utf8")) as { exposes?: { path?: string }[] };
  r.errors.push(...checkSharedRanges(parsed, host));
  const built = new Set((parsed.exposes ?? []).map((e) => e.path));
  for (const key of Object.keys(m.exposes ?? {})) {
    if (!built.has(key)) r.errors.push({ path: `exposes.${key}`, message: "is not in the build's mf-manifest.json: rebuild" });
  }
}

function checkDist(distDir: string, m: PluginManifest, host: Readonly<Record<string, string>>, r: Report): void {
  const dir = readBundleDir(distDir);
  if (canonicalJson(dir.manifest) !== canonicalJson(m)) r.errors.push({ path: `dist/${MANIFEST_FILE}`, message: "differs from the source manifest: rebuild" });
  r.errors.push(...bundleProblems(m, dir.files).map((message) => ({ path: "dist", message })));
  const skipped = dir.skipped.filter((p) => !/^[^/]+\.zip$/.test(p));
  if (skipped.length) r.warnings.push({ path: "dist", message: `left out of the bundle (extension not accepted): ${skipped.join(", ")}` });
  checkMf(dir, m, host, r);
  checkCss(dir, m, r);
}

/** Everything `omegastar-plugin validate` checks. The dist checks run only when `dist/` exists. */
export function validateProject(root: string, host: Readonly<Record<string, string>> = HOST_SHARED, distDir = join(root, "dist"), opts: ManifestOptions = {}): Report {
  const m = readManifest(root);
  const r: Report = validateManifest(m, opts);
  if (r.errors.length) return r;
  for (const a of apiSpecs(root)) checkApiSpec(a, m, r);
  if (existsSync(distDir)) checkDist(distDir, m, host, r);
  else r.warnings.push({ path: "dist", message: "not built yet: run omegastar-plugin build to check the bundle" });
  return r;
}

/** Builds the deterministic zip of `dist/` and the digest Omegastar will compute; writes dist/<id>-<version>.zip. */
export function packProject(root: string, distDir = join(root, "dist"), write = true): Packed {
  const dir = readBundleDir(distDir);
  const m = dir.manifest as PluginManifest;
  const built = buildIndex(m, dir.files);
  const zipBytes = zip([{ path: MANIFEST_FILE, bytes: Buffer.from(dir.manifestText, "utf8") }, ...dir.files]);
  const zipPath = join(distDir, `${m.id}-${m.version}.zip`);
  if (write) writeFileSync(zipPath, zipBytes);
  const size = dir.files.reduce((n, f) => n + f.bytes.byteLength, 0);
  return { ...built, zipPath, zipBytes, files: dir.files.length, size, skipped: dir.skipped.filter((p) => !p.endsWith(".zip")) };
}
