// The omegastar-plugin commands. Each returns an exit code; output goes to stdout, problems to stderr.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { InlineConfig, ViteDevServer } from "vite";
import { formatProblems } from "../manifest";
import { DEFAULT_PORT } from "../preset";
import { apiSpecs, packProject, readManifest, validateProject, type Packed, type Report } from "../project";
import { parseHostShared } from "../shared";
import { flag, type Args } from "./args";
import { client, readKey, serverUrl, type Client } from "./http";

type ProjectVite = { build(c: InlineConfig): Promise<unknown>; createServer(c: InlineConfig): Promise<ViteDevServer> };

/** The plugin project's own Vite (so the preset and the CLI never run against a second copy). */
export async function projectVite(root: string): Promise<ProjectVite> {
  const path = createRequire(join(root, "package.json")).resolve("vite");
  return (await import(pathToFileURL(path).href)) as ProjectVite;
}

export const rootOf = (a: Args): string => flag(a, "root") ?? process.cwd();

export function devLinks(port: number, server: string): { url: string; desktop: string; web: string } {
  const url = `http://localhost:${port}/omegastar-plugin.json`;
  const enc = encodeURIComponent(url);
  return { url, desktop: `omegastar://plugin-dev?url=${enc}`, web: `${server}/app/?plugin-dev=${enc}` };
}

export async function dev(a: Args): Promise<number> {
  const root = rootOf(a);
  const port = Number(flag(a, "port") ?? process.env.OMEGASTAR_PLUGIN_PORT ?? DEFAULT_PORT);
  process.env.OMEGASTAR_PLUGIN_PORT = String(port);
  const vite = await projectVite(root);
  const server = await vite.createServer({ root, server: { port } });
  await server.listen();
  const m = readManifest(root);
  const links = devLinks(port, serverUrl(flag(a, "server")));
  console.log(`\n${m.name} ${m.version} (dev) — in Omega Star: Settings › Plugins › Developer › Load from URL\n`);
  console.log(`  Load from URL  ${links.url}\n  Desktop link   ${links.desktop}\n  Web link       ${links.web}\n`);
  await new Promise<void>((done) => {
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => void server.close().then(done));
  });
  return 0;
}

function printReport(errors: { path: string; message: string }[], warnings: { path: string; message: string }[]): void {
  if (warnings.length) console.warn(`warnings:\n${formatProblems(warnings)}`);
  if (errors.length) console.error(`errors:\n${formatProblems(errors)}`);
}

type Schema = { $defs?: { SpaceIcon?: { enum?: string[] } } };

/**
 * `--remote`: the server checks too. Its plugin-manifest schema names the icons a space may use, and
 * `POST /platform/apis/validate` runs each apis/*.json through the server's own rules (nothing is saved).
 */
export async function remoteReport(root: string, host: Readonly<Record<string, string>>, c: Pick<Client, "json">): Promise<Report> {
  const schema = await c.json<Schema>("GET", "/platform/schemas/plugin-manifest.json");
  const r = validateProject(root, host, undefined, { icons: schema.$defs?.SpaceIcon?.enum });
  for (const a of apiSpecs(root)) {
    const out = await c.json<{ errors: { path: string; hint: string }[]; warnings: { path: string; hint: string }[] }>("POST", "/platform/apis/validate", { spec: a.spec });
    r.errors.push(...out.errors.map((e) => ({ path: `${a.file}: ${e.path || "(root)"}`, message: e.hint })));
    r.warnings.push(...out.warnings.map((e) => ({ path: `${a.file}: ${e.path || "(root)"}`, message: e.hint })));
  }
  return r;
}

export async function validate(a: Args): Promise<number> {
  const root = rootOf(a);
  const host = parseHostShared(flag(a, "host-shared"));
  const r = a.flags.remote ? await remoteReport(root, host, client(serverUrl(flag(a, "server")), readKey())) : validateProject(root, host);
  printReport(r.errors, r.warnings);
  if (!r.errors.length) console.log(`valid: ${readManifest(root).id}${a.flags.remote ? " (checked by the server too)" : ""}`);
  return r.errors.length ? 1 : 0;
}

export async function build(a: Args): Promise<number> {
  const root = rootOf(a);
  const vite = await projectVite(root);
  await vite.build({ root });
  return validate(a);
}

export function packChecked(a: Args): Packed | null {
  const r = validateProject(rootOf(a), parseHostShared(flag(a, "host-shared")));
  printReport(r.errors, r.warnings);
  return r.errors.length ? null : packProject(rootOf(a));
}

export function pack(a: Args): number {
  const p = packChecked(a);
  if (!p) return 1;
  if (a.flags.json) console.log(JSON.stringify({ zip: p.zipPath, digest: p.digest, files: p.files, size: p.size }));
  else console.log(`${p.zipPath}\n  ${p.files} files, ${p.size} bytes\n  digest ${p.digest}`);
  return 0;
}

export async function types(a: Args, c: { text(path: string): Promise<string>; server: string }): Promise<number> {
  const root = rootOf(a);
  const slugs = a.rest.length ? a.rest : (readManifest(root).apis ?? []);
  if (!slugs.length) return console.error('types: no API slugs (list them in the manifest\'s "apis" or pass them)'), 1;
  mkdirSync(join(root, "src", "generated"), { recursive: true });
  for (const slug of slugs) {
    const ts = await c.text(`/platform/apis/${encodeURIComponent(slug)}/types.ts`);
    const out = join(root, "src", "generated", `${slug}.ts`);
    writeFileSync(out, `// Generated by \`omegastar-plugin types\` from ${c.server}. Do not edit; rerun it instead.\n${ts}`);
    console.log(`wrote ${out}`);
  }
  return 0;
}
