#!/usr/bin/env node
// Dev-only QA server for the Docs web build (never shipped; nothing imports it): serves <dist> at /app/, answers
// /api/v1/docs/** (REST, SSE, page rooms, uploads) from the in-memory FakeDocsServer, proxies the rest upstream.

import http from "node:http";
import zlib from "node:zlib";
import https from "node:https";
import { createReadStream, existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { createServer as createVite } from "vite";
import * as Y from "yjs";
import * as yt from "@tiptap/y-tiptap";
import * as encoding from "lib0/encoding";
import * as ysync from "y-protocols/sync";
import { seed } from "./seed.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../..");
const DOCS = "/api/v1/docs";
const KEEPALIVE_MS = 15_000;
const UPLOAD_LIMIT = 64 * 1024 * 1024;
const FALLBACK_ME = { id: "01a1d6c4-978b-70ef-b94b-b4c6c7bc7cd0", email: "dev@exowatt.com", name: "Dev User", avatar_url: null };

// ---------- options ----------

function parseArgs(argv) {
  const o = { port: "5373", dist: "dist-web", upstream: "http://localhost:5360", seed: "demo", delay: "", fail: "", hook: "" };
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i].replace(/^--/, "");
    if (!(k in o) || argv[i + 1] === undefined) throw new Error(`usage: node server.mjs --port 5373 --dist dist-web --upstream http://localhost:5360 [--seed demo|big|real] [--delay re=ms] [--fail re] [--hook on] (bad: ${argv[i]})`);
    o[k] = argv[i + 1];
  }
  if (!["demo", "big", "real"].includes(o.seed)) throw new Error("--seed is demo, big or real");
  const dist = [path.resolve(process.cwd(), o.dist), path.resolve(ROOT, o.dist)].find((d) => existsSync(path.join(d, "index.html")));
  if (!dist) throw new Error(`no ${o.dist}/index.html: run npm run build:web first`);
  const [delayRe, delayMs] = o.delay ? o.delay.split("=") : ["", "0"];
  const qa = { delay: delayRe ? new RegExp(delayRe) : null, delayMs: Number(delayMs) || 0, fail: o.fail ? new RegExp(o.fail) : null, hook: o.hook === "on" };
  return { port: Number(o.port), dist, upstream: new URL(o.upstream), seed: o.seed, qa };
}

// ---------- loading the TS fakes through Vite ----------

const AREA_FAKES = {
  views: "src/docs/pages/home/fakeViews.ts",
  page: "src/docs/pages/page/rail/fakePage.ts",
  share: "src/docs/shell/share/fakeShare.ts",
  comments: "src/docs/pages/page/comments/fakeComments.ts",
  notifications: "src/docs/shell/notifications/fakeNotifications.ts",
  spaces: "src/docs/shell/sidebar/fakeSpaces.ts",
};

/** omega/index.ts touches localStorage and window at import; connect.ts only needs isDesktop from it. */
const omegaShim = {
  name: "qa-omega-shim",
  enforce: "pre",
  resolveId: (src, importer) => (src === "." && importer?.replace(/\\/g, "/").endsWith("/src/omega/connect.ts") ? "\0qa-omega" : null),
  load: (id) => (id === "\0qa-omega" ? "export const isDesktop = false;\n" : null),
};

