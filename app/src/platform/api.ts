// Typed fetchers for every `/api/v1/platform/*` route (CONTRACT §1, §3.5, §4.4–4.6, §5.5, §8), through
// connect.ts (Rust on desktop, same origin on the web, the dev proxy in dev). Failures reject with a ConnectError.
import { request, type Method } from "../omega/connect";
import type { Layout, LayoutInputs, LayoutOp } from "./layout/types";
import type {
  ApiDetail,
  ApiRevision,
  ApiSpec,
  ApiSummary,
  ApiValidation,
  BundleIndex,
  Grant,
  LayoutValidation,
  Overlay,
  OverlayOpsResult,
  OverlayPut,
  OverlayRevision,
  PlatformMe,
  PlatformSettings,
  PluginDetail,
  PluginIngestResult,
  PluginMetaPut,
  PluginPatch,
  PluginSummary,
  Role,
  SchemaName,
  Source,
  TryResult,
} from "./types";

const BASE = "/api/v1/platform";
const enc = encodeURIComponent;

/** Answers one platform call: `path` is the whole `/api/v1/platform/…` path; resolves with the body. */
export type PlatformTransport = (method: Method, path: string, body?: unknown) => Promise<unknown>;
let transport: PlatformTransport | null = null;

/** The admin portal's dev harness answers platform calls from memory; null puts the server back. */
export function setPlatformTransport(t: PlatformTransport | null): void {
  transport = t;
}

/** One `/api/v1/platform/*` call (`path` after the prefix), through the transport in use. */
export async function platformCall<T>(method: Method, path: string, body?: unknown): Promise<T> {
  if (transport) return (await transport(method, `${BASE}${path}`, body)) as T;
  return (await request("omegastar", method, `${BASE}${path}`, body)).body as T;
}
const call = platformCall;

const get = <T>(path: string) => call<T>("GET", path);
const qs = (q: Record<string, string | undefined>) => {
  const text = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => e[1] !== undefined)).toString();
  return text ? `?${text}` : "";
};

// ---------- §1: tiers and grants ----------

export const me = () => get<PlatformMe>("/me");
export const listGrants = () => get<Grant[]>("/grants");
export const putGrant = (email: string, role: Role) => call<Grant>("PUT", `/grants/${enc(email)}/${role}`, {});
export const deleteGrant = (email: string, role: Role) => call<void>("DELETE", `/grants/${enc(email)}/${role}`);

// ---------- §3.5: layout and overlays ----------

export const layoutInputs = () => get<LayoutInputs>("/layout");
export const layoutResolved = (as?: string) => get<Layout>(`/layout/resolved${qs({ as })}`);
export const layoutBase = () => get<Layout>("/layout/base");
export const validateLayout = (ops: LayoutOp[]) => call<LayoutValidation>("POST", "/layout/validate", { ops });

export const listOverlays = () => get<Overlay[]>("/overlays");
export const getOverlay = (slug: string) => get<Overlay>(`/overlays/${enc(slug)}`);
export const putOverlay = (slug: string, body: OverlayPut) => call<OverlayOpsResult>("PUT", `/overlays/${enc(slug)}`, body);
export const appendOverlayOps = (slug: string, ops: LayoutOp[], note?: string) =>
  call<OverlayOpsResult>("POST", `/overlays/${enc(slug)}/ops`, { ops, note });
export const revertOverlay = (slug: string, revision: number) =>
  call<OverlayOpsResult>("POST", `/overlays/${enc(slug)}/revert`, { revision });
export const overlayRevisions = (slug: string) => get<OverlayRevision[]>(`/overlays/${enc(slug)}/revisions`);
export const deleteOverlay = (slug: string) => call<void>("DELETE", `/overlays/${enc(slug)}`);

/** `/me/layout` writes answer with the caller's layout, not an overlay; this reads their person overlay out of it. */
interface MyLayoutReply {
  layout: Layout;
  inputs: LayoutInputs;
  revision: string;
}
const mine = (r: MyLayoutReply): OverlayOpsResult => {
  const own = r.inputs.overlays.find((o) => o.scope === "person");
  return { overlay: { ...own, slug: own?.slug ?? "" } as unknown as Overlay, revision: r.revision };
};
export const putMyLayout = (ops: LayoutOp[], note?: string) => call<MyLayoutReply>("PUT", "/me/layout", { ops, note }).then(mine);
export const appendMyLayoutOps = (ops: LayoutOp[], note?: string) =>
  call<MyLayoutReply>("POST", "/me/layout/ops", { ops, note }).then(mine);
