import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// The browser build's Omegastar backend (omega/data/web.ts): /os-api/* → $OMEGASTAR_URL/api/v1/*.
// The dev key is added here, server-side, and never reaches the bundle (envPrefix excludes it).
function omegastarDevProxy(url: string, key: string): Plugin {
  return {
    name: "omegastar-dev-info",
    configureServer(server) {
      server.middlewares.use("/os-api/__dev", (_req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ serverUrl: url, hasKey: !!key }));
      });
    },
  };
}

// Tauri serves the built files; `npm run dev` is what `tauri dev` points at. `--mode web` is the
// production web app the Omegastar server serves at /app/ (omega/platform.ts › isWebDeploy).
export default defineConfig(({ mode }) => {
  const web = mode === "web";
  const env = { ...loadEnv(mode, process.cwd(), "OMEGASTAR_"), ...process.env };
  const url = (env.OMEGASTAR_URL || "http://localhost:8080").replace(/\/+$/, "");
  const key = env.OMEGASTAR_DEV_KEY || "";
  return {
    base: web ? "/app/" : "/",
    plugins: [react(), omegastarDevProxy(url, key)],
    clearScreen: false,
    server: {
      fs: { allow: [".."] },
      proxy: {
        "/os-api": {
          target: url,
          changeOrigin: true,
          rewrite: (p: string) => p.replace(/^\/os-api/, "/api/v1"),
          configure: (proxy: { on(ev: "proxyReq", fn: (req: { getHeader(n: string): unknown; setHeader(n: string, v: string): void }) => void): void }) =>
            proxy.on("proxyReq", (req) => {
              if (key && !req.getHeader("authorization")) req.setHeader("Authorization", `Bearer ${key}`);
            }),
        },
      },
    },
    envPrefix: ["VITE_", "TAURI_ENV_"],
    build: { target: "es2022", outDir: web ? "dist-web" : "dist", sourcemap: true, chunkSizeWarningLimit: 4000 },
    optimizeDeps: { entries: ["index.html"], exclude: ["occt-import-js"] },
    test: { environment: "jsdom" },
  };
}) as never;