async function loadModules() {
  const vite = await createVite({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: "custom", configFile: false, root: ROOT,
    logLevel: "warn", clearScreen: false, plugins: [omegaShim], optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const load = (rel) => vite.ssrLoadModule(`/${rel}`);
    // yjs and y-tiptap come in natively, the same instances Vite's externals resolve to (one Yjs, or anchors break).
    const mods = { fake: await load("src/docs/data/fake.ts"), pm: await load("src/docs/schema/pm.ts"), Y, yt };
    for (const [name, rel] of Object.entries(AREA_FAKES)) {
      if (existsSync(path.join(ROOT, rel))) mods[name] = await load(rel);
      else console.log(`qa: ${rel} not found, skipping its routes`);
    }
    return mods;
  } finally {
    await vite.close();
  }
}

// ---------- the dev person ----------

async function devPerson(up) {
  const signal = () => AbortSignal.timeout(5000);
  try {
    const login = await fetch(new URL("/auth/login?next=/app/", up), { redirect: "manual", signal: signal() });
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const who = await (await fetch(new URL("/auth/me", up), { headers: { cookie }, signal: signal() })).json();
    if (!who.person_id) return FALLBACK_ME;
    const p = await fetch(new URL(`/api/v1/people/${who.person_id}`, up), { headers: { cookie }, signal: signal() }).then((r) => (r.ok ? r.json() : {}));
    return { id: who.person_id, email: who.person_email, name: p.name || FALLBACK_ME.name, avatar_url: null };
  } catch (e) {
    console.log(`qa: upstream identity unavailable (${e.message}); using ${FALLBACK_ME.email}`);
    return FALLBACK_ME;
  }
}

// ---------- the fake ----------

/** A stable Yjs client id per page, so a browser's IndexedDB copy merges cleanly after a restart. */
const clientIdOf = (id) => [...id].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7) || 1;

function installAreas(s, mods) {
  const out = {};
  out.viewState = mods.views?.installViewRoutes(s);
  mods.page?.installPageRoutes(s);
  out.share = mods.share?.installShareRoutes(s);
  mods.comments?.installCommentRoutes(s);
  mods.notifications?.installNotificationsRoutes(s);
  mods.spaces?.installSpacesRoutes(s);
  return out;
}

const treeNode = (m, kids) => ({
  id: m.id, parent_id: m.parent_id, position: m.position, title: m.title, icon: m.icon, child_count: kids.get(m.id) ?? 0, restricted: m.restricted, detached: !!m.detached, status: "current",
});

/** The fake's tree has no detached flag and counts children per node (slow at 10k); this one does both in one pass. */
function installDetachedTree(s) {
  s.on("GET", /^\/spaces\/([A-Z][A-Z0-9]{1,15}|~[a-z0-9._-]+)\/tree$/, (m) => {
    const key = decodeURIComponent(m[1]);
    const sp = s.space(key);
    const live = [...s.pages.values()].map((p) => p.meta).filter((x) => x.space_key === key && !x.deleted_at);
    const kids = new Map();
    for (const x of live) if (x.parent_id) kids.set(x.parent_id, (kids.get(x.parent_id) ?? 0) + 1);
    return { space: { ...s.spaceRef(key), home_page_id: sp.home_page_id, my_level: sp.my_level }, tree_rev: 1, nodes: live.map((x) => treeNode(x, kids)) };
  });
}

function liveDocs(s, mods) {
  const schema = mods.pm.pmSchema();
  const ensureDoc = (id) => {
    const p = s.pages.get(id);
    const frag = p?.doc.getXmlFragment("default");
    if (!frag || frag.length || !p.content) return;
    try {
      p.doc.clientID = clientIdOf(id);
      p.doc.transact(() => mods.yt.prosemirrorJSONToYXmlFragment(schema, p.content, frag));
    } catch (e) {
      console.log(`qa: page ${id} content didn't convert to Yjs: ${e.message}`);
    }
  };
  const socket = s.socket;
  s.socket = (id, h) => (ensureDoc(id), socket(id, h));
  return ensureDoc;
}

function keepBlobs(s) {
  const blobs = new Map();
  const upload = s.upload.bind(s);
  s.upload = async (page, bytes, meta) => {
    const a = await upload(page, bytes, meta);
    const blob = { bytes: Buffer.from(bytes), type: a.mime || "application/octet-stream", name: a.filename };
    blobs.set(a.id, blob).set(a.blob_id, blob);
    return a;
  };
  return blobs;
}

async function makeFake(opts) {
  const [mods, me] = await Promise.all([loadModules(), devPerson(opts.upstream)]);
  const s = new mods.fake.FakeDocsServer();
  s.me = me;
  const areas = installAreas(s, mods);
  installDetachedTree(s);
  const ensureDoc = liveDocs(s, mods);
  const blobs = keepBlobs(s);
  const links = await seed({ s, mods, Y: mods.Y, ensureDoc, ...areas }, opts.seed);
  return { s, blobs, links };
}

