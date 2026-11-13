// Dev-only Vite config for the editor harness (dev server and a production build for browser QA).
// Run from client/app: npx vite --config src/docs/editor/dev/vite.config.ts  (or `build` / `preview`).
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const app = fileURLToPath(new URL("../../../../", import.meta.url));
const PORT = Number(process.env.HARNESS_PORT || 5372);

export default defineConfig({
  root: app,
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom", "yjs"] },
  server: { port: PORT, strictPort: true, host: "127.0.0.1", fs: { allow: [".."] } },
  preview: { port: PORT, strictPort: true, host: "127.0.0.1" },
  build: {
    target: "es2022",
    outDir: process.env.HARNESS_OUT || "/tmp/os-docs-editor-harness",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: { input: { harness: fileURLToPath(new URL("./index.html", import.meta.url)) } },
  },
  optimizeDeps: { entries: ["src/docs/editor/dev/index.html"] },
});
