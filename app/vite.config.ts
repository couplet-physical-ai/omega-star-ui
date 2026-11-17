import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { federation } from "@module-federation/vite";
import { devProxy } from "./devProxy";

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

// `npm run dev:tailnet` (`--mode tailnet`): the live UI for an installed app on another machine
// (`--dev-url`, src-tauri/src/dev_ui.rs). Listens on this machine's Tailscale IPv4 only
// (OMEGA_DEV_HOST overrides `tailscale ip -4`; port 5288 or OMEGA_DEV_PORT) and points the
// hot-reload WebSocket there: the app loads the page through its own omegadev:// scheme.
function tailnetHost(env: Record<string, string | undefined>): string {
  if (env.OMEGA_DEV_HOST) return env.OMEGA_DEV_HOST;
  try {
    const ip = execFileSync("tailscale", ["ip", "-4"], { encoding: "utf8" }).trim().split(/\s+/)[0];
    if (ip) return ip;
  } catch {
    /* no tailscale CLI: say so below */
  }
  throw new Error("dev:tailnet needs this machine's Tailscale IP: install/up tailscale or set OMEGA_DEV_HOST");
}

// The host consumes the platform packages from source (CONTRACT §7), so there is one copy at runtime.
const pkg = (rel: string) => fileURLToPath(new URL(`../packages/${rel}`, import.meta.url));
const PACKAGE_ALIASES = [
  { find: /^lucide-react$/, replacement: fileURLToPath(new URL("./node_modules/lucide-react/dist/esm/lucide-react.mjs", import.meta.url)) },
  { find: /^@exowatt\/omegastar-sdk\/testing$/, replacement: pkg("omegastar-sdk/src/testing.ts") },
  { find: /^@exowatt\/omegastar-sdk$/, replacement: pkg("omegastar-sdk/src/index.ts") },
  { find: /^@exowatt\/omegastar-ui\/styles\.css$/, replacement: pkg("omegastar-ui/src/styles.css") },
  { find: /^@exowatt\/omegastar-ui$/, replacement: pkg("omegastar-ui/src/index.ts") },
];

// Module Federation host (CONTRACT §5.6): no build-time remotes (plugins register at runtime), and the
// singletons every plugin takes from us. Never share react/jsx-dev-runtime (dev and prod hosts differ).
const version = (rel: string) => (JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8")) as { version: string }).version;
const REACT = version("./node_modules/react/package.json");
const SDK = version("../packages/omegastar-sdk/package.json");
const UI = version("../packages/omegastar-ui/package.json");
const single = (v: string) => ({ singleton: true, version: v, requiredVersion: `^${v}` });
const HOST_SHARED = {
  react: single(REACT),
  "react/jsx-runtime": single(REACT),
  "react-dom": single(REACT),
  "react-dom/client": single(REACT),
  "@exowatt/omegastar-sdk": single(SDK),
  "@exowatt/omegastar-ui": single(UI),
};
// Not shared: `@exowatt/omegastar-sdk/testing` (Vitest only; its `act` import has no federated react export)
// and the UI's CSS subpaths (the host loads its own styles).

function pluginHost(): Plugin[] {
  return federation({
    name: "omegastar_host",
    remotes: {},
    shared: HOST_SHARED,
    dts: false,
    // runtime-core on globalThis, so plugins built with externalRuntime don't each ship a copy.
    experiments: { provideExternalRuntime: true },
  }) as Plugin[];
}

// Dev only: a DevTools hook that records renderers, so a dev plugin's own /@react-refresh runtime
// (injected later, platform/plugins/dev.ts) finds our react-dom and Fast Refresh works inside the host.
const pluginHmrHook = (): Plugin => ({
  name: "omega-plugin-hmr-hook",
  apply: "serve",
  transformIndexHtml: () => [
    {
      tag: "script",
      injectTo: "head-prepend",
      children:
        "window.__REACT_DEVTOOLS_GLOBAL_HOOK__??={renderers:new Map(),supportsFiber:true,inject(r){const id=this.renderers.size+1;this.renderers.set(id,r);return id},onScheduleFiberRoot(){},onCommitFiberRoot(){},onCommitFiberUnmount(){}};",
    },
  ],
});

const git = (...args: string[]): string | null => {
  try {
    return execFileSync("git", args, { encoding: "utf8", timeout: 5000 }).trim() || null;
  } catch {
    return null;
  }
};

/** What a web build is: its Reload id, commit and app version (Settings › About shows them). */
interface WebBuild {
  id: string;
  sha: string | null;
  committedAt: string | null;
  version: string;
}

// The id (OMEGA_RELEASE_ID, else commit + build time) is baked in and written to dist-web/release.json: open
// tabs compare the two and offer Reload (src/shell/updates/release.ts). Deploys pass the client tree's hash.
function webBuild(env: Record<string, string | undefined>): WebBuild {
  const sha = env.OMEGA_RELEASE_SHA || git("rev-parse", "HEAD");
  const committedAt = env.OMEGA_RELEASE_TIME || git("log", "-1", "--format=%cI");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const id = env.OMEGA_RELEASE_ID || `${sha?.slice(0, 12) ?? "local"}-${stamp}`;
  return { id, sha, committedAt, version: version("./package.json") };
}

const webRelease = (b: WebBuild): Plugin => ({
  name: "omega-web-release",
  apply: "build",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "release.json", source: `${JSON.stringify(b)}\n` });
  },
});