export const resetMyLayout = () => call<void>("DELETE", "/me/layout");

// ---------- §4: config APIs, sources, settings, schemas ----------

export const listApis = () => get<ApiSummary[]>("/apis");
export const getApi = (slug: string) => get<ApiDetail>(`/apis/${enc(slug)}`);
export const putApi = (slug: string, spec: ApiSpec, note?: string) => call<ApiDetail>("PUT", `/apis/${enc(slug)}`, { spec, note });
export const validateApi = (spec: ApiSpec) => call<ApiValidation>("POST", "/apis/validate", { spec });
export const tryEndpoint = (slug: string, name: string, args: { params?: Record<string, unknown>; body?: unknown; method?: Method } = {}) =>
  call<TryResult>("POST", `/apis/${enc(slug)}/try/${enc(name)}`, args);
export const revertApi = (slug: string, revision: number) => call<ApiDetail>("POST", `/apis/${enc(slug)}/revert`, { revision });
export const apiRevisions = (slug: string) => get<ApiRevision[]>(`/apis/${enc(slug)}/revisions`);
export const archiveApi = (slug: string) => call<void>("DELETE", `/apis/${enc(slug)}`);
export const mintProxySecret = (slug: string) => call<{ secret: string }>("POST", `/apis/${enc(slug)}/proxy-secret`, {});
export const apiOpenapi = (slug: string) => get<Record<string, unknown>>(`/apis/${enc(slug)}/openapi.json`);
export const apiTypes = (slug: string) => get<string>(`/apis/${enc(slug)}/types.ts`);
export const apiDocs = (slug: string) => get<string>(`/apis/${enc(slug)}/docs.md`);

export const listSources = () => get<Source[]>("/sources");
export const getSettings = () => get<PlatformSettings>("/settings");
export const patchSettings = (patch: Partial<PlatformSettings>) => call<PlatformSettings>("PATCH", "/settings", patch);
export const getSchema = (name: SchemaName) => get<Record<string, unknown>>(`/schemas/${name}.json`);
export const llmsTxt = () => get<string>("/llms.txt");

// ---------- §5.5: plugins ----------

export const listPlugins = (all = false) => get<PluginSummary[]>(`/plugins${all ? "?all=1" : ""}`);
export const getPlugin = (id: string) => get<PluginDetail>(`/plugins/${enc(id)}`);
export const putPlugin = (id: string, meta: PluginMetaPut) => call<PluginDetail>("PUT", `/plugins/${enc(id)}`, meta);
export const patchPlugin = (id: string, patch: PluginPatch) => call<PluginDetail>("PATCH", `/plugins/${enc(id)}`, patch);
/** The `url` ingest source (uploads of bytes go through the CLI, not this transport). */
export const addPluginVersionFromUrl = (id: string, url: string, makeCurrent = false) =>
  call<PluginIngestResult>("POST", `/plugins/${enc(id)}/versions${makeCurrent ? "?make_current=1" : ""}`, { url });
export const yankPluginVersion = (id: string, version: string) => call<PluginDetail>("POST", `/plugins/${enc(id)}/versions/${enc(version)}/yank`, {});
export const deletePlugin = (id: string) => call<void>("DELETE", `/plugins/${enc(id)}`);
export const installPlugin = (id: string) => call<PluginSummary>("POST", `/plugins/${enc(id)}/install`, {});
export const updatePlugin = (id: string) => call<PluginSummary>("POST", `/plugins/${enc(id)}/update`, {});
export const dismissPlugin = (id: string) => call<PluginSummary>("POST", `/plugins/${enc(id)}/dismiss`, {});
export const uninstallPlugin = (id: string) => call<void>("DELETE", `/plugins/${enc(id)}/install`);
export const pluginBundle = (id: string, digest: string) => get<BundleIndex>(`/plugins/${enc(id)}/bundle/${enc(digest)}`);

/** A bundle file's path under `/api/v1` (the web entry; desktop swaps in its verified cache URL). */
export const pluginFilePath = (id: string, digest: string, path: string) =>
  `${BASE}/plugins/${enc(id)}/files/${enc(digest)}/${path.split("/").map(enc).join("/")}`;