// ---------- small HTTP helpers ----------

function json(res, status, body) {
  const text = JSON.stringify(body ?? {});
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(text) });
  res.end(text);
}

function sendError(res, e) {
  const status = typeof e?.status === "number" && e.status >= 400 ? e.status : 500;
  if (status === 500) console.log(`qa: ${e?.stack ?? e}`);
  json(res, status, { error: { code: e?.code ?? "internal", message: e?.message ?? String(e), hint: e?.hint ?? "" } });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) reject(Object.assign(new Error("The body is too large"), { status: 413, code: "payload_too_large" }));
      else parts.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });
}

function parseJson(buf) {
  if (!buf.length) return undefined;
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch {
    throw Object.assign(new Error("The body isn't valid JSON"), { status: 400, code: "bad_request", hint: "Send application/json." });
  }
}

/** Strings are exports (markdown/html); everything else is JSON. */
function sendResult(res, out) {
  if (typeof out !== "string") return json(res, 200, out);
  const type = /^\s*<!doctype html/i.test(out) ? "text/html" : "text/markdown";
  res.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "Content-Length": Buffer.byteLength(out) });
  res.end(out);
}

// ---------- /api/v1/docs ----------

const UPLOAD_RE = /^\/api\/v1\/docs\/pages\/([^/?]+)\/attachments(?:\?|$)/;
const BLOB_RE = /^\/api\/v1\/docs\/(?:attachments\/([^/?]+)\/content|pages\/[^/?]+\/files\/([^/?]+))(?:\?|$)/;
const LIVE_RE = /^\/api\/v1\/docs\/pages\/([^/?]+)\/live(?:\?|$)/;

async function rest(ctx, req, res, path) {
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : parseJson(await readBody(req, UPLOAD_LIMIT));
  sendResult(res, await ctx.s.request(req.method, path, body));
}

async function upload(ctx, req, res, pageId) {
  const bytes = await readBody(req, UPLOAD_LIMIT);
  const name = decodeURIComponent(String(req.headers["x-filename"] ?? "file"));
  const type = String(req.headers["content-type"] ?? "application/octet-stream");
  json(res, 201, await ctx.s.upload(decodeURIComponent(pageId), new Uint8Array(bytes), { name, type }));
}

