// Apps first-load gate (contract A3): fails over +4 KB gz vs firstload.base.json or on a Docs/editor/Yjs module in it.
// From client/app after npm run build:web (or vite build): timeout 120 node src/docs/shell/dev/firstload.mjs [dist-web|dist] [--list]
import { existsSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const BUDGET = 4 * 1024;
const FORBIDDEN = /src[\\/]docs[\\/]|node_modules[\\/](yjs|y-protocols|y-indexeddb|lib0|@tiptap|prosemirror-|y-prosemirror|@tiptap)/;
// Module Federation's boot chain loads these with import(): they are first load too.
const BOOT = /^(mf-entry-bootstrap|hostInit|index-|remoteEntry)/;

const dir = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "dist-web";
const base = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "firstload.base.json"), "utf8"));
const record = dir.replace(/\/+$/, "").endsWith("dist") ? base.desktop : base.web;

/** index.html's scripts, preloads and styles, the boot chain's import()s, and every static import below them. */
function firstLoad(root) {
  const html = readFileSync(join(root, "index.html"), "utf8");
  const queue = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((m) => join(root, m[1].replace(/^\/(app\/)?/, "")));
  const seen = new Map();
  while (queue.length) {
    const f = normalize(queue.shift());
    if (seen.has(f) || !existsSync(f)) continue;
    const buf = readFileSync(f);
    seen.set(f, gzipSync(buf).length);
    if (!f.endsWith(".js")) continue;
    const code = buf.toString("utf8");
    for (const m of code.matchAll(/(?:from|import)\s*["']([^"']+\.(?:js|css))["']/g)) queue.push(join(dirname(f), m[1]));
    if (!BOOT.test(f.split("/").pop())) continue;
    for (const m of code.matchAll(/(?:import|__mfImport)\(\s*["']([^"']+\.js)["']\s*\)/g)) queue.push(join(dirname(f), m[1]));
  }
  return seen;
}

/** Source modules of first-load chunks that must stay out (from the build's source maps). */
function forbidden(files) {
  const bad = new Set();
  for (const f of files) {
    if (!f.endsWith(".js") || !existsSync(`${f}.map`)) continue;
    for (const s of JSON.parse(readFileSync(`${f}.map`, "utf8")).sources) if (FORBIDDEN.test(s)) bad.add(s.replace(/^(\.\.\/)+/, ""));
  }
  return [...bad];
}

if (!existsSync(join(dir, "index.html"))) {
  console.error(`no build at ${dir}: run npm run build:web (or vite build for dist) first`);
  process.exit(2);
}
const files = firstLoad(dir);
const gz = [...files.values()].reduce((a, b) => a + b, 0);
const delta = gz - record.gz;
const bad = forbidden([...files.keys()]);
const kb = (n) => `${(n / 1024).toFixed(2)} KB`;
if (process.argv.includes("--list")) for (const [f, n] of [...files].sort((a, b) => b[1] - a[1])) console.log(`${kb(n).padStart(10)}  ${f.slice(dir.length + 1)}`);
console.log(`first load ${dir}: ${files.size} files, ${kb(gz)} gz (${gz} B); base ${record.commit}: ${record.files} files, ${kb(record.gz)}; delta ${delta >= 0 ? "+" : ""}${kb(delta)} (budget +${kb(BUDGET)})`);
if (files.size > record.files) console.log(`note: ${files.size - record.files} more first-load files than base: a shared chunk may have re-split`);
if (bad.length) console.error(`FAIL: Docs/editor/Yjs modules in the first load:\n  ${bad.join("\n  ")}`);
if (delta > BUDGET) console.error(`FAIL: first load grew ${kb(delta)} gz, over the ${kb(BUDGET)} budget`);
process.exit(bad.length || delta > BUDGET ? 1 : 0);
