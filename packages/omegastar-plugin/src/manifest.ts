// omegastar-plugin.json (schema `omegastar-plugin/1`, CONTRACT §5.1): types and the same checks Omegastar runs at
// ingest. Each problem names the JSON path it is about, like the server's `invalid_spec` hints.
import { isStrictVersion, isValidRange } from "./semver";
import { BASE_SPACE_IDS, MAX_SPACES, SPACE_COLORS, SPACE_ICONS, SPACE_ID_RE, type SpaceColor } from "./spaces";

export const MANIFEST_SCHEMA = "omegastar-plugin/1";
export const EXPOSE_KINDS = ["page", "section", "widget", "command"] as const;
export const FIELD_TYPES = ["string", "text", "integer", "number", "boolean", "date", "datetime", "enum", "ref", "person", "blob", "json", "array", "object"];

export const ID_RE = /^[a-z0-9]+(\.[a-z0-9][a-z0-9-]{0,40}){1,3}$/;
export const REMOTE_RE = /^[a-z_][a-z0-9_]{0,63}$/;
export const NODE_RE = /^[a-z0-9][a-z0-9._:/~-]{0,127}$/;
export const API_SLUG_RE = /^[a-z][a-z0-9-]{1,40}$/;
const EXPOSE_RE = /^\.\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

export type ExposeKind = (typeof EXPOSE_KINDS)[number];
type Place = { before?: string; after?: string; index?: number };
export interface PluginManifest {
  schema: typeof MANIFEST_SCHEMA;
  id: string;
  name: string;
  version: string;
  description?: string;
  icon?: string;
  host: { sdk: string; app?: string };
  remote: { name: string; entry: string };
  exposes: Record<string, { kind: ExposeKind }>;
  contributes?: {
    /** The plugin's own spaces (sidebar, switcher, `?space=` links), each landing on one of its pages. */
    spaces?: PluginSpace[];
    pages?: { id: string; title: string; icon?: string; component: string; sections?: unknown[] }[];
    /** `space`: a base space, or one of this plugin's `spaces`; absent = the global rows. */
    nav?: ({ space?: string; page: string; label: string; icon?: string } & Place)[];
    sections?: ({ page: string; parent: string; id: string; component: string; title?: string; when?: Record<string, unknown> } & Place)[];
    widgets?: { id: string; component: string; title?: string }[];
    commands?: { id: string; title: string; page: string; params?: Record<string, string> }[];
  };
  apis?: string[];
  settings?: Record<string, { type: string; [k: string]: unknown }>;
}

/** `contributes.spaces[]` (CONTRACT §2.5). */
export interface PluginSpace extends Place {
  /** `^[a-z][a-z0-9-]{0,31}$`, not a built-in space id; the first installed plugin claiming an id gets it. */
  id: string;
  /** 1-60 characters. */
  name: string;
  /** The narrow-sidebar word, 1-16 characters (default `name`). */
  short?: string;
  /** One line, 1-200 characters. */
  purpose: string;
  /** An icon the app draws (SPACE_ICONS). */
  icon: string;
  color: SpaceColor;
  /** A page id of this plugin: the space's landing and first nav entry. */
  home: string;
}

/** What validateManifest checks against; `icons` defaults to SPACE_ICONS (`validate --remote` passes the server's). */
export interface ManifestOptions {
  icons?: readonly string[];
}