function blob(ctx, req, res, id) {
  const b = ctx.blobs.get(decodeURIComponent(id));
  if (!b) return json(res, 404, { error: { code: "not_found", message: "Not found", hint: "Uploads live only as long as the QA server runs." } });
  const disposition = req.url.includes("download=true") ? "attachment" : "inline";
  res.writeHead(200, { "Content-Type": b.type, "Content-Length": b.bytes.length, "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(b.name)}` });
  res.end(b.bytes);
}

const sseFrame = (type, data, id) => `${id ? `id: ${id}\n` : ""}event: ${type}\n${String(data).split("\n").map((l) => `data: ${l}`).join("\n")}\n\n`;

function events(ctx, req, res, log) {
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.write(": qa event stream\n\n");
  log(200);
  const keepalive = setInterval(() => res.write(": keepalive\n\n"), KEEPALIVE_MS);
  let close = null;
  const end = () => (clearInterval(keepalive), close?.(), (close = null));
  close = ctx.s.stream({ open() {}, event: (t, d, id) => res.write(sseFrame(t, d, id)), closed: () => (end(), res.end()) }, req.headers["last-event-id"] ?? null);
  req.on("close", end);
}

const IMAGE_RE = /^\/api\/v1\/docs\/unfurl\/image\?/;

/** A still placeholder PNG (neutral grey), built once: stands in for the proxied external image. */
const PLACEHOLDER = (() => {
  const w = 240, h = 126;
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.fill(y < h / 2 ? 0xc8 : 0xb4, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
})();

/** GET /unfurl/image?u=&sig=: a valid fake signature gets the placeholder, anything else 404 (API.md). */
function proxiedImage(ctx, req, res) {
  const q = new URL(req.url, "http://qa").searchParams;
  const u = q.get("u") ?? "";
  if (!u || ctx.s.sign(u) !== `${DOCS}/unfurl/image?u=${encodeURIComponent(u)}&sig=${q.get("sig")}`) return json(res, 404, { error: { code: "not_found", message: "Not found", hint: "" } });
  res.writeHead(200, { "Content-Type": "image/png", "Content-Length": PLACEHOLDER.length, "Cache-Control": "public, max-age=86400, immutable", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin", "Referrer-Policy": "no-referrer" });
  res.end(PLACEHOLDER);
}

async function docs(ctx, req, res, log) {
  const url = req.url;
  if (req.method === "GET" && IMAGE_RE.test(url)) return proxiedImage(ctx, req, res);
  if (req.method === "GET" && /^\/api\/v1\/docs\/events(?:\?|$)/.test(url)) return events(ctx, req, res, log);
  const up = req.method === "POST" && UPLOAD_RE.exec(url);
  if (up) return upload(ctx, req, res, up[1]);
  const b = req.method === "GET" && BLOB_RE.exec(url);
  if (b && ctx.blobs.has(decodeURIComponent(b[1] ?? b[2]))) return blob(ctx, req, res, b[1] ?? b[2]);
  return rest(ctx, req, res, url.slice(DOCS.length) || "/");
}

/** `__root__` routes (entity search/resolve) go to the fake only when an area fake added them; else upstream. */
function fakeHasRoot(ctx, method, url) {
  const p = `__root__${url.split("?")[0]}`;
  return ctx.s.routes.some(([m, re]) => m === method && re.test(p));
}

// ---------- page rooms (y-websocket) ----------

const sendableClose = (code) => code === 1000 || (code >= 1001 && code <= 1014 && ![1004, 1005, 1006].includes(code)) || (code >= 3000 && code <= 4999);

function room(ctx, ws, pageId) {
  let ended = false;
  const r = ctx.s.socket(pageId, {
    open() {},
    message: (f) => ws.readyState === ws.OPEN && ws.send(f, { binary: true }),
    closed: (code, reason) => {
      ended = true;
      if (sendableClose(code)) ws.close(code, String(reason ?? "").slice(0, 120));
      else ws.terminate();
    },
  });
  ws.on("message", (data) => r.send(new Uint8Array(Array.isArray(data) ? Buffer.concat(data) : data)));
  ws.on("close", () => ended || ((ended = true), r.close()));
  ws.on("error", () => ws.terminate());
}

// ---------- the build at /app/ ----------

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".map": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".otf": "font/otf", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json", ".xml": "application/xml",
};

async function fileFor(dist, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname.slice("/app/".length));
  } catch {
    return null;
  }
  const file = path.resolve(dist, rel);
  if (file !== dist && !file.startsWith(dist + path.sep)) return null;
  const st = await stat(file).catch(() => null);
  if (st?.isFile()) return { file, size: st.size };
  if (TYPES[path.extname(rel).toLowerCase()] && path.extname(rel) !== ".html") return null;
  const index = path.join(dist, "index.html");
  return { file: index, size: (await stat(index)).size };
}

/** `--hook on`: a React DevTools hook stub before the app's scripts, so QA can count renders per commit. */
const HOOK = `<script>window.__REACT_DEVTOOLS_GLOBAL_HOOK__={supportsFiber:true,isDisabled:false,renderers:new Map(),inject(r){const i=this.renderers.size+1;this.renderers.set(i,r);return i},onCommitFiberRoot(i,root){window.__qaOnCommit&&window.__qaOnCommit(root)},onCommitFiberUnmount(){},onPostCommitFiberRoot(){},checkDCE(){}};</script>`;

async function serveIndex(res, file) {
  const html = (await readFile(file, "utf8")).replace("<head>", `<head>${HOOK}`);
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Length": Buffer.byteLength(html) });
  res.end(html);
}

async function serveApp(ctx, req, res, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: { code: "method_not_allowed", message: "Only GET here", hint: "" } });
  // `--fail re` answers matching build files 404, `--delay re=ms` holds them back (late or missing chunks).
  if (ctx.qa?.fail?.test(pathname)) return json(res, 404, { error: { code: "not_found", message: "QA: failed on purpose", hint: "" } });
  if (ctx.qa?.delay?.test(pathname)) await new Promise((r) => setTimeout(r, ctx.qa.delayMs));
  const hit = await fileFor(ctx.dist, pathname);
  if (!hit) return json(res, 404, { error: { code: "not_found", message: "No such file in the build", hint: "" } });
  if (ctx.qa?.hook && hit.file.endsWith("index.html") && req.method === "GET") return serveIndex(res, hit.file);
  res.writeHead(200, { "Content-Type": TYPES[path.extname(hit.file).toLowerCase()] ?? "application/octet-stream", "Content-Length": hit.size });
  if (req.method === "HEAD") return res.end();
  createReadStream(hit.file).pipe(res);
}