// Tauri serves the built files; `npm run dev` is what `tauri dev` points at. `--mode web` is the
// production web app the Omegastar server serves at /app/ (omega/platform.ts › isWebDeploy).
export default defineConfig(({ mode, command }) => {
  const web = mode === "web";
  const env = { ...loadEnv(mode, process.cwd(), "OMEGASTAR_"), ...process.env };
  const url = (env.OMEGASTAR_URL || "http://localhost:8080").replace(/\/+$/, "");
  const key = env.OMEGASTAR_DEV_KEY || "";
  const tailnet = mode === "tailnet" && command === "serve";
  const host = tailnet ? tailnetHost(env) : undefined;
  // The page's own URL is omegadev://localhost/ (no port), so the client is told the port too.
  const port = Number(env.OMEGA_DEV_PORT || 5288);
  const release = web && command === "build" ? webBuild(env) : null;
  return {
    base: web ? "/app/" : "/",
    define: release ? { __OMEGA_RELEASE__: JSON.stringify(release.id), __OMEGA_BUILD__: JSON.stringify(release) } : {},
    // devProxy is inert unless OMEGA_DEV_PROXY=1 (dev server only; see devProxy.ts and the README).
    plugins: [pluginHmrHook(), react(), ...pluginHost(), omegastarDevProxy(url, key), devProxy(), ...(release ? [webRelease(release)] : [])],
    clearScreen: false,
    // dedupe: the packages' sources sit outside this root, and must still get this app's React.
    resolve: { alias: PACKAGE_ALIASES, dedupe: ["react", "react-dom"] },
    server: {
      ...(tailnet ? { host, port, strictPort: true, ws: { host, clientPort: port, protocol: "ws" as const } } : {}),
      fs: { allow: [".."] },
      proxy: {
        "/os-api": {
          target: url,
          changeOrigin: true,
          rewrite: (p: string) => p.replace(/^\/os-api/, "/api/v1"),
          // WebSockets too (ChangeWatch's /os-api/changewatch/ws), with the same dev key.
          ws: true,
          configure: (proxy: { on(ev: "proxyReq" | "proxyReqWs", fn: (req: { getHeader(n: string): unknown; setHeader(n: string, v: string): void }) => void): void }) => {
            const auth = (req: { getHeader(n: string): unknown; setHeader(n: string, v: string): void }) => {
              if (key && !req.getHeader("authorization")) req.setHeader("Authorization", `Bearer ${key}`);
            };
            proxy.on("proxyReq", auth);
            proxy.on("proxyReqWs", auth);
          },
        },
      },
    },
    envPrefix: ["VITE_", "TAURI_ENV_"],
    build: {
      target: "es2022",
      outDir: web ? "dist-web" : "dist",
      sourcemap: true,
      chunkSizeWarningLimit: 4000,
      // The kit's flow + human modules stay one chunk: otherwise each new lazy chunk can re-split it file by file.
      rolldownOptions: { output: { codeSplitting: { groups: [{ name: "Page", test: /packages[\\/]omegastar-ui[\\/]src[\\/](flow|human)[\\/]/ }] } } },
    },
    optimizeDeps: { entries: ["index.html"], exclude: ["occt-import-js"] },
    test: { environment: "jsdom" },
  };
}) as never;
