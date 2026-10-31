// Every call the admin portal makes: `/platform/admin/*` plus the overlay, grant, plugin and preview routes it
// edits through (CONTRACT §3), all through ../api's transport (so the dev harness can answer them from memory).
import type { Method } from "../../omega/connect";
import { platformCall } from "../api";
import type { Layout, LayoutInputs, LayoutOp } from "../layout/types";
import type { Grant, Overlay, OverlayOpsResult, OverlayPut, OverlayRevision, PluginDetail, PluginPatch, PluginSummary, Role } from "../types";
import type { AdminAudience, Directory, HistoryItem, SyncResult } from "./types";

const enc = encodeURIComponent;
const call = <T>(method: Method, path: string, body?: unknown) => platformCall<T>(method, path, body);
const get = <T>(path: string) => call<T>("GET", path);

// ---------- /platform/admin/* (super admins only) ----------

export const audiences = () => get<{ audiences: AdminAudience[] }>("/admin/audiences").then((r) => r.audiences);
export const ensureDepartment = (name: string) => call<AdminAudience>("PUT", `/admin/audiences/department/${enc(name)}`, {});
export const ensurePerson = (email: string) => call<AdminAudience>("PUT", `/admin/audiences/person/${enc(email)}`, {});
export const directory = () => get<Directory>("/admin/directory");
export const syncDirectory = () => call<SyncResult>("POST", "/admin/directory/sync", {});

export function history(limit = 50, before?: number): Promise<HistoryItem[]> {
  const q = new URLSearchParams({ limit: String(limit), ...(before === undefined ? {} : { before: String(before) }) });
  return get<{ items: HistoryItem[] }>(`/admin/history?${q}`).then((r) => r.items);
}

// ---------- the routes it edits through ----------

export const overlay = (slug: string) => get<Overlay>(`/overlays/${enc(slug)}`);
// PUT and revert answer `{overlay, revision}` (the server's `Written`), like POST …/ops: callers get the overlay.
export const putOverlay = (slug: string, body: OverlayPut) => call<OverlayOpsResult>("PUT", `/overlays/${enc(slug)}`, body).then((r) => r.overlay);
export const appendOps = (slug: string, ops: LayoutOp[], note?: string) => call<OverlayOpsResult>("POST", `/overlays/${enc(slug)}/ops`, { ops, note });
export const revisions = (slug: string) => get<OverlayRevision[]>(`/overlays/${enc(slug)}/revisions`);
export const revert = (slug: string, revision: number) => call<OverlayOpsResult>("POST", `/overlays/${enc(slug)}/revert`, { revision }).then((r) => r.overlay);

export const grants = () => get<Grant[]>("/grants");
export const grant = (email: string, role: Role) => call<Grant>("PUT", `/grants/${enc(email)}/${role}`, {});
export const revoke = (email: string, role: Role) => call<void>("DELETE", `/grants/${enc(email)}/${role}`);

export const plugins = () => get<PluginSummary[]>("/plugins?all=1");
export const plugin = (id: string) => get<PluginDetail>(`/plugins/${enc(id)}`);
export const patchPlugin = (id: string, patch: PluginPatch) => call<PluginDetail>("PATCH", `/plugins/${enc(id)}`, patch);

export const myInputs = () => get<LayoutInputs>("/layout");
export const resolvedAs = (email: string) => get<Layout>(`/layout/resolved?as=${enc(email)}`);