// ---------- the upstream proxy ----------

const qaOrigin = (ctx, req) => `http://${req.headers.host || `localhost:${ctx.port}`}`;

function fixLocation(ctx, req, loc) {
  if (loc.startsWith("/") && !loc.startsWith("//")) return qaOrigin(ctx, req) + loc;
  try {
    const u = new URL(loc);
    return u.origin === ctx.upstream.origin ? qaOrigin(ctx, req) + u.pathname + u.search + u.hash : loc;
  } catch {
    return loc;
  }
}

function upstreamHeaders(ctx, req) {
  const h = { ...req.headers, host: ctx.upstream.host };
  const mine = qaOrigin(ctx, req);
  if (h.origin === mine) h.origin = ctx.upstream.origin;
  if (typeof h.referer === "string" && h.referer.startsWith(mine)) h.referer = ctx.upstream.origin + h.referer.slice(mine.length);
  return h;
}

const client = (u) => (u.protocol === "https:" ? https : http);

function proxy(ctx, req, res) {
  const target = new URL(req.url, ctx.upstream);
  const up = client(target).request(target, { method: req.method, headers: upstreamHeaders(ctx, req) }, (r) => {
    const h = { ...r.headers };
    if (h.location) h.location = fixLocation(ctx, req, h.location);
    if (h["set-cookie"]) h["set-cookie"] = h["set-cookie"].map((c) => c.replace(/;\s*Domain=[^;]*/gi, ""));
    res.writeHead(r.statusCode ?? 502, r.statusMessage, h);
    r.pipe(res);
  });
  up.on("error", (e) => (res.headersSent ? res.destroy() : json(res, 502, { error: { code: "upstream_unreachable", message: `The upstream didn't answer: ${e.message}`, hint: `Is ${ctx.upstream.origin} up?` } })));
  res.on("close", () => up.destroy());
  req.pipe(up);
}

const headBlock = (line, raw) => {
  const lines = [line];
  for (let i = 0; i < raw.length; i += 2) lines.push(`${raw[i]}: ${raw[i + 1]}`);
  return `${lines.join("\r\n")}\r\n\r\n`;
};

function proxyUpgrade(ctx, req, socket, head) {
  const target = new URL(req.url, ctx.upstream);
  const up = client(target).request(target, { method: req.method, headers: upstreamHeaders(ctx, req) });
  socket.on("error", () => up.destroy());
  up.on("upgrade", (r, upSocket, upHead) => {
    socket.write(headBlock(`HTTP/1.1 101 ${r.statusMessage || "Switching Protocols"}`, r.rawHeaders));
    if (upHead?.length) socket.write(upHead);
    if (head?.length) upSocket.write(head);
    upSocket.on("error", () => socket.destroy());
    socket.on("error", () => upSocket.destroy());
    socket.on("close", () => upSocket.destroy());
    upSocket.pipe(socket).pipe(upSocket);
  });
  up.on("response", (r) => (socket.write(headBlock(`HTTP/1.1 ${r.statusCode} ${r.statusMessage}`, r.rawHeaders)), r.pipe(socket)));
  up.on("error", () => socket.destroy());
  up.end();
}

// ---------- the server ----------

