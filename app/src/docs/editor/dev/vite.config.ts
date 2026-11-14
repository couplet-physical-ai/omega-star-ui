// Dev-only Vite config for the editor harness (dev server and a production build for browser QA).
// Run from client/app: npx vite --config src/docs/editor/dev/vite.config.ts  (or `build` / `preview`).
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import type { ClientRequest, IncomingMessage } from "node:http";
import { defineConfig, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";

const app = fileURLToPath(new URL("../../../../", import.meta.url));
const PORT = Number(process.env.HARNESS_PORT || 5372);
// External images come through the dev server's /proxy on this origin, as the app's image proxy does.
const proxy: Record<string, ProxyOptions> = { "/proxy": { target: `http://127.0.0.1:${process.env.HARNESS_WS_PORT || 5379}` } };

// Real-server runs: /stack/<email>/api/... goes to the integration stack as that person (key read from
// HARNESS_STACK_DIR here, never in a URL or the page). Unset = no stack route.
const STACK_DIR = process.env.HARNESS_STACK_DIR;
function asPerson(proxyReq: ClientRequest, req: IncomingMessage) {
  const m = /^\/stack\/([a-z0-9.+-]+@exowatt\.com)(\/.*)$/.exec(decodeURIComponent(req.url ?? ""));
  if (!m || !STACK_DIR) return proxyReq.destroy();
  const file = m[1] === "dev@exowatt.com" ? `${STACK_DIR}/dev.hdr` : `${STACK_DIR}/keys/${m[1]}.hdr`;
  proxyReq.path = m[2];
  proxyReq.setHeader("Authorization", readFileSync(file, "utf8").trim().split(": ").slice(1).join(": "));
  proxyReq.removeHeader("cookie");
  proxyReq.removeHeader("origin");
}
if (STACK_DIR) {
  proxy["/stack"] = {
    target: process.env.HARNESS_STACK_URL || "http://127.0.0.1:5360",
    ws: true,
    configure: (p) => {
      p.on("proxyReq", asPerson);
      p.on("proxyReqWs", asPerson);
    },
  };
}

export default defineConfig({
  root: app,
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom", "yjs"] },
  server: { port: PORT, strictPort: true, host: "127.0.0.1", fs: { allow: [".."] }, proxy },
  preview: { port: PORT, strictPort: true, host: "127.0.0.1", proxy },
  build: {
    target: "es2022",
    outDir: process.env.HARNESS_OUT || "/tmp/os-docs-editor-harness",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: { input: { harness: fileURLToPath(new URL("./index.html", import.meta.url)) } },
  },
  optimizeDeps: { entries: ["src/docs/editor/dev/index.html"] },
});
