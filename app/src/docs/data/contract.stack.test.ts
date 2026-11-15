// M3 contract run: one scenario through the typed client against the fake and the real server; diffs of status and
// shape go to DOCS_CONTRACT_OUT (markdown). Only with DOCS_STACK=1; keys come from the stack's key files.

import { readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { ConnectError } from "../../omega/connect";
import { docsApi, type DocsApi } from "./client";
import { FakeDocsServer } from "./fake";
import type { DocsTransport } from "./transport";
import type { Level } from "./types";
import { installViewRoutes } from "../pages/home/fakeViews";
import { installPageRoutes } from "../pages/page/rail/fakePage";
import { installShareRoutes } from "../shell/share/fakeShare";
import { installCommentRoutes } from "../pages/page/comments/fakeComments";
import { installSpacesRoutes } from "../shell/sidebar/fakeSpaces";

const STACK = process.env.DOCS_STACK_DIR ?? "/home/farce/exowatt/reports/2026-11-13-omegastar-docs/stack";
const BASE = process.env.DOCS_STACK_URL ?? "http://127.0.0.1:5360";
const OUT = process.env.DOCS_CONTRACT_OUT ?? "/tmp/os-docs-app-qa/m3-contract.md";
/** Which server build answered: the running binary's sha (stack/bin/omegastar-<sha>), its commit, and how far it is
 *  behind docs-server's branch (docs-routes found integration can lag it; a run says what it ran against). */
function serverBuild(): string {
  try {
    const pid = readFileSync(`${STACK}/server.pid`, "utf8").trim();
    const sha = /\/omegastar-([0-9a-f]{7,40})(?: \(deleted\))?$/.exec(readlinkSync(`/proc/${pid}/exe`))?.[1] ?? "unknown";
    const wt = process.env.DOCS_STACK_WT ?? "/home/farce/exowatt/wt/os-docs-int";
    const git = (...a: string[]) => execFileSync("git", ["-C", wt, ...a], { encoding: "utf8", timeout: 10_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).trim();
    const subject = git("log", "-1", "--format=%h %ci %s", sha);
    let lag = "";
    try {
      lag = `; docs/server ${git("rev-parse", "--short=10", "docs/server")}: ${git("rev-list", "--count", `${sha}..docs/server`)} commits not in it`;
    } catch {
      lag = "; docs/server branch not found here";
    }
    return `omegastar-${sha} (pid ${pid}): ${subject}${lag}`;
  } catch (e) {
    return `unknown (${e instanceof Error ? e.message : String(e)})`;
  }
}

const auth = (who = "dev") => readFileSync(who === "dev" ? `${STACK}/dev.hdr` : `${STACK}/keys/${who}.hdr`, "utf8").trim().replace(/^Authorization:\s*/i, "");
const ALICE = "app.alice.test@exowatt.com";
const BOB = "app.bob.test@exowatt.com";

/** docs-server's routes the real server doesn't serve yet ("no route"): S1 scope, this list must reach empty. */
const EXPECTED_MISSING = ["copy page", "trash list", "star page", "recent", "starred", "principals", "quick search", "resolve link"];

/** docs-routes' families, one probe each (an unknown page id: an entity 404 counts as served). Wave A first. */
const NOBODY = "0190a000-0000-7000-8000-0000000000ff";
const ROUTE_PROBES: [owner: string, name: string, method: string, path: string][] = [
  ["docs-routes A", "versions", "GET", `/pages/${NOBODY}/versions`],
  ["docs-routes A", "comments", "GET", `/pages/${NOBODY}/comments`],
  ["docs-routes A", "notifications", "GET", "/notifications"],
  ["docs-routes A", "access requests", "GET", "/access-requests?status=pending"],
  ["docs-routes A", "watch", "PUT", `/pages/${NOBODY}/watch`],
  ["docs-routes A", "labels", "GET", "/labels?q=a"],
  ["docs-routes A", "attachments", "GET", `/pages/${NOBODY}/attachments`],
  ["docs-routes A", "import map", "GET", "/import/map?source=confluence&source_id=1&kind=page"],
  ["docs-routes B/C", "templates", "GET", "/templates"],
  ["docs-routes B/C", "search", "GET", "/search?q=a"],
  ["docs-routes B/C", "backlinks", "GET", `/pages/${NOBODY}/backlinks`],
  ["docs-routes B/C", "unfurl", "GET", "/unfurl?url=https%3A%2F%2Fexample.com"],
  ["docs-routes B/C", "export", "GET", `/pages/${NOBODY}/export?format=markdown`],
];
/** Of ROUTE_PROBES, the ones the stack doesn't serve yet; exact, so each comes off as its sha lands. */
const PROBES_MISSING = ROUTE_PROBES.map(([, name]) => name);

/** `who` is a stack person's email, "dev", or { bearer } for a key minted during the run (kept in memory only). */
type Who = string | { bearer: string };
function stackTransport(who: Who = "dev"): DocsTransport {
  const header = typeof who === "string" ? auth(who) : `Bearer ${who.bearer}`;
  const request = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const url = path.startsWith("__root__") ? `${BASE}${path.slice(8)}` : `${BASE}/api/v1/docs${path}`;
    const res = await fetch(url, { method, headers: { Authorization: header, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
    const text = await res.text();
    let json: unknown = text;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* text */
    }
    if (!res.ok) {
      const e = (json as { error?: { code?: string; message?: string; hint?: string } })?.error ?? {};
      throw new ConnectError({ status: res.status, code: e.code ?? "http", message: e.message ?? text.slice(0, 120), hint: e.hint, body: json });
    }
    return json as T;
  };
  const never = () => {
    throw new Error("not in the contract run");
  };
  return { kind: "dev", request, upload: never, socket: never, stream: never } as unknown as DocsTransport;
}

function fakeWorld() {
  const s = new FakeDocsServer();
  installViewRoutes(s);
  installPageRoutes(s);
  const share = installShareRoutes(s);
  installCommentRoutes(s);
  installSpacesRoutes(s);
  return { s, share };
}
const fakeTransport = (): DocsTransport => fakeWorld().s;

// ---------- shapes ----------

type Shape = string | { [k: string]: Shape } | [Shape];
function shape(v: unknown, depth = 0): Shape {
  if (v === null) return "null";
  if (Array.isArray(v)) return v.length ? [shape(v[0], depth + 1)] : "[]";
  if (typeof v === "object" && depth < 6) return Object.fromEntries(Object.entries(v as object).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, shape(x, depth + 1)]));
  return typeof v;
}

/** Differences between the fake's and the real server's shapes, as lines ("+ real only", "- fake only", "~ type"). */
function diff(fake: Shape, real: Shape, at = "", out: string[] = []): string[] {
  if (typeof fake === "string" || typeof real === "string") {
    const loose = fake === "null" || real === "null" || fake === "[]" || real === "[]";
    if (JSON.stringify(fake) !== JSON.stringify(real) && !loose) out.push(`~ ${at || "."}: fake ${brief(fake)}, real ${brief(real)}`);
    return out;
  }
  if (Array.isArray(fake) || Array.isArray(real)) {
    if (Array.isArray(fake) && Array.isArray(real)) return diff(fake[0], real[0], `${at}[]`, out);
    out.push(`~ ${at || "."}: fake ${brief(fake)}, real ${brief(real)}`);
    return out;
  }
  for (const k of new Set([...Object.keys(fake), ...Object.keys(real)])) {
    if (!(k in fake)) out.push(`+ ${at}.${k} (real only: ${brief(real[k])})`);
    else if (!(k in real)) out.push(`- ${at}.${k} (fake only: ${brief(fake[k])})`);
    else diff(fake[k], real[k], `${at}.${k}`, out);
  }
  return out;
}
const brief = (s: Shape) => (typeof s === "string" ? s : Array.isArray(s) ? "array" : "object");

// ---------- the scenario ----------

interface Step {
  name: string;
  route: string;
  run(api: DocsApi, ctx: Ctx): Promise<unknown>;
}
interface Ctx {
  key: string;
  page: string;
  child: string;
  etag?: string;
  pageEtag?: string;
  rev?: number;
  /** The last page of a chain as deep as /me limits.max_depth allows. */
  deepest?: string;
}

/** A chain under `c.page` down to the limit /me names (never a number of our own); no limit known: the step says so. */
async function chainToLimit(a: DocsApi, c: Ctx): Promise<string> {
  if (c.deepest) return c.deepest;
  const max = (await a.me()).limits?.max_depth;
  if (!max) throw new Error("/me has no limits.max_depth");
  let parent = c.page;
  for (let d = 2; d <= max; d++) parent = (await a.createPage({ id: uuidv7(), space_key: c.key, parent_id: parent, title: `Level ${d}` })).id;
  return (c.deepest = parent);
}
const uuidv7 = () => {
  const t = Date.now().toString(16).padStart(12, "0");
  const r = crypto.getRandomValues(new Uint8Array(10));
  const h = [...r].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${t.slice(0, 8)}-${t.slice(8, 12)}-7${h.slice(0, 3)}-${((parseInt(h[3], 16) & 3) | 8).toString(16)}${h.slice(4, 7)}-${h.slice(7, 19)}`;
};

const STEPS: Step[] = [
  { name: "me", route: "GET /me", run: (a) => a.me() },
  { name: "list spaces", route: "GET /spaces", run: (a) => a.spaces() },
  { name: "create space", route: "POST /spaces", run: async (a, c) => a.createSpace({ key: c.key, name: "Contract run", description: "M3 contract run" }) },
  { name: "create space again (409)", route: "POST /spaces", run: (a, c) => a.createSpace({ key: c.key, name: "Contract run" }) },
  { name: "get space", route: "GET /spaces/{key}", run: (a, c) => a.space(c.key) },
  { name: "patch space", route: "PATCH /spaces/{key}", run: (a, c) => a.updateSpace(c.key, { description: "patched" }) },
  { name: "space access", route: "GET /spaces/{key}/access", run: async (a, c) => { const r = await a.spaceAccess(c.key); c.etag = r.etag; return r; } },
  { name: "set space access (if_match)", route: "PUT /spaces/{key}/access", run: async (a, c) => { const cur = await a.spaceAccess(c.key); return a.setSpaceAccess(c.key, [...cur.grants.map((g) => ({ principal: g.principal, level: g.level })), { principal: "person:app.bob.test@exowatt.com", level: "view" }], { if_match: c.etag }); } },
  { name: "set space access, stale etag (409)", route: "PUT /spaces/{key}/access", run: async (a, c) => { const cur = await a.spaceAccess(c.key); return a.setSpaceAccess(c.key, cur.grants.map((g) => ({ principal: g.principal, level: g.level })), { if_match: c.etag }); } },
  { name: "create page (client id)", route: "POST /pages", run: async (a, c) => { const r = await a.createPage({ id: c.page, space_key: c.key, title: "Contract page" }); return r; } },
  { name: "create child page", route: "POST /pages", run: (a, c) => a.createPage({ id: c.child, space_key: c.key, parent_id: c.page, title: "Child" }) },
  { name: "get page", route: "GET /pages/{id}", run: (a, c) => a.page(c.page, { visit: false }) },
  { name: "get page as markdown", route: "GET /pages/{id}?format=markdown", run: (a, c) => a.pageAs(c.page, "markdown") },
  { name: "get page as none", route: "GET /pages/{id}?format=none", run: (a, c) => a.pageAs(c.page, "none") },
  { name: "patch page", route: "PATCH /pages/{id}", run: (a, c) => a.updatePage(c.page, { title: "Contract page, renamed", icon: "🧪", width: "wide" }) },
  { name: "replace content (base_rev)", route: "PUT /pages/{id}/content", run: async (a, c) => { const p = await a.page(c.page, { visit: false }); const r = await a.replaceContent(c.page, { format: "markdown", content: "# Contract\n\nOne paragraph.\n", base_rev: (p as { content_rev?: number }).content_rev ?? 0 }); c.rev = r.content_rev ?? c.rev; return r; } },
  { name: "replace content, stale base_rev (409)", route: "PUT /pages/{id}/content", run: (a, c) => a.replaceContent(c.page, { format: "markdown", content: "stale", base_rev: Math.max(0, (c.rev ?? 1) - 1) }) },
  { name: "tree", route: "GET /spaces/{key}/tree", run: (a, c) => a.tree(c.key) },
  { name: "children", route: "GET /pages/{id}/children", run: (a, c) => a.children(c.page) },
  { name: "descendants", route: "GET /pages/{id}/descendants", run: (a, c) => a.descendants(c.page, 2) },
  { name: "ancestors", route: "GET /pages/{id}/ancestors", run: (a, c) => a.ancestors(c.child) },
  { name: "move page under its own child (409 cycle)", route: "POST /pages/{id}/move", run: (a, c) => a.movePage(c.page, { parent_id: c.child }) },
  { name: "move child to top", route: "POST /pages/{id}/move", run: (a, c) => a.movePage(c.child, { parent_id: null, after_id: c.page }) },
  { name: "create past max depth (422)", route: "POST /pages", run: async (a, c) => a.createPage({ id: uuidv7(), space_key: c.key, parent_id: await chainToLimit(a, c), title: "Too deep" }) },
  { name: "move under the deepest page (422)", route: "POST /pages/{id}/move", run: async (a, c) => a.movePage(c.child, { parent_id: await chainToLimit(a, c) }) },
  { name: "copy page", route: "POST /pages/{id}/copy", run: (a, c) => a.copyPage(c.page, { parent_id: null } as never) },
  { name: "page access", route: "GET /pages/{id}/access", run: async (a, c) => { const r = await a.pageAccess(c.page); c.pageEtag = r.etag; return r; } },
  { name: "restrict page (if_match)", route: "PUT /pages/{id}/access", run: async (a, c) => { const me = await a.me(); return a.setPageAccess(c.page, { restricted: true, grants: [{ principal: `person:${me.person?.email ?? ""}`, level: "admin" }], if_match: c.pageEtag }); } },
  { name: "trash child", route: "DELETE /pages/{id}", run: (a, c) => a.trashPage(c.child) },
  { name: "trash list", route: "GET /trash", run: (a, c) => a.trash(c.key) },
  { name: "restore child", route: "POST /pages/{id}/restore", run: (a, c) => a.restorePage(c.child) },
  { name: "star page", route: "PUT /pages/{id}/star", run: (a, c) => a.star(c.page, true) },
  { name: "recent", route: "GET /recent", run: (a) => a.recent() },
  { name: "starred", route: "GET /starred", run: (a) => a.starred() },
  { name: "unknown page (404)", route: "GET /pages/{id}", run: (a) => a.page(uuidv7(), { visit: false }) },
  { name: "principals", route: "GET /principals", run: (a) => a.principals("app") },
  { name: "quick search", route: "GET /search/quick", run: (a) => a.quick("Contract") },
  { name: "resolve link", route: "GET /resolve", run: (a, c) => a.resolve(`https://omegastar.exowatt.com/d/${c.page}`) },
];

interface Result {
  status: number;
  code?: string;
  shape?: Shape;
  noRoute?: boolean;
}
async function play(api: DocsApi, ctx: Ctx, step: Step): Promise<Result> {
  try {
    return { status: 200, shape: shape(await step.run(api, ctx)) };
  } catch (e) {
    if (e instanceof ConnectError) return { status: e.status, code: e.code, noRoute: e.status === 404 && /^no route/.test(e.message) };
    return { status: -1, code: String((e as Error).message).slice(0, 80) };
  }
}

// ---------- non-admin cases ----------

interface AclCase {
  label: string;
  caller: DocsApi;
  level: Level | "none";
  grant: { principal: string; level: Level } | null;
}

const ACL_STEPS: [string, (a: DocsApi, id: string) => Promise<unknown>][] = [
  ["GET page", (a, id) => a.page(id, { visit: false })],
  ["PATCH title", (a, id) => a.updatePage(id, { title: "renamed by a non-admin" })],
  ["PUT content", async (a, id) => a.replaceContent(id, { format: "markdown", content: "a non-admin was here", base_rev: ((await a.page(id, { visit: false }).catch(() => ({}))) as { content_rev?: number }).content_rev ?? 0 })],
  ["GET access", (a, id) => a.pageAccess(id)],
  ["PUT access", (a, id) => a.setPageAccess(id, { restricted: true, grants: [{ principal: "everyone", level: "view" }] })],
  ["move to top", (a, id) => a.movePage(id, { parent_id: null })],
  ["trash", (a, id) => a.trashPage(id)],
];
const st = (x: Result) => (x.status === 200 ? "200" : `${x.status} ${x.code ?? ""}`.trim());

/** One fresh space granted as the case says, one page; each step as the caller on the real server and on a fake
 *  whose person holds the same level. Returns how many steps differ (rows go to `rows`). */
async function aclCase(real: DocsApi, c: AclCase, rows: string[]): Promise<number> {
  const key = `CA${Date.now().toString(36).toUpperCase().slice(-6)}`;
  await real.createSpace({ key, name: `ACL ${c.label}` });
  const cur = await real.spaceAccess(key);
  const mine = cur.grants.filter((g) => g.principal.startsWith("person:")).map((g) => ({ principal: g.principal, level: g.level }));
  await real.setSpaceAccess(key, [...mine, ...(c.grant ? [c.grant] : [])], { if_match: cur.etag });
  const rp = await real.createPage({ space_key: key, title: "ACL page" });
  const w = fakeWorld();
  w.s.addSpace(key, `ACL ${c.label}`, c.level === "none" ? null : c.level);
  const fp = w.s.addPage(key, "ACL page", null, { my_level: c.level === "none" ? "view" : c.level, hidden: c.level === "none" });
  const fake = docsApi(w.s);
  const tree = await c.caller.tree(key).then((t) => `200, page ${t.nodes.some((n) => n.id === rp.id) ? "listed" : "not listed"}`, (e: ConnectError) => `${e.status} ${e.code}`);
  rows.push(`| ${c.label} | GET tree (real only) | – | ${tree} | |`);
  let differ = 0;
  for (const [name, run] of ACL_STEPS) {
    const f = await play(fake, { key, page: fp.id, child: "" }, { name, route: "", run: (a) => run(a, fp.id) });
    const r = await play(c.caller, { key, page: rp.id, child: "" }, { name, route: "", run: (a) => run(a, rp.id) });
    const same = f.status === r.status && (f.status === 200 || f.code === r.code);
    if (!same) differ++;
    rows.push(`| ${c.label} | ${name} | ${st(f)} | ${st(r)} | ${same ? "" : "differs"} |`);
  }
  return differ;
}

/** An agent-bound key of `email` (POST /api/v1/api-keys with their session cookie); the secret stays in memory. */
async function mintAgentKey(email: string): Promise<{ id: string; secret: string }> {
  const session = readFileSync(`${STACK}/keys/${email}.session`, "utf8").trim();
  const res = await fetch(`${BASE}/api/v1/api-keys`, {
    method: "POST",
    headers: { Cookie: `os_session=${session}`, Origin: BASE, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "m3-contract-agent", purpose: "M3 contract run: a viewer's agent", agent: "m3-contract-agent" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`minting the agent key: ${res.status} ${(await res.text()).slice(0, 160)}`);
  const j = (await res.json()) as { id: string; secret: string };
  return { id: j.id, secret: j.secret };
}

async function revokeKey(email: string, id: string) {
  const session = readFileSync(`${STACK}/keys/${email}.session`, "utf8").trim();
  const res = await fetch(`${BASE}/api/v1/api-keys/${id}/revoke`, { method: "POST", headers: { Cookie: `os_session=${session}`, Origin: BASE }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`revoking the agent key: ${res.status}`);
}

describe.skipIf(!process.env.DOCS_STACK)("M3 contract run: the typed client on the fake and on the real server", () => {
  it("runs the scenario and writes the diff", async () => {
    const key = `CT${Date.now().toString(36).toUpperCase().slice(-6)}`;
    const ids = { page: uuidv7(), child: uuidv7() };
    const fake = docsApi(fakeTransport());
    const real = docsApi(stackTransport());
    const fctx: Ctx = { key, ...ids };
    const rctx: Ctx = { key, page: uuidv7(), child: uuidv7() };
    const rows: string[] = [];
    const details: string[] = [];
    const missing: string[] = [];
    let mismatches = 0;
    for (const step of STEPS) {
      const f = await play(fake, fctx, step);
      const r = await play(real, rctx, step);
      if (r.noRoute) missing.push(step.name);
      const lines = f.shape && r.shape ? diff(f.shape, r.shape) : [];
      const sameStatus = f.status === r.status && (f.status === 200 || f.code === r.code);
      if (!sameStatus || lines.length) mismatches++;
      const st = (x: Result) => (x.status === 200 ? "200" : `${x.status} ${x.code ?? ""}`.trim());
      rows.push(`| ${step.name} | \`${step.route}\` | ${st(f)} | ${st(r)} | ${sameStatus ? "" : "status"}${lines.length ? `${sameStatus ? "" : ", "}${lines.length} shape` : ""} |`);
      if (lines.length) details.push(`### ${step.name} (\`${step.route}\`)\n\n${lines.map((l) => `- \`${l}\``).join("\n")}\n`);
    }
    const md = [
      `# M3 contract run (${new Date().toISOString()})`,
      ``,
      `Real: ${BASE} as dev@exowatt.com. Fake: FakeDocsServer with the area routes the QA server installs. Same scenario, same order.`,
      ``,
      `Server build: ${serverBuild()}`,
      ``,
      `| step | route | fake | real | differs |`,
      `|---|---|---|---|---|`,
      ...rows,
      ``,
      `## Routes the real server doesn't serve yet: ${missing.length} of ${EXPECTED_MISSING.length} expected (S1 needs 0)`,
      ``,
      missing.length ? missing.map((m) => `- ${m}`).join("\n") : "None.",
      ``,
      `## Known differences`,
      ``,
      `- \`grants[].member_count\` / \`space_admins[].member_count\` (fake only): API.md has it for group grants; the real server omits it. docs-server, S1 scope.`,
      `- \`attrs.indent\`, \`attrs.textAlign\` on paragraphs (real only): the server writes schema defaults; the fake's fixture content is shorter. Harmless.`,
      `- The two depth steps need /me \`limits.max_depth\` (overseer: the client never hard-codes the number); until the real /me names it they report "no limits" there. docs-server, S1 scope.`,
      `- \`descendants items[].children\` (fake only, empty) and \`children items[].excerpt\` (real only): fields the client doesn't read there. Harmless.`,
      ``,
      `## Shape differences (fake vs real; null/empty-array differences ignored)`,
      ``,
      ...details,
    ].join("\n");
    writeFileSync(OUT, md);
    console.log(`contract: ${STEPS.length} steps, ${mismatches} differ, ${missing.length} routes missing; ${OUT}`);
    expect(rows).toHaveLength(STEPS.length);
    // Exact: a route that lands is taken off EXPECTED_MISSING (the count goes down), one that disappears fails.
    expect([...missing].sort()).toEqual([...EXPECTED_MISSING].sort());
  }, 300_000);

  it("docs-routes' families: which still answer \"no route\" (exact list, reaches empty as the waves land)", async () => {
    const t = stackTransport();
    const missing: string[] = [];
    const rows: string[] = [];
    for (const [owner, name, method, path] of ROUTE_PROBES) {
      const r = await t.request(method as never, path, method === "PUT" ? { on: true } : undefined).then(
        () => "served",
        (e: ConnectError) => (e.status === 404 && /^no route/.test(e.message) ? "no route" : `served (${e.status} ${e.code})`),
      );
      if (r === "no route") missing.push(name);
      rows.push(`| ${owner} | ${name} | \`${method} ${path.split("?")[0]}\` | ${r} |`);
    }
    const md = [``, `## docs-routes' families: ${missing.length} of ${ROUTE_PROBES.length} still "no route"`, ``, `| owner | family | probe | stack |`, `|---|---|---|---|`, ...rows, ``].join("\n");
    writeFileSync(OUT, md, { flag: "a" });
    expect([...missing].sort()).toEqual([...PROBES_MISSING].sort());
  }, 60_000);

  it("as a non-admin at each level, by department, and as a viewer's agent: what the real server answers vs the fake", async () => {
    const real = docsApi(stackTransport());
    const alice = docsApi(stackTransport(ALICE));
    const bob = docsApi(stackTransport(BOB));
    const aliceEmail = (await alice.me()).person!.email;
    const dept = (await bob.me()).person?.department;
    const agentKey = await mintAgentKey(ALICE);
    const agent = docsApi(stackTransport({ bearer: agentKey.secret }));
    const cases: AclCase[] = [
      ...(["none", "view", "comment", "edit"] as const).map((level) => ({ label: level, caller: alice, level, grant: level === "none" ? null : { principal: `person:${aliceEmail}`, level } })),
      { label: `view via department:${dept}`, caller: bob, level: "view", grant: { principal: `department:${dept}`, level: "view" } },
      { label: "view, as Alice's agent", caller: agent, level: "view", grant: { principal: `person:${aliceEmail}`, level: "view" } },
    ];
    const rows: string[] = [];
    let differ = 0;
    try {
      for (const c of cases) differ += await aclCase(real, c, rows);
    } finally {
      await revokeKey(ALICE, agentKey.id);
    }
    const md = [``, `## As a non-admin, page not restricted: App Alice at each space level, App Bob by department, and Alice's agent key`, ``, `| case | step | fake | real | |`, `|---|---|---|---|---|`, ...rows, ``].join("\n");
    writeFileSync(OUT, md, { flag: "a" });
    console.log(`contract acl: ${rows.length} rows, ${differ} differ`);
    expect(differ).toBe(0);
  }, 240_000);
});