function logger(req) {
  const t0 = Date.now();
  const where = req.url.startsWith(DOCS) ? req.url : req.url.split("?")[0];
  let done = false;
  return (status) => {
    if (done) return;
    done = true;
    console.log(`${req.method} ${where} ${status} ${Date.now() - t0}ms`);
  };
}

function health(ctx) {
  const { s } = ctx;
  if (!s) return { ok: true, seed: "real", upstream: ctx.upstream.origin, dist: ctx.dist };
  return { ok: true, seed: ctx.seed, me: s.me.email, spaces: [...s.spaces.keys()], pages: s.pages.size, links: ctx.links, upstream: ctx.upstream.origin, dist: ctx.dist };
}

// ---------- QA remote typist (POST /__qa/type) ----------

/** The last text node of the nth top-level paragraph (1-based), made if the paragraph is empty. */
function paragraphText(doc, nth) {
  const para = doc.getXmlFragment("default").toArray().filter((n) => n instanceof Y.XmlElement && n.nodeName === "paragraph")[nth - 1];
  if (!para) return null;
  const last = para.toArray().filter((n) => n instanceof Y.XmlText).at(-1);
  if (last) return last;
  const t = new Y.XmlText();
  doc.transact(() => para.insert(para.length, [t]));
  return t;
}

/** Applies one character on the server's Y.Doc and sends the update to every room socket, as a peer's update. */
function typeOne(ctx, page, t, ch) {
  const doc = ctx.s.pages.get(page).doc;
  const before = Y.encodeStateVector(doc);
  t.insert(t.length, ch);
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, 0);
  ysync.writeUpdate(e, Y.encodeStateAsUpdate(doc, before));
  const frame = encoding.toUint8Array(e);
  for (const h of ctx.s.rooms.get(page)?.sockets ?? []) h.message(frame);
}

async function qaType(ctx, req, res) {
  const { page, text = "", cps = 10, para = 10 } = parseJson(await readBody(req, 1 << 20)) ?? {};
  const t = ctx.s.pages.get(page) && paragraphText(ctx.s.pages.get(page).doc, para);
  if (!t) return json(res, 404, { error: { code: "not_found", message: "No such page or paragraph", hint: "Open the page first." } });
  const chars = [...text];
  chars.forEach((ch, i) => setTimeout(() => typeOne(ctx, page, t, ch), (i * 1000) / cps));
  json(res, 202, { page, para, chars: chars.length, ms: (chars.length * 1000) / cps });
}

// ---------- QA refusals and a concurrent peer (POST /__qa/drop, /__qa/kick, /__qa/replica, /__qa/remove) ----------

const replicas = new Map();
const textOf = (el) => el.toArray().filter((n) => n instanceof Y.XmlText).map((t) => t.toString()).join("");
const QA_HOOKS = new Set(["/__qa/drop", "/__qa/kick", "/__qa/replica", "/__qa/remove"]);

/** Sends an update made on the server's doc to every room socket, as a peer's. */
function broadcast(ctx, page, before) {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, 0);
  ysync.writeUpdate(e, Y.encodeStateAsUpdate(ctx.s.pages.get(page).doc, before));
  const frame = encoding.toUint8Array(e);
  for (const h of ctx.s.rooms.get(page)?.sockets ?? []) h.message(frame);
}

/** drop: the next `count` socket writes are refused (not applied); kick: close the room with `code`/`reason`;
 *  replica: a peer holding the doc as it is now; remove: that peer deletes the paragraph holding `text`. */
