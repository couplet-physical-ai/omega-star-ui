// The CAD viewer's OpenCascade build is served from public/cad/. It comes from node_modules
// rather than git (7 MB of wasm), so dev, build and test copy it in first.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(app, "node_modules/occt-import-js/dist");
const to = join(app, "public/cad");
mkdirSync(to, { recursive: true });
for (const f of ["occt-import-js.js", "occt-import-js.wasm"]) copyFileSync(join(from, f), join(to, f));
