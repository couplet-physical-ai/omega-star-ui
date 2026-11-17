// What only the production web build (`vite build --mode web`, served at /app/) adds: its release id and
// /app/release.json (the "new version · Reload" check), /app/manifest.webmanifest (linked from index.html with the
// SSO cookie) and /app/sw.js (src/shell/offline/sw.ts, built on its own as a classic script with the build id and
// the shell's files baked in). The desktop build and the dev server get none of it.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";
import { version } from "./package.json";

/** Exowatt dark ground (styles/app.css --bg, dark: the primary look) and the light one. */
const DARK = "#07080a";
const LIGHT = "#f2f2f2";

export function webManifest() {
  return {
    name: "Omega Star",
    short_name: "Omega Star",
    description: "The ExoDyne workspace.",
    id: "/app/",
    start_url: "/app/",
    scope: "/app/",
    display: "standalone",
    background_color: DARK,
    theme_color: DARK,
    icons: [
      { src: "/app/brand/mark-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app/brand/mark-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}

/** The manifest needs the session cookie: everything under /app/ is behind the SSO. */
export const offlineHead = () => [
  { tag: "link", attrs: { rel: "manifest", href: "/app/manifest.webmanifest", crossorigin: "use-credentials" }, injectTo: "head" as const },
  { tag: "link", attrs: { rel: "apple-touch-icon", href: "/app/brand/mark-192.png" }, injectTo: "head" as const },
  { tag: "meta", attrs: { name: "theme-color", media: "(prefers-color-scheme: dark)", content: DARK }, injectTo: "head" as const },
  { tag: "meta", attrs: { name: "theme-color", media: "(prefers-color-scheme: light)", content: LIGHT }, injectTo: "head" as const },
];

/** The shell's own files, as the built index.html names them (scripts, styles, fonts, icons), plus the page. */
export function shellFiles(html: string): string[] {
  const out = new Set(["/app/"]);
  for (const m of html.matchAll(/(?:src|href)="(\/app\/[^"?#]+)"|url\((\/app\/[^)?#]+)\)/g)) out.add(m[1] ?? m[2]);
  return [...out];
}

/** sw.js for build `id`: an IIFE, so every browser can run it as a classic worker. */
async function buildWorker(id: string, precache: string[], outDir: string) {
  await build({
    configFile: false,
    logLevel: "warn",
    publicDir: false,
    define: { __OMEGA_RELEASE__: JSON.stringify(id), __OMEGA_PRECACHE__: JSON.stringify(precache) },
    build: {
      outDir,
      emptyOutDir: false,
      sourcemap: false,
      target: "es2022",
      lib: { entry: fileURLToPath(new URL("./src/shell/offline/sw.ts", import.meta.url)), formats: ["iife"], name: "omegaStarWorker", fileName: () => "sw.js" },
    },
  });
}

function webOffline(id: string, outDir: string): Plugin {
  let precache: string[] = [];
  return {
    name: "omega-web-offline",
    apply: "build",
    enforce: "post",
    transformIndexHtml: () => offlineHead(),
    generateBundle(_options, bundle) {
      const html = bundle["index.html"];
      precache = html?.type === "asset" ? shellFiles(String(html.source)) : ["/app/"];
      this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: `${JSON.stringify(webManifest(), null, 2)}\n` });
    },
    closeBundle: () => buildWorker(id, precache, outDir),
  };
}

const git = (...args: string[]): string | null => {
  try {
    return execFileSync("git", args, { encoding: "utf8", timeout: 5000 }).trim() || null;
  } catch {
    return null;
  }
};

/** What a web build is: its Reload id, commit and app version (Settings › About shows them). */
export interface WebRelease {
  id: string;
  sha: string | null;
  committedAt: string | null;
  version: string;
}

// The id (OMEGA_RELEASE_ID, else commit + build time) is baked in and written to dist-web/release.json: open
// tabs compare the two and offer Reload (src/shell/updates/release.ts). Deploys pass the client tree's hash.
function release(env: Record<string, string | undefined>): WebRelease {
  const sha = env.OMEGA_RELEASE_SHA || git("rev-parse", "HEAD");
  const committedAt = env.OMEGA_RELEASE_TIME || git("log", "-1", "--format=%cI");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const id = env.OMEGA_RELEASE_ID || `${sha?.slice(0, 12) ?? "local"}-${stamp}`;
  return { id, sha, committedAt, version };
}

const webRelease = (r: WebRelease): Plugin => ({
  name: "omega-web-release",
  apply: "build",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "release.json", source: `${JSON.stringify(r)}\n` });
  },
});

/** What only `vite build --mode web` adds: the release id, release.json, the manifest and the worker. */
export function webBuild(mode: string, command: string, env: Record<string, string | undefined>, outDir: string) {
  const r = mode === "web" && command === "build" ? release(env) : null;
  return { release: r, plugins: r ? [webRelease(r), webOffline(r.id, outDir)] : [] };
}
