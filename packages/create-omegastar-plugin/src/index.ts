// The scaffolder behind `npm create @exowatt/omegastar-plugin`: copies ../template with names filled in.
// Placeholders: __OSP_ID__, __OSP_NAME__, __OSP_REMOTE__, __OSP_SLUG__, __OSP_PACKAGE__ (in paths and contents).
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface ScaffoldOptions {
  /** Plugin id (`exowatt.my-plugin`); default `exowatt.<dir name>`. */
  id?: string;
  /** Display name; default from the id. */
  name?: string;
  /** Config API slug the template's `apis/<slug>.json` declares; default the id's last segment. */
  api?: string;
  /** Replace these devDependencies (e.g. `{"@exowatt/omegastar-sdk": "file:../omega-star/client/packages/omegastar-sdk"}`). */
  links?: Record<string, string>;
  /** Write into a non-empty directory. */
  force?: boolean;
}

export interface Names {
  id: string;
  name: string;
  remote: string;
  slug: string;
  pkg: string;
}

const ID_RE = /^[a-z0-9]+(\.[a-z0-9][a-z0-9-]{0,40}){1,3}$/;
const SLUG_RE = /^[a-z][a-z0-9-]{1,40}$/;
const REMOTE_RE = /^[a-z_][a-z0-9_]{0,63}$/;
const RENAMES: Record<string, string> = { _npmrc: ".npmrc", _gitignore: ".gitignore" };
export const PACKAGES = ["@exowatt/omegastar-plugin", "@exowatt/omegastar-sdk", "@exowatt/omegastar-ui"] as const;
export const TEMPLATE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "template");

const kebab = (s: string): string => s.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
const title = (s: string): string => s.split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

function check(value: string, re: RegExp, what: string): string {
  if (!re.test(value)) throw new Error(`${what} "${value}" must match ${re.source}`);
  return value;
}

const baseOf = (dir: string): string => kebab(basename(resolve(dir))).slice(0, 41).replace(/-$/, "") || "plugin";
const defaultId = (base: string): string => `exowatt.${/^[a-z0-9]/.test(base) ? base : `p${base}`}`;
const defaultSlug = (last: string): string => (/^[a-z]/.test(last) ? last : `p-${last}`).slice(0, 41);
const remoteOf = (id: string): string => id.replace(/[.-]/g, "_").replace(/^(\d)/, "_$1");

/** The names a project gets from its directory and options, checked against Omegastar's rules. */
export function namesFor(dir: string, opts: ScaffoldOptions = {}): Names {
  const pkg = baseOf(dir);
  const id = check(opts.id ?? defaultId(pkg), ID_RE, "plugin id");
  const last = id.split(".").pop()!;
  const slug = check(opts.api ?? defaultSlug(last), SLUG_RE, "API slug");
  const remote = check(remoteOf(id), REMOTE_RE, "remote name");
  return { id, name: opts.name ?? title(last), remote, slug, pkg };
}

function fill(text: string, n: Names): string {
  const map: Record<string, string> = { __OSP_ID__: n.id, __OSP_NAME__: n.name, __OSP_REMOTE__: n.remote, __OSP_SLUG__: n.slug, __OSP_PACKAGE__: n.pkg };
  return text.replace(/__OSP_[A-Z]+__/g, (k) => map[k] ?? k);
}

function templateFiles(dir: string, rel = ""): string[] {
  return readdirSync(join(dir, rel)).sort().flatMap((f) => {
    const path = rel ? `${rel}/${f}` : f;
    return statSync(join(dir, path)).isDirectory() ? templateFiles(dir, path) : [path];
  });
}

function withLinks(pkgJson: string, links: Record<string, string>): string {
  const pkg = JSON.parse(pkgJson) as { devDependencies: Record<string, string> };
  for (const [name, spec] of Object.entries(links)) pkg.devDependencies[name] = spec;
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

function targetPath(path: string, n: Names): string {
  const parts = path.split("/");
  const last = parts.pop()!;
  return fill([...parts, RENAMES[last] ?? last].join("/"), n);
}

/** Writes the template into `dir` and returns the files it created (relative paths). */
export async function scaffold(dir: string, opts: ScaffoldOptions = {}): Promise<string[]> {
  const root = resolve(dir);
  if (existsSync(root) && readdirSync(root).length && !opts.force) throw new Error(`${root} is not empty (use --force to write into it)`);
  const n = namesFor(root, opts);
  const written: string[] = [];
  for (const path of templateFiles(TEMPLATE_DIR)) {
    const out = targetPath(path, n);
    let text = fill(readFileSync(join(TEMPLATE_DIR, path), "utf8"), n);
    if (out === "package.json" && opts.links) text = withLinks(text, opts.links);
    mkdirSync(dirname(join(root, out)), { recursive: true });
    writeFileSync(join(root, out), text);
    written.push(out);
  }
  return written;
}

/** `--link-packages <client/packages>`: point the three @exowatt devDependencies at a local checkout. */
export function localLinks(packagesDir: string): Record<string, string> {
  const abs = resolve(packagesDir);
  return Object.fromEntries(PACKAGES.map((p) => [p, `file:${join(abs, p.split("/")[1])}`]));
}

export const USAGE = `Usage: npm create @exowatt/omegastar-plugin@latest <dir> [--id exowatt.my-plugin] [--name "My plugin"]
       [--api my-plugin] [--link-packages <omega-star>/client/packages] [--force]`;

function parse(argv: readonly string[]): { dir?: string; opts: ScaffoldOptions } {
  const opts: ScaffoldOptions = {};
  const rest: string[] = [];
  const take: Record<string, (v: string) => void> = {
    "--id": (v) => (opts.id = v),
    "--name": (v) => (opts.name = v),
    "--api": (v) => (opts.api = v),
    "--link-packages": (v) => (opts.links = localLinks(v)),
  };
  for (let i = 0; i < argv.length; i++) {
    if (take[argv[i]]) take[argv[i]](argv[++i] ?? "");
    else if (argv[i] === "--force") opts.force = true;
    else rest.push(argv[i]);
  }
  return { dir: rest[0], opts };
}

/** The bin: scaffolds and prints the next steps. Returns the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  const { dir, opts } = parse(argv);
  if (!dir || dir.startsWith("-")) return console.log(USAGE), dir ? 2 : 0;
  try {
    const files = await scaffold(dir, opts);
    const n = namesFor(dir, opts);
    console.log(`Created ${n.name} (${n.id}) in ${resolve(dir)}: ${files.length} files.\n`);
    console.log(`Next:\n  cd ${dir}\n  npm install\n  npm run dev      # then Settings › Plugins › Developer › Load from URL\n\nRead AGENTS.md first.`);
    return 0;
  } catch (e) {
    console.error(`create-omegastar-plugin: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}
