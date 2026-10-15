// The script Rust injects into web tabs (src/webtab/entry.ts, with the DOM and Jev page ops) as
// one plain file, public/webtab.js. Built before dev, build and test, like the CAD wasm copy; the
// window fetches it and hands it to Rust (pages/web/webtab.ts). Not in git.
import { build } from "vite";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
await build({
  configFile: false,
  root: app,
  logLevel: "warn",
  publicDir: false,
  build: {
    lib: { entry: join(app, "src/webtab/entry.ts"), name: "omegaWebTab", formats: ["iife"], fileName: () => "webtab.js" },
    outDir: join(app, "public"),
    emptyOutDir: false,
    minify: false,
    sourcemap: false,
    target: "es2020",
  },
});
