// Dev-only test server for the editor harness (never shipped): y-websocket protocol rooms in memory, plus
// /upload and /files/:id so images pasted in one window show in the other. Binds 127.0.0.1 only.
// Usage: node src/docs/editor/dev/server.mjs [port]   (default 5379)
import http from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer } from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";

const PORT = Number(process.argv[2] || process.env.PORT || 5379);
const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const MAX_UPLOAD = 25 * 1024 * 1024;
const rooms = new Map();
const files = new Map();

function room(name) {
  let r = rooms.get(name);
  if (r) return r;
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null);
  r = { doc, awareness, conns: new Map() };
  doc.on("update", (update, origin) => {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeUpdate(enc, update);
    const msg = encoding.toUint8Array(enc);
    for (const conn of r.conns.keys()) if (conn !== origin) send(conn, msg);
  });
  awareness.on("update", ({ added, updated, removed }, origin) => {
    const changed = added.concat(updated, removed);
    const ids = r.conns.get(origin);
    if (ids) {
      for (const id of added) ids.add(id);
      for (const id of removed) ids.delete(id);
    }
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_AWARENESS);
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
    const msg = encoding.toUint8Array(enc);
    for (const conn of r.conns.keys()) send(conn, msg);
  });
  rooms.set(name, r);
  return r;
}

function send(conn, msg) {
  if (conn.readyState === 1) conn.send(msg);
}

function onMessage(r, conn, data) {
  const dec = decoding.createDecoder(new Uint8Array(data));
  const type = decoding.readVarUint(dec);
  if (type === MSG_SYNC) {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.readSyncMessage(dec, enc, r.doc, conn);
    if (encoding.length(enc) > 1) send(conn, encoding.toUint8Array(enc));
  } else if (type === MSG_AWARENESS) {
    awarenessProtocol.applyAwarenessUpdate(r.awareness, decoding.readVarUint8Array(dec), conn);
  }
}

function onConnection(conn, req) {
  const name = decodeURIComponent(new URL(req.url, "http://x").pathname.replace(/^\/+/, "")) || "default";
  const r = room(name);
  r.conns.set(conn, new Set());
  conn.binaryType = "arraybuffer";
  conn.on("message", (data) => onMessage(r, conn, data));
  conn.on("close", () => {
    const ids = r.conns.get(conn) ?? new Set();
    r.conns.delete(conn);
    awarenessProtocol.removeAwarenessStates(r.awareness, [...ids], null);
  });
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MSG_SYNC);
  syncProtocol.writeSyncStep1(enc, r.doc);
  send(conn, encoding.toUint8Array(enc));
  const states = [...r.awareness.getStates().keys()];
  if (states.length) {
    const a = encoding.createEncoder();
    encoding.writeVarUint(a, MSG_AWARENESS);
    encoding.writeVarUint8Array(a, awarenessProtocol.encodeAwarenessUpdate(r.awareness, states));
    send(conn, encoding.toUint8Array(a));
  }
}

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type, x-filename");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}

function upload(req, res) {
  const chunks = [];
  let size = 0;
  req.on("data", (c) => {
    size += c.length;
    if (size > MAX_UPLOAD) req.destroy();
    else chunks.push(c);
  });
  req.on("end", () => {
    const id = randomUUID();
    const name = String(req.headers["x-filename"] || "file").slice(0, 200);
    files.set(id, { body: Buffer.concat(chunks), type: String(req.headers["content-type"] || "application/octet-stream"), name });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ id, size, name }));
  });
}

/** Solid test thumbnails (contrast checks against the brightest and darkest image), served without a network. */
const SOLID = {
  "https://thumb.test/white.png": "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFElEQVR4nGP4TyJgGNUwqmH4agAAr639H708R/EAAAAASUVORK5CYII=",
  "https://thumb.test/black.png": "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAEElEQVR4nGNgGAWjYBTAAAADEAABPywr7AAAAABJRU5ErkJggg==",
};

/** Stand-in for the app's image proxy: https images only, so the harness page itself contacts no third party. */
async function proxy(target, res) {
  const fail = (code) => ((res.statusCode = code), res.end());
  if (SOLID[target]) return void (res.setHeader("Content-Type", "image/png"), res.end(Buffer.from(SOLID[target], "base64")));
  if (!/^https:\/\//.test(target)) return fail(400);
  try {
    const up = await fetch(target, { signal: AbortSignal.timeout(8000), redirect: "follow" });
    const type = up.headers.get("content-type") || "";
    if (!up.ok || !type.startsWith("image/")) return fail(502);
    const body = Buffer.from(await up.arrayBuffer());
    if (body.length > MAX_UPLOAD) return fail(413);
    res.setHeader("Content-Type", type);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(body);
  } catch {
    fail(504);
  }
}

const server = http.createServer((req, res) => {
  cors(res);
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") return res.end();
  if (req.method === "POST" && url.pathname === "/upload") return upload(req, res);
  if (req.method === "GET" && url.pathname === "/proxy") return void proxy(url.searchParams.get("u") || "", res);
  const m = /^\/files\/([0-9a-f-]{36})$/.exec(url.pathname);
  if (req.method === "GET" && m && files.has(m[1])) {
    const f = files.get(m[1]);
    res.setHeader("Content-Type", f.type);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'");
    return res.end(f.body);
  }
  res.statusCode = 404;
  res.end("not found");
});

new WebSocketServer({ server }).on("connection", onConnection);
server.listen(PORT, "127.0.0.1", () => console.log(`editor dev server on http://127.0.0.1:${PORT} (ws rooms at ws://127.0.0.1:${PORT}/<room>)`));
