// M3 contract run: one scenario through the typed client against the fake and the real server; diffs of status and
// shape go to DOCS_CONTRACT_OUT (markdown). Only with DOCS_STACK=1; keys come from the stack's key files.

import { readFileSync, writeFileSync } from "node:fs";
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
const auth = (who = "dev") => readFileSync(who === "dev" ? `${STACK}/dev.hdr` : `${STACK}/keys/${who}.hdr`, "utf8").trim().replace(/^Authorization:\s*/i, "");
const ALICE = "app.alice.test@exowatt.com";

function stackTransport(who = "dev"): DocsTransport {
  const request = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const url = path.startsWith("__root__") ? `${BASE}${path.slice(8)}` : `${BASE}/api/v1/docs${path}`;
    const res = await fetch(url, { method, headers: { Authorization: auth(who), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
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
  { name: "replace content (base_rev)", route: "PUT /pages/{id}/content", run: async (a, c) => { const p = await a.page(c.page, { visit: false }); const r = await a.replaceContent(c.page, { format: "markdown", content: "# Contract\n\nOne paragraph.\n", base_rev: (p as { content_rev?: number }).content_rev ?? 0 }); c.rev = r.content_rev; return r; } },
  { name: "replace content, stale base_rev (409)", route: "PUT /pages/{id}/content", run: (a, c) => a.replaceContent(c.page, { format: "markdown", content: "stale", base_rev: Math.max(0, (c.rev ?? 1) - 1) }) },
  { name: "tree", route: "GET /spaces/{key}/tree", run: (a, c) => a.tree(c.key) },
  { name: "children", route: "GET /pages/{id}/children", run: (a, c) => a.children(c.page) },
  { name: "descendants", route: "GET /pages/{id}/descendants", run: (a, c) => a.descendants(c.page, 2) },
  { name: "ancestors", route: "GET /pages/{id}/ancestors", run: (a, c) => a.ancestors(c.child) },
  { name: "move child to top", route: "POST /pages/{id}/move", run: (a, c) => a.movePage(c.child, { parent_id: null, after_id: c.page }) },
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
}
async function play(api: DocsApi, ctx: Ctx, step: Step): Promise<Result> {
  try {
    return { status: 200, shape: shape(await step.run(api, ctx)) };
  } catch (e) {
    if (e instanceof ConnectError) return { status: e.status, code: e.code };
    return { status: -1, code: String((e as Error).message).slice(0, 80) };
  }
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
    let mismatches = 0;
    for (const step of STEPS) {
      const f = await play(fake, fctx, step);
      const r = await play(real, rctx, step);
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
      `| step | route | fake | real | differs |`,
      `|---|---|---|---|---|`,
      ...rows,
      ``,
      `## Shape differences (fake vs real; null/empty-array differences ignored)`,
      ``,
      ...details,
    ].join("\n");
    writeFileSync(OUT, md);
    console.log(`contract: ${STEPS.length} steps, ${mismatches} differ; ${OUT}`);
    expect(rows).toHaveLength(STEPS.length);
  }, 120_000);

  it("as a non-admin at each level: what the real server answers vs the fake", async () => {
    const cases: (Level | "none")[] = ["none", "view", "comment", "edit"];
    const real = docsApi(stackTransport());
    const alice = docsApi(stackTransport(ALICE));
    const aliceEmail = (await alice.me()).person!.email;
    const rows: string[] = [];
    let differ = 0;
    for (const level of cases) {
      const key = `CA${Date.now().toString(36).toUpperCase().slice(-6)}`;
      await real.createSpace({ key, name: `ACL ${level}` });
      const cur = await real.spaceAccess(key);
      const mine = cur.grants.filter((g) => g.principal.startsWith("person:")).map((g) => ({ principal: g.principal, level: g.level }));
      await real.setSpaceAccess(key, [...mine, ...(level === "none" ? [] : [{ principal: `person:${aliceEmail}`, level }])], { if_match: cur.etag });
      const rp = await real.createPage({ space_key: key, title: "ACL page" });
      const w = fakeWorld();
      const sp = w.s.addSpace(key, `ACL ${level}`, level === "none" ? null : level);
      const fp = w.s.addPage(key, "ACL page", null, { my_level: level === "none" ? "view" : level, hidden: level === "none" });
      w.share.spaceAcl.set(key, [{ principal: "person:dev@exowatt.com", level: "admin" }, ...(level === "none" ? [] : [{ principal: `person:${w.s.me.email}`, level }])]);
      void sp;
      const fake = docsApi(w.s);
      const steps: [string, (a: DocsApi, id: string) => Promise<unknown>][] = [
        ["GET page", (a, id) => a.page(id, { visit: false })],
        ["GET tree", () => (level === "none" ? Promise.resolve(null) : alice.tree(key)).then(() => null)],
        ["PATCH title", (a, id) => a.updatePage(id, { title: "renamed by alice" })],
        ["PUT content", async (a, id) => a.replaceContent(id, { format: "markdown", content: "alice was here", base_rev: ((await a.page(id, { visit: false }).catch(() => ({}))) as { content_rev?: number }).content_rev ?? 0 })],
        ["GET access", (a, id) => a.pageAccess(id)],
        ["PUT access", (a, id) => a.setPageAccess(id, { restricted: true, grants: [{ principal: "everyone", level: "view" }] })],
        ["move to top", (a, id) => a.movePage(id, { parent_id: null })],
        ["trash", (a, id) => a.trashPage(id)],
      ];
      const tree = await alice.tree(key).then((t) => `200, page ${t.nodes.some((n) => n.id === rp.id) ? "listed" : "not listed"}`, (e: ConnectError) => `${e.status} ${e.code}`);
      rows.push(`| ${level} | GET tree (real only) | – | ${tree} | |`);
      for (const [name, run] of steps) {
        if (name === "GET tree") continue;
        const f = await play(fake, { key, page: fp.id, child: "" }, { name, route: "", run: (a) => run(a, fp.id) });
        const r = await play(alice, { key, page: rp.id, child: "" }, { name, route: "", run: (a) => run(a, rp.id) });
        const same = f.status === r.status && (f.status === 200 || f.code === r.code);
        if (!same) differ++;
        const st = (x: Result) => (x.status === 200 ? "200" : `${x.status} ${x.code ?? ""}`.trim());
        rows.push(`| ${level} | ${name} | ${st(f)} | ${st(r)} | ${same ? "" : "differs"} |`);
      }
    }
    const md = [``, `## As a non-admin (App Alice) at each space level, page not restricted`, ``, `| level | step | fake | real | |`, `|---|---|---|---|---|`, ...rows, ``].join("\n");
    writeFileSync(OUT, md, { flag: "a" });
    console.log(`contract acl: ${rows.length} rows, ${differ} differ`);
    expect(rows.length).toBeGreaterThan(0);
  }, 180_000);
});