export interface Problem {
  path: string;
  message: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;

class Checker {
  readonly errors: Problem[] = [];
  readonly warnings: Problem[] = [];
  err(path: string, message: string): void {
    this.errors.push({ path, message });
  }
  warn(path: string, message: string): void {
    this.warnings.push({ path, message });
  }
  str(o: Obj, key: string, path: string, re?: RegExp, optional = false): string | null {
    const v = o[key];
    if (v === undefined && optional) return null;
    if (!isStr(v)) return this.err(`${path}${key}`, "must be a non-empty string"), null;
    if (re && !re.test(v)) return this.err(`${path}${key}`, `must match ${re.source}`), null;
    return v;
  }
  list(o: Obj, key: string, path: string): unknown[] {
    const v = o[key];
    if (v === undefined) return [];
    if (!Array.isArray(v)) return this.err(`${path}${key}`, "must be an array"), [];
    return v;
  }
}

function checkHost(c: Checker, m: Obj): void {
  if (!isObj(m.host)) return c.err("host", 'must be an object like {"sdk":"^1.0.0","app":">=0.5.0"}');
  const sdk = c.str(m.host, "sdk", "host.");
  if (sdk && !isValidRange(sdk)) c.err("host.sdk", `${sdk} is not a semver range`);
  const app = c.str(m.host, "app", "host.", undefined, true);
  if (app && !isValidRange(app)) c.err("host.app", `${app} is not a semver range`);
}

function checkRemote(c: Checker, m: Obj): void {
  if (!isObj(m.remote)) return c.err("remote", 'must be an object like {"name":"acme_plugin","entry":"remoteEntry.js"}');
  c.str(m.remote, "name", "remote.", REMOTE_RE);
  const entry = c.str(m.remote, "entry", "remote.");
  if (entry && !/^[A-Za-z0-9._/-]{1,200}\.m?js$/.test(entry)) c.err("remote.entry", "must be a relative .js/.mjs path in the bundle");
}

function checkExposes(c: Checker, m: Obj): Map<string, string> {
  const kinds = new Map<string, string>();
  if (!isObj(m.exposes) || !Object.keys(m.exposes).length) return c.err("exposes", "must name at least one module"), kinds;
  for (const [key, v] of Object.entries(m.exposes)) {
    if (!EXPOSE_RE.test(key)) c.err(`exposes.${key}`, 'keys look like "./Page"');
    const kind = isObj(v) ? v.kind : undefined;
    if (!EXPOSE_KINDS.includes(kind as ExposeKind)) c.err(`exposes.${key}.kind`, `must be one of ${EXPOSE_KINDS.join(", ")}`);
    kinds.set(key, String(kind));
  }
  return kinds;
}

interface Ctx {
  c: Checker;
  kinds: Map<string, string>;
  pages: Set<string>;
  id: string;
  icons: readonly string[];
}

function component(x: Ctx, o: Obj, path: string, kind: ExposeKind): void {
  const ref = x.c.str(o, "component", path);
  if (!ref) return;
  if (!x.kinds.has(ref)) return x.c.err(`${path}component`, `${ref} is not in exposes`);
  if (x.kinds.get(ref) !== kind) x.c.warn(`${path}component`, `${ref} is exposed as ${x.kinds.get(ref)}, used as a ${kind}`);
}

function place(x: Ctx, o: Obj, path: string): void {
  const given = ["before", "after", "index"].filter((k) => o[k] !== undefined);
  if (given.length > 1) x.c.err(path.slice(0, -1), "use at most one of before, after, index");
  if (o.index !== undefined && !Number.isInteger(o.index)) x.c.err(`${path}index`, "must be an integer");
}

function uniqueIds(x: Ctx, items: unknown[], where: string): void {
  const seen = new Set<string>();
  items.forEach((it, i) => {
    const id = isObj(it) ? it.id : undefined;
    if (typeof id === "string" && seen.has(id)) x.c.err(`${where}[${i}].id`, `${id} is used twice`);
    if (typeof id === "string") seen.add(id);
  });
}

function eachObj(x: Ctx, items: unknown[], where: string, fn: (o: Obj, path: string) => void): void {
  items.forEach((it, i) => (isObj(it) ? fn(it, `${where}[${i}].`) : x.c.err(`${where}[${i}]`, "must be an object")));
  uniqueIds(x, items, where);
}

function checkPages(x: Ctx, items: unknown[]): void {
  eachObj(x, items, "contributes.pages", (o, p) => {
    const id = x.c.str(o, "id", p, NODE_RE);
    if (id && `plugin:${x.id}/${id}`.length > 128) x.c.err(`${p}id`, "plugin:<id>/<page> must be at most 128 characters");
    if (id) x.pages.add(id);
    x.c.str(o, "title", p);
    component(x, o, p, "page");
    if (o.sections !== undefined && !Array.isArray(o.sections)) x.c.err(`${p}sections`, "must be an array");
  });
}

function pageRef(x: Ctx, o: Obj, path: string): void {
  const page = x.c.str(o, "page", path);
  if (page && !x.pages.has(page)) x.c.err(`${path}page`, `${page} is not one of contributes.pages`);
}

function checkNav(x: Ctx, items: unknown[]): void {
  eachObj(x, items, "contributes.nav", (o, p) => {
    x.c.str(o, "space", p, undefined, true);
    pageRef(x, o, p);
    x.c.str(o, "label", p);
    place(x, o, p);
  });
}

function checkSections(x: Ctx, items: unknown[]): void {
  eachObj(x, items, "contributes.sections", (o, p) => {
    x.c.str(o, "page", p);
    x.c.str(o, "parent", p);
    x.c.str(o, "id", p, NODE_RE);
    component(x, o, p, "section");
    place(x, o, p);
    if (o.when !== undefined && !isObj(o.when)) x.c.err(`${p}when`, "must be an object");
  });
}

function checkWidgets(x: Ctx, items: unknown[]): void {
  eachObj(x, items, "contributes.widgets", (o, p) => {
    x.c.str(o, "id", p, NODE_RE);
    component(x, o, p, "widget");
  });
}

function checkCommands(x: Ctx, items: unknown[]): void {
  eachObj(x, items, "contributes.commands", (o, p) => {
    x.c.str(o, "id", p, NODE_RE);
    x.c.str(o, "title", p);
    pageRef(x, o, p);
    const params = o.params;
    if (params !== undefined && (!isObj(params) || Object.values(params).some((v) => typeof v !== "string"))) x.c.err(`${p}params`, "must be an object of strings");
  });
}

const sized = (v: unknown, max: number): boolean => typeof v === "string" && v.trim().length > 0 && [...v].length <= max;

function words(x: Ctx, o: Obj, p: string): void {
  if (!sized(o.name, 60)) x.c.err(`${p}name`, "must be 1-60 characters");
  if (o.short !== undefined && !sized(o.short, 16)) x.c.err(`${p}short`, "must be 1-16 characters");
  if (!sized(o.purpose, 200)) x.c.err(`${p}purpose`, "must be 1-200 characters");
}

function look(x: Ctx, o: Obj, p: string): void {
  if (!x.icons.includes(o.icon as string)) x.c.err(`${p}icon`, `${String(o.icon)} is not an icon the app draws (see SPACE_ICONS)`);
  if (!SPACE_COLORS.includes(o.color as SpaceColor)) x.c.err(`${p}color`, `must be one of ${SPACE_COLORS.join(", ")}`);
  if (!x.pages.has(o.home as string)) x.c.err(`${p}home`, "must be one of this plugin's pages");
}

/** After pages: a space lands on one. */
function checkSpaces(x: Ctx, items: unknown[]): void {
  if (items.length > MAX_SPACES) x.c.err("contributes.spaces", `at most ${MAX_SPACES} spaces per plugin`);
  eachObj(x, items, "contributes.spaces", (o, p) => {
    const id = x.c.str(o, "id", p, SPACE_ID_RE);
    if (id && BASE_SPACE_IDS.includes(id)) x.c.err(`${p}id`, `${id} is a built-in space; pick an id of your own`);
    words(x, o, p);
    look(x, o, p);
    place(x, o, p);
  });
}

function checkContributes(x: Ctx, m: Obj): void {
  if (m.contributes === undefined) return;
  if (!isObj(m.contributes)) return x.c.err("contributes", "must be an object");
  const k = m.contributes;
  checkPages(x, x.c.list(k, "pages", "contributes."));
  checkSpaces(x, x.c.list(k, "spaces", "contributes."));
  checkNav(x, x.c.list(k, "nav", "contributes."));
  checkSections(x, x.c.list(k, "sections", "contributes."));
  checkWidgets(x, x.c.list(k, "widgets", "contributes."));
  checkCommands(x, x.c.list(k, "commands", "contributes."));
}

function checkApisAndSettings(c: Checker, m: Obj): void {
  c.list(m, "apis", "").forEach((s, i) => {
    if (typeof s !== "string" || !API_SLUG_RE.test(s)) c.err(`apis[${i}]`, `must match ${API_SLUG_RE.source}`);
  });
  if (m.settings === undefined) return;
  if (!isObj(m.settings)) return c.err("settings", "must be an object of field schemas");
  for (const [k, f] of Object.entries(m.settings)) {
    if (!isObj(f) || !FIELD_TYPES.includes(f.type as string)) c.err(`settings.${k}.type`, `must be one of ${FIELD_TYPES.join(", ")}`);
  }
}

function checkTop(c: Checker, m: Obj): void {
  if (m.schema !== MANIFEST_SCHEMA) c.err("schema", `must be "${MANIFEST_SCHEMA}"`);
  c.str(m, "id", "", ID_RE);
  c.str(m, "name", "");
  const version = c.str(m, "version", "");
  if (version && !isStrictVersion(version)) c.err("version", `${version} is not a strict semver version (1.2.3)`);
  c.str(m, "description", "", undefined, true);
  c.str(m, "icon", "", undefined, true);
}

/** Non-integer numbers have no single canonical text across JS, Python and Rust, so the digest forbids them. */
function checkIntegers(c: Checker, v: unknown, path: string): void {
  if (typeof v === "number" && !Number.isInteger(v)) return c.err(path, "use an integer or a string");
  if (Array.isArray(v)) v.forEach((x, i) => checkIntegers(c, x, `${path}[${i}]`));
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) checkIntegers(c, x, path ? `${path}.${k}` : k);
}

/** Checks a parsed manifest. `errors` empty = Omegastar accepts it; `warnings` are advice. */
export function validateManifest(m: unknown, opts: ManifestOptions = {}): { errors: Problem[]; warnings: Problem[] } {
  const c = new Checker();
  if (!isObj(m)) return c.err("", "the manifest must be a JSON object"), c;
  checkTop(c, m);
  checkHost(c, m);
  checkRemote(c, m);
  const kinds = checkExposes(c, m);
  checkContributes({ c, kinds, pages: new Set(), id: String(m.id), icons: opts.icons ?? SPACE_ICONS }, m);
  checkApisAndSettings(c, m);
  checkIntegers(c, m, "");
  return c;
}

export const formatProblems = (ps: readonly Problem[]): string => ps.map((p) => `  ${p.path || "(root)"}: ${p.message}`).join("\n");