async function qaHook(ctx, req, res, pathname) {
  const b = parseJson(await readBody(req, 1 << 16)) ?? {};
  const page = ctx.s.pages.get(b.page);
  if (!page) return json(res, 404, { error: { code: "not_found", message: "No such page", hint: "Pass {page}." } });
  if (pathname === "/__qa/drop") return ((ctx.s.dropWrites = b.count ?? 1000), json(res, 200, { dropWrites: ctx.s.dropWrites }));
  if (pathname === "/__qa/kick") {
    ctx.s.dropWrites = 0;
    ctx.s.kick(b.page, b.code ?? 1008, b.reason ?? "room_update_unsupported");
    return json(res, 200, { kicked: b.page });
  }
  if (pathname === "/__qa/replica") {
    const r = new Y.Doc();
    Y.applyUpdate(r, Y.encodeStateAsUpdate(page.doc));
    replicas.set(b.page, r);
    return json(res, 200, { replica: b.page });
  }
  const r = replicas.get(b.page);
  const frag = r?.getXmlFragment("default");
  const at = frag ? frag.toArray().findIndex((n) => n instanceof Y.XmlElement && textOf(n).includes(b.text ?? "")) : -1;
  if (at < 0) return json(res, 404, { error: { code: "not_found", message: "No replica or no such paragraph", hint: "POST /__qa/replica first." } });
  const sv = Y.encodeStateVector(r);
  frag.delete(at, 1);
  const before = Y.encodeStateVector(page.doc);
  Y.applyUpdate(page.doc, Y.encodeStateAsUpdate(r, sv));
  broadcast(ctx, b.page, before);
  return json(res, 200, { removed: at });
}

async function route(ctx, req, res, log) {
  const pathname = req.url.split("?")[0];
  if (pathname === "/__qa/health") return json(res, 200, health(ctx));
  if (pathname === "/__qa/type" && req.method === "POST" && ctx.s) return qaType(ctx, req, res);
  if (QA_HOOKS.has(pathname) && req.method === "POST" && ctx.s) return qaHook(ctx, req, res, pathname);
  if (pathname === "/app" || pathname === "/") return (res.writeHead(302, { Location: "/app/" }), res.end());
  if (pathname.startsWith("/app/")) return serveApp(ctx, req, res, pathname);
  if (!ctx.s) return proxy(ctx, req, res);
  if (pathname === DOCS || pathname.startsWith(`${DOCS}/`)) return docs(ctx, req, res, log);
  if (pathname.startsWith("/api/v1/") && fakeHasRoot(ctx, req.method, req.url)) return rest(ctx, req, res, `__root__${req.url}`);
  return proxy(ctx, req, res);
}

function serve(ctx) {
  const server = http.createServer((req, res) => {
    const log = logger(req);
    res.on("finish", () => log(res.statusCode));
    res.on("close", () => log(res.statusCode));
    route(ctx, req, res, log).catch((e) => (res.headersSent ? res.destroy() : sendError(res, e)));
  });
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  server.on("upgrade", (req, socket, head) => {
    const log = logger(req);
    const m = ctx.s && LIVE_RE.exec(req.url);
    if (!m) return (log("upgrade→upstream"), proxyUpgrade(ctx, req, socket, head));
    wss.handleUpgrade(req, socket, head, (ws) => (log(101), room(ctx, ws, decodeURIComponent(m[1]))));
  });
  server.requestTimeout = 0;
  return { server, wss };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const t0 = Date.now();
  // `--seed real`: no fakes, every route (and the page sockets) goes to the upstream: this build against a real server.
  const { s, blobs, links } = opts.seed === "real" ? { s: null, blobs: null, links: null } : await makeFake(opts);
  const ctx = { ...opts, s, blobs, links };
  const { server, wss } = serve(ctx);
  server.listen(opts.port, () => {
    if (!s) return console.log(`qa: http://localhost:${opts.port}/app/ (this build, every route on ${opts.upstream.origin})`);
    console.log(`qa: http://localhost:${opts.port}/app/ (seed ${opts.seed}, ${s.pages.size} pages, me ${s.me.email}, upstream ${opts.upstream.origin}, ready in ${Date.now() - t0}ms)`);
    console.log(`qa: sign in at http://localhost:${opts.port}/auth/login?next=/app/docs; root page /app/docs/ENG/${links.root}`);
  });
  const stop = () => {
    for (const ws of wss.clients) ws.terminate();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  // A dev tool: one bad socket shouldn't take the whole QA session down.
  process.on("uncaughtException", (e) => console.log(`qa: uncaught ${e.stack ?? e}`));
}

main().catch((e) => {
  console.error(`qa: ${e.stack ?? e}`);
  process.exit(1);
});
