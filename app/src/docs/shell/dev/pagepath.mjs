// docs.page paint-path gate (M4): what a viewer loads beyond the Apps first load before the page paints (DocsPage +
// DocStatic and their static imports). Fails on a Yjs/live-layer module there. After a build, from client/app:
// timeout 120 node src/docs/shell/dev/pagepath.mjs [dist-web|dist] [--list]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, join, normalize } from "node:path";

const LIVE = /node_modules[\\/](yjs|y-protocols|y-indexeddb|lib0)[\\/]|src[\\/]docs[\\/]data[\\/](live|liveDoc|saved)\.ts|src[\\/]docs[\\/]editor[\\/]unsent\.ts/;
const BOOT = /^(mf-entry-bootstrap|hostInit|index-|remoteEntry)/;
const dir = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "dist-web";
const assets = join(dir, "assets");

/** Every file reachable by static imports from `roots` (and import()s of the boot chain when `boot`). */
function closure(roots, boot = false) {
  const queue = [...roots];
  const seen = new Map();
  while (queue.length) {
    const f = normalize(queue.shift());
    if (seen.has(f) || !existsSync(f)) continue;
    const buf = readFileSync(f);
    seen.set(f, gzipSync(buf).length);
    if (!f.endsWith(".js")) continue;
    const code = buf.toString("utf8");
    for (const m of code.matchAll(/(?:from|import)\s*["']([^"']+\.(?:js|css))["']/g)) queue.push(join(dirname(f), m[1]));
    if (!boot || !BOOT.test(f.split("/").pop())) continue;
    for (const m of code.matchAll(/(?:import|__mfImport)\(\s*["']([^"']+\.js)["']\s*\)/g)) queue.push(join(dirname(f), m[1]));
  }
  return seen;
}

const html = readFileSync(join(dir, "index.html"), "utf8");
const first = closure([...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((m) => join(dir, m[1].replace(/^\/(app\/)?/, ""))), true);
const pick = (re) => readdirSync(assets).filter((f) => re.test(f) && f.endsWith(".js")).map((f) => join(assets, f));
const roots = [...pick(/^DocsPage-/), ...pick(/^DocStatic-/)];
const path = [...closure(roots)].filter(([f]) => !first.has(f));
const gz = path.reduce((a, [, n]) => a + n, 0);
const live = new Set();
for (const [f] of path) {
  if (!existsSync(`${f}.map`)) continue;
  for (const s of JSON.parse(readFileSync(`${f}.map`, "utf8")).sources) if (LIVE.test(s)) live.add(`${f.split("/").pop()}: ${s.replace(/^(\.\.\/)+/, "")}`);
}
const kb = (n) => `${(n / 1024).toFixed(2)} KB`;
if (process.argv.includes("--list")) for (const [f, n] of path.sort((a, b) => b[1] - a[1])) console.log(`${kb(n).padStart(10)}  ${f.slice(dir.length + 1)}`);
console.log(`docs.page paint path ${dir}: ${path.length} files beyond the first load, ${kb(gz)} gz; roots ${roots.map((r) => r.split("/").pop()).join(", ")}`);
if (live.size) console.error(`FAIL: live layer on the paint path (${live.size}; it loads after the paint, liveLayer.ts):\n  ${[...live].slice(0, 40).join("\n  ")}`);
else console.log("live layer on the paint path: none");
process.exit(live.size ? 1 : 0);
