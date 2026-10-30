// The fixture remote (a real federated build) the runtime test loads. Rebuild after changing src/:
//   (cd client/app && timeout 300 npx vite build -c src/platform/plugins/fixture/vite.config.mjs)
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { federation } from "@module-federation/vite";
import { defineConfig } from "vite";

const root = dirname(fileURLToPath(import.meta.url));
const host = (requiredVersion) => ({ singleton: true, requiredVersion, import: false });

export default defineConfig({
  root,
  base: "./",
  logLevel: "warn",
  plugins: [
    federation({
      name: "omegastar_fixture",
      filename: "remoteEntry.js",
      manifest: true,
      exposes: { "./Hello": "./src/Hello.js" },
      shared: { react: host("^19.0.0"), "react/jsx-runtime": host("^19.0.0") },
      dts: false,
      experiments: { externalRuntime: true },
    }),
  ],
  build: { target: "es2022", outDir: "dist", emptyOutDir: true, minify: false, sourcemap: false, rollupOptions: { input: {} }, manifest: false },
});
