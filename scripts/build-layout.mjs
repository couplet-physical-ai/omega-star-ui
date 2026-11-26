// Concatenates catalog/layout/<kind>.json into the committed catalog/layout.json
// (omegastar-layout-base/1, CONTRACT §3.2). `--check` exits 1 when the committed file is stale.
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const client = join(dirname(fileURLToPath(import.meta.url)), "..");
const catalogDir = join(client, "catalog");
const OUT = join(catalogDir, "layout.json");
const ID = /^[a-z0-9][a-z0-9._:/~-]{0,127}$/;

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

function fail(msg) {
  throw new Error(`build-layout: ${msg}`);
}

/** Every node: a valid id, unique among its siblings, children checked the same way. */
function checkNodes(nodes, where) {
  if (!Array.isArray(nodes)) fail(`${where}: expected an array of nodes`);
  const seen = new Set();
  for (const node of nodes) {
    if (!node || typeof node.id !== "string" || !ID.test(node.id)) fail(`${where}: bad node id ${JSON.stringify(node?.id)}`);
    if (seen.has(node.id)) fail(`${where}: duplicate id ${node.id}`);
    seen.add(node.id);
    if (node.children !== undefined) checkNodes(node.children, `${where}/${node.id}`);
  }
}

/** Nav ids are page kinds; a kind listed twice in one list gets "<kind>~2", "<kind>~3", … */
function navIds(entries) {
  const count = new Map();
  return entries.map((e) => {
    const n = (count.get(e.kind) ?? 0) + 1;
    count.set(e.kind, n);
    return { id: n === 1 ? e.kind : `${e.kind}~${n}`, page: e.kind };
  });
}

function pageEntry(kind, file) {
  if (!existsSync(file)) fail(`missing ${file} for page kind ${kind}`);
  const doc = readJson(file);
  if (doc.page !== kind) fail(`${file}: "page" is ${JSON.stringify(doc.page)}, expected ${kind}`);
  if (!Array.isArray(doc.sections) || doc.sections.length === 0) fail(`${file}: needs at least one section`);
  checkNodes(doc.sections, `page:${kind}`);
  return doc.layout === undefined ? { sections: doc.sections } : { layout: doc.layout, sections: doc.sections };
}

/** The generated document, as the exact text written to layout.json. */
export function buildLayout() {
  const pages = readJson(join(catalogDir, "pages.json")).pages.map((p) => p.kind);
  const spaces = readJson(join(catalogDir, "spaces.json"));
  const version = readJson(join(client, "app", "package.json")).version;
  const layoutDir = join(catalogDir, "layout");
  for (const f of readdirSync(layoutDir).filter((f) => f.endsWith(".json"))) {
    if (!pages.includes(f.slice(0, -5))) fail(`layout/${f} names no page kind in pages.json`);
  }
  const doc = {
    schema: "omegastar-layout-base/1",
    version,
    nav: {
      global: navIds(spaces.global ?? []),
      spaces: Object.fromEntries(spaces.spaces.map((s) => [s.id, navIds(s.nav)])),
    },
    pages: Object.fromEntries([...pages].sort().map((kind) => [kind, pageEntry(kind, join(layoutDir, `${kind}.json`))])),
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** The committed file with LF endings: a Windows checkout (core.autocrlf) has CRLF, which is not a stale layout. */
const committed = () => (existsSync(OUT) ? readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") : "");

// realpath both: a checkout under a symlink (macOS /tmp -> /private/tmp) made the release bump skip the rewrite (0.8.3).
const isMain = !!process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]));
if (isMain) {
  const text = buildLayout();
  if (process.argv.includes("--check")) {
    if (committed() !== text) {
      console.error("catalog/layout.json is out of date: run `npm run build:layout` in app/ and commit it");
      process.exit(1);
    }
  } else if (committed() !== text) {
    writeFileSync(OUT, text);
  }
}
