// The Vite preset (CONTRACT §7.3): reads omegastar-plugin.json, configures the Module Federation remote with the
// host singletons, emits the manifest into dist/, and serves it from the dev server for "Load from URL".
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin, PluginOption, ViteDevServer } from "vite";
import { MANIFEST_FILE } from "./bundle";
import { formatProblems, validateManifest, type PluginManifest } from "./manifest";
import { isValidRange } from "./semver";
import { pluginShared, type SharedRanges } from "./shared";

export interface OmegastarPluginOptions {
  /** Path to the manifest, relative to `root`. Default `omegastar-plugin.json`. */
  manifest?: string;
  /** Dev server port the plugin serves on (`omegastar-plugin dev`). Default 5173. */
  port?: number;
  /** Project root. Default `process.cwd()`. */
  root?: string;
  /** Source file per expose key when it is not `src/<Name>.tsx` (e.g. `{"./Page": "./src/pages/Main.tsx"}`). */
  exposes?: Record<string, string>;
}

export const DEFAULT_PORT = 5173;
const SOURCE_EXTS = [".tsx", ".ts", ".jsx", ".js"];

export function loadManifest(root: string, file = MANIFEST_FILE): { manifest: PluginManifest; text: string; path: string } {
  const path = resolve(root, file);
  if (!existsSync(path)) throw new Error(`omegastar-plugin: no ${file} in ${root}`);
  const text = readFileSync(path, "utf8");
  const manifest = JSON.parse(text) as PluginManifest;
  const { errors } = validateManifest(manifest);
  if (errors.length) throw new Error(`omegastar-plugin: ${file} is invalid:\n${formatProblems(errors)}`);
  return { manifest, text, path };
}

function exposeSource(root: string, key: string, given?: string): string {
  if (given) return given;
  const base = `./src/${key.slice(2)}`;
  const ext = SOURCE_EXTS.find((e) => existsSync(join(root, base + e)));
  if (!ext) throw new Error(`omegastar-plugin: expose ${key} has no ${base}.tsx; pass omegastarPlugin({ exposes: { "${key}": "./src/…" } })`);
  return base + ext;
}

function ownRange(root: string, name: string, fallback: string): string {
  const path = join(root, "package.json");
  if (!existsSync(path)) return fallback;
  const pkg = JSON.parse(readFileSync(path, "utf8")) as Record<string, Record<string, string> | undefined>;
  const r = pkg.peerDependencies?.[name] ?? pkg.devDependencies?.[name] ?? pkg.dependencies?.[name];
  return r && isValidRange(r) ? r : fallback;
}

/** The `requiredVersion`s a plugin declares: package.json ranges, `host.sdk` for the SDK. */
export function sharedRanges(root: string, manifest: PluginManifest): SharedRanges {
  return { react: ownRange(root, "react", "^19.3.0"), sdk: manifest.host.sdk, ui: ownRange(root, "@exowatt/omegastar-ui", "^1.0.0") };
}

/** Federation options for the plugin (exported for tests and custom setups). */
export function federationOptions(root: string, manifest: PluginManifest, exposes: Record<string, string> = {}): Record<string, unknown> {
  return {
    name: manifest.remote.name,
    filename: manifest.remote.entry,
    manifest: true,
    exposes: Object.fromEntries(Object.keys(manifest.exposes).map((k) => [k, exposeSource(root, k, exposes[k])])),
    shared: pluginShared(sharedRanges(root, manifest)),
    dts: false,
    experiments: { externalRuntime: true },
  };
}

type Federation = (options: Record<string, unknown>) => Plugin[];
// Loaded by name so the app's typecheck (which includes this source) never needs this package's node_modules.
const MF_VITE = "@module-federation/vite";

async function federationPlugin(options: Record<string, unknown>): Promise<Plugin[]> {
  const mod = (await import(/* @vite-ignore */ MF_VITE)) as { federation: Federation };
  return mod.federation(options);
}

function serveManifest(server: ViteDevServer, path: string): void {
  server.middlewares.use((req, res, next) => {
    if ((req.url ?? "").split("?")[0] !== `/${MANIFEST_FILE}`) return next();
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", String(req.headers.origin ?? "*"));
    res.setHeader("Cache-Control", "no-store");
    res.end(readFileSync(path));
  });
}

// A plugin has no page of its own: without an index.html the only entry is the remoteEntry federation emits.
const noHtmlInput = (root = process.cwd()) => (existsSync(join(resolve(root), "index.html")) ? {} : { rollupOptions: { input: {} } });

function configPlugin(manifestPath: string, remote: string, port: number): Plugin {
  return {
    name: "omegastar-plugin",
    config: (c) => ({
      base: "./",
      build: { target: "es2022", outDir: "dist", emptyOutDir: true, sourcemap: true, ...noHtmlInput(c.root) },
      server: { port, strictPort: true, origin: `http://localhost:${port}`, cors: true },
      css: { modules: { generateScopedName: `${remote}-[local]-[hash:base64:5]` } },
    }),
    configureServer: (server) => serveManifest(server, manifestPath),
    generateBundle() {
      this.emitFile({ type: "asset", fileName: MANIFEST_FILE, source: readFileSync(manifestPath, "utf8") });
    },
  };
}

/** The preset: `plugins: [react(), omegastarPlugin()]`. Under Vitest it skips federation so tests import normally. */
export function omegastarPlugin(opts: OmegastarPluginOptions = {}): PluginOption[] {
  const root = resolve(opts.root ?? process.cwd());
  const { manifest, path } = loadManifest(root, opts.manifest);
  const port = opts.port ?? (Number(process.env.OMEGASTAR_PLUGIN_PORT) || DEFAULT_PORT);
  const base = configPlugin(path, manifest.remote.name, port);
  if (process.env.VITEST) return [base];
  return [base, federationPlugin(federationOptions(root, manifest, opts.exposes))];
}
