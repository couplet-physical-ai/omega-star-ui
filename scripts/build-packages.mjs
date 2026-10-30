#!/usr/bin/env node
// Builds client/packages/<pkg> into <pkg>/dist with the app's own Vite (library mode, ESM, peers and
// deps external) and `tsc` declarations. Run from client/app: `npm run build:packages [pkg…]`.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const client = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = join(client, "app");
const packagesDir = join(client, "packages");
const fromApp = (rel) => import(pathToFileURL(join(app, "node_modules", rel)).href);
const { build } = await fromApp("vite/dist/node/index.js");
const { default: react } = await fromApp("@vitejs/plugin-react/dist/index.js");

/** Each package: its entry points (dist/<name>.js) and the files copied into dist as-is. */
const PACKAGES = {
  "omegastar-sdk": { entries: { index: "src/index.ts", testing: "src/testing.ts" }, copy: [] },
  "omegastar-ui": { entries: { index: "src/index.ts" }, copy: ["src/styles.css"] },
  "omegastar-plugin": { entries: { index: "src/index.ts" }, copy: [] },
  "create-omegastar-plugin": { entries: { index: "src/index.ts" }, copy: [] },
};

const NODE = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

function externalFor(pkg) {
  const names = Object.keys({ ...pkg.peerDependencies, ...pkg.dependencies });
  return (id) => NODE.has(id) || id.startsWith("@exowatt/") || names.some((n) => id === n || id.startsWith(`${n}/`));
}

async function buildOne(name) {
  const spec = PACKAGES[name];
  if (!spec) throw new Error(`build-packages: unknown package ${name} (one of ${Object.keys(PACKAGES).join(", ")})`);
  const root = join(packagesDir, name);
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const dist = join(root, "dist");
  rmSync(dist, { recursive: true, force: true });
  await build({
    configFile: false,
    root,
    logLevel: "warn",
    publicDir: false,
    plugins: [react()],
    build: {
      lib: { entry: Object.fromEntries(Object.entries(spec.entries).map(([k, v]) => [k, join(root, v)])), formats: ["es"], fileName: (_f, entry) => `${entry}.js` },
      outDir: dist,
      emptyOutDir: false,
      minify: false,
      sourcemap: true,
      target: "es2022",
      rollupOptions: { external: externalFor(pkg) },
    },
  });
  const tsc = join(app, "node_modules", ".bin", "tsc");
  execFileSync(tsc, ["-p", join(root, "tsconfig.json")], { stdio: "inherit" });
  for (const f of spec.copy) copyFileSync(join(root, f), join(dist, f.split("/").pop()));
  for (const entry of Object.keys(spec.entries)) {
    for (const ext of [".js", ".d.ts"]) {
      if (!existsSync(join(dist, entry + ext))) throw new Error(`build-packages: ${name} produced no dist/${entry}${ext}`);
    }
  }
  console.log(`built ${pkg.name}@${pkg.version} → ${dist}`);
}

const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : Object.keys(PACKAGES)) await buildOne(name);
