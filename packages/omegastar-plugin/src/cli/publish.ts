// `publish` and `status`: the CONTRACT §5.5 plugin routes and §4.6 API routes, as the key's owner.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { packProject, apiSpecs, readManifest } from "../project";
import { flag, type Args } from "./args";
import { OmegastarHttpError, type Client } from "./http";
import { packChecked, rootOf } from "./commands";

interface Audience {
  everyone?: boolean;
  people?: string[];
  departments?: string[];
}
interface PluginDetail {
  id: string;
  name?: string;
  enabled?: boolean;
  audience?: Audience;
  install_mode?: string;
  current_version?: string | null;
  versions?: { version: string; digest: string; yanked?: boolean; created_at?: string }[];
}
interface VersionResult {
  version: string;
  digest: string;
  files: number;
  size: number;
  warnings?: unknown[];
}

const enc = encodeURIComponent;

export function flightList(text: string | undefined): string[] {
  const people = (text ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const bad = people.find((p) => !/^[^@\s]+@[^@\s]+$/.test(p));
  if (bad) throw new Error(`--flight: ${bad} is not an email`);
  return people;
}

async function putApi(c: Client, slug: string, spec: unknown, note: string): Promise<void> {
  const r = await c.json<{ revision?: number } | null>("PUT", `/platform/apis/${enc(slug)}`, { spec, note });
  const rev = r?.revision ? ` (revision ${r.revision})` : "";
  console.log(`api ${slug}: saved${rev}`);
}

async function putApis(a: Args, c: Client, note: string): Promise<void> {
  if (a.flags["no-apis"]) return;
  for (const api of apiSpecs(rootOf(a))) await putApi(c, api.slug, api.spec, note);
}

async function flight(c: Client, id: string, people: string[]): Promise<void> {
  const cur = await c.json<PluginDetail>("GET", `/platform/plugins/${enc(id)}`);
  const aud = cur.audience ?? {};
  const merged = [...new Set([...(aud.people ?? []), ...people])];
  const audience = { everyone: aud.everyone ?? false, people: merged, departments: aud.departments ?? [] };
  await c.json("PATCH", `/platform/plugins/${enc(id)}`, { enabled: true, audience });
  console.log(`flighted ${id} to ${merged.join(", ")}`);
}

async function upload(a: Args, c: Client, zipBytes: Uint8Array, id: string): Promise<VersionResult> {
  const q = a.flags.current ? "?make_current=1" : "";
  return c.upload<VersionResult>(`/platform/plugins/${enc(id)}/versions${q}`, zipBytes, "application/zip");
}

/** Upserts the plugin's metadata and APIs, uploads dist/ as a version, then optionally makes it current and flights it. */
export async function publish(a: Args, c: Client): Promise<number> {
  const people = flightList(flag(a, "flight"));
  const p = packChecked(a);
  if (!p) return 1;
  const m = readManifest(rootOf(a));
  console.log(`publishing ${m.id}@${m.version} to ${c.server} (digest ${p.digest})`);
  await c.json("PUT", `/platform/plugins/${enc(m.id)}`, { name: m.name, description: m.description, icon: m.icon });
  await putApis(a, c, flag(a, "note") ?? `published with ${m.id}@${m.version}`);
  const v = await uploadOrExplain(a, c, p.zipBytes, m.id, m.version);
  if (v.digest !== p.digest) throw new Error(`Omegastar computed digest ${v.digest}, this pack computed ${p.digest}: report this as a bug`);
  console.log(`version ${v.version}: ${v.files} files, ${v.size} bytes${a.flags.current ? ", now current" : ""}`);
  for (const w of v.warnings ?? []) console.warn(`  warning: ${typeof w === "string" ? w : JSON.stringify(w)}`);
  if (people.length) await flight(c, m.id, people);
  return 0;
}

async function uploadOrExplain(a: Args, c: Client, bytes: Uint8Array, id: string, version: string): Promise<VersionResult> {
  try {
    return await upload(a, c, bytes, id);
  } catch (e) {
    if (e instanceof OmegastarHttpError && e.status === 409) throw new Error(`${id}@${version} is already published with different bytes: bump "version" in omegastar-plugin.json and rebuild`);
    throw e;
  }
}

function localDigest(root: string): string | null {
  return existsSync(join(root, "dist", "omegastar-plugin.json")) ? packProject(root, join(root, "dist"), false).digest : null;
}

/** What Omegastar has for this plugin, and whether the local build is already published. */
export async function status(a: Args, c: Client): Promise<number> {
  const root = rootOf(a);
  const m = readManifest(root);
  const d = await c.json<PluginDetail>("GET", `/platform/plugins/${enc(m.id)}`).catch((e: unknown) => {
    if (e instanceof OmegastarHttpError && e.status === 404) return null;
    throw e;
  });
  if (!d) return console.log(`${m.id} is not on ${c.server} yet: omegastar-plugin publish`), 1;
  const local = localDigest(root);
  const aud = d.audience ?? {};
  console.log(`${d.id} on ${c.server}\n  enabled ${d.enabled ?? "?"} · install ${d.install_mode ?? "?"} · current ${d.current_version ?? "none"}`);
  console.log(`  audience: ${aud.everyone ? "everyone" : [...(aud.people ?? []), ...(aud.departments ?? []).map((x) => `dept:${x}`)].join(", ") || "owner only"}`);
  for (const v of d.versions ?? []) console.log(`  ${v.version}  ${v.digest.slice(0, 12)}${v.yanked ? "  yanked" : ""}${v.digest === local ? "  = local build" : ""}`);
  if (local && !(d.versions ?? []).some((v) => v.digest === local)) console.log(`  local build ${m.version} (${local.slice(0, 12)}) is not published`);
  return 0;
}
