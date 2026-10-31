// Wire shapes of the platform routes (CONTRACT §1, §2, §4, §5) other than the layout's own
// (./layout/types.ts). Field names are the server's.
import type { Layout, LayoutOp, LayoutWarning, OverlayScope, PluginStatus } from "./layout/types";

// ---------- §1–2: tiers and audiences ----------

export type Role = "admin" | "author";

export interface PlatformMe {
  person: { id: string; email: string; name: string };
  roles: Role[];
  admin: boolean;
  /** In OMEGASTAR_PLATFORM_ADMINS (admin portal §1); absent from servers before 0.7.0. */
  super_admin?: boolean;
  can: {
    edit_org_layout: boolean; publish_api: boolean; publish_plugin: boolean; flight_everyone: boolean; manage_grants: boolean;
    admin_portal?: boolean;
  };
}

export interface Grant {
  person_id: string;
  email: string;
  role: Role;
  granted_by: string | null;
  created_at: string;
}

export interface Audience {
  everyone: boolean;
  people: string[];
  departments: string[];
}

/** Omegastar's error body (`{"error":{code,message,hint}}`). */
export interface PlatformErrorBody {
  error: { code: "not_verified" | "forbidden" | "not_found" | "conflict" | "invalid_spec" | "invalid_input" | (string & {}); message: string; hint?: string };
}

// ---------- §3.4–3.5: overlays ----------

export interface Overlay {
  id: string;
  slug: string;
  name: string;
  scope: OverlayScope;
  person_id: string | null;
  audience: Audience;
  priority: number;
  enabled: boolean;
  /** Admin visibility sticks: the person's own overlay can't show what this hid (admin portal §2). */
  locked?: boolean;
  ops: LayoutOp[];
  revision: number;
  owner_person_id: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
  revisions?: number;
}

export interface OverlayRevision {
  revision: number;
  ops: LayoutOp[];
  actor_person_id: string | null;
  actor_agent_id: string | null;
  note: string | null;
  created_at: string;
}

export interface OverlayPut {
  name: string;
  scope: OverlayScope;
  audience?: Audience;
  priority?: number;
  enabled?: boolean;
  locked?: boolean;
  ops: LayoutOp[];
  note?: string;
}

/** `POST …/ops`: the overlay after the append, and the caller's new resolved revision. */
export interface OverlayOpsResult {
  overlay: Overlay;
  revision: string;
}

export interface ValidationError {
  index?: number;
  path: string;
  code: string;
  message: string;
  hint?: string;
}

export interface LayoutValidation {
  ok: boolean;
  errors: ValidationError[];
  resolved_preview: Layout;
  warnings: LayoutWarning[];
}

// ---------- §4: config APIs ----------

export type FieldType =
  | "string" | "text" | "integer" | "number" | "boolean" | "date" | "datetime"
  | "enum" | "ref" | "person" | "blob" | "json" | "array" | "object";

export interface FieldSchema {
  type: FieldType;
  title?: string;
  description?: string;
  required?: boolean;
  default?: unknown;
  example?: unknown;
  max?: number;
  min?: number;
  pattern?: string;
  values?: string[];
  to?: string;
  items?: FieldSchema;
  fields?: Record<string, FieldSchema>;
}

export interface ApiAccess {
  read?: Audience | { everyone: true };
  write?: Audience | { everyone: true };
}

export interface ApiCollection {
  title?: string;
  description?: string;
  fields: Record<string, FieldSchema>;
  filters?: string[];
  search?: string[];
  title_field?: string;
}

export type QueryOp = "eq" | "ne" | "lt" | "lte" | "gt" | "gte" | "in" | "contains" | "starts_with" | "is_null" | "not_null" | "between";

export interface QuerySpec {
  from: string;
  join?: { rel: string; as?: string; type?: "left" | "inner" }[];
  select?: (string | { field: string; as?: string })[];
  where?: { field: string; op: QueryOp; value?: unknown; param?: string }[];
  any?: { field: string; op: QueryOp; value?: unknown; param?: string }[];
  group_by?: string[];
  aggregate?: { fn: "count" | "sum" | "min" | "max" | "avg"; field?: string; as: string }[];
  order?: { field: string; dir?: "asc" | "desc" }[];
  limit?: { default?: number; max?: number };
}

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface EndpointBase {
  title?: string;
  description?: string;
  params?: Record<string, FieldSchema>;
  input?: Record<string, FieldSchema>;
  output?: Record<string, FieldSchema> | FieldSchema;
}

export type ApiEndpoint =
  | (EndpointBase & { kind: "query"; query: QuerySpec })
  | (EndpointBase & { kind: "connector"; connector: string; method?: HttpMethod; path: string; query?: Record<string, unknown>; body?: unknown; as?: "caller" | "service" })
  | (EndpointBase & { kind: "tool"; tool: string; method?: HttpMethod; args?: Record<string, unknown> })
  | (EndpointBase & { kind: "proxy"; method?: HttpMethod; url: string; timeout_ms?: number });

export type ApiStatus = "draft" | "live" | "archived";

export interface ApiSpec {
  schema: "omegastar-api/1";
  slug: string;
  title: string;
  description?: string;
  status: ApiStatus;
  access?: ApiAccess;
  collections?: Record<string, ApiCollection>;
  endpoints?: Record<string, ApiEndpoint>;
}

export interface ApiSummary {
  slug: string;
  title: string;
  description?: string;
  status: ApiStatus;
  owner: string;
  revision: number;
  collections: string[];
  endpoints: string[];
}

export interface ApiDetail {
  spec: ApiSpec;
  revision: number;
}

export interface ApiValidation {
  ok: boolean;
  errors: ValidationError[];
  warnings: ValidationError[];
  routes: { method: HttpMethod; path: string; name: string; kind: string }[];
  tools: string[];
}

export interface TryResult {
  status: number;
  ms: number;
  output: unknown;
  sql?: string;
  upstream?: unknown;
}

export interface ApiRevision {
  revision: number;
  spec: ApiSpec;
  actor_person_id: string | null;
  actor_agent_id: string | null;
  note: string | null;
  created_at: string;
}

export interface SourceColumn {
  name: string;
  type: string;
  nullable: boolean;
  description?: string;
}

export interface Source {
  kind: string;
  table: string;
  title: string;
  description?: string;
  columns: SourceColumn[];
  relations: { name: string; to: string; from_column: string; to_column: string; cardinality: "one" | "many" }[];
}

export interface PlatformSettings {
  connectors: { allowed: string[] };
  tools: { denied: string[] };
  proxy: { allowed_hosts: string[] };
  plugins?: { url_hosts?: string[]; host_shared?: Record<string, string> };
}

export type SchemaName = "layout" | "layout-ops" | "api" | "plugin-manifest";

// ---------- §5: plugins ----------

export type ExposeKind = "page" | "section" | "widget" | "command";

export interface PluginExpose {
  kind: ExposeKind;
}

/** A plugin's own space (CONTRACT §2.5): `space:<id>` in the sidebar and switcher, landing on `home`. */
export interface ContributedSpace {
  id: string;
  name: string;
  short?: string;
  purpose: string;
  icon: string;
  color: "orange" | "amber" | "green" | "blue" | "purple" | "pink" | "slate" | "red";
  /** A page id of the same plugin. */
  home: string;
  before?: string;
  after?: string;
  index?: number;
}

export interface PluginContributes {
  spaces?: ContributedSpace[];
  pages?: { id: string; title: string; icon?: string; component: string; sections?: unknown[] }[];
  nav?: { space?: string; page: string; label?: string; icon?: string; before?: string; after?: string; index?: number }[];
  sections?: { page: string; parent: string; id: string; component: string; title?: string; before?: string; after?: string; index?: number; when?: Record<string, unknown> }[];
  widgets?: { id: string; component: string; title?: string }[];
  commands?: { id: string; title: string; page: string; params?: Record<string, string> }[];
}

export interface PluginManifest {
  schema: "omegastar-plugin/1";
  id: string;
  name: string;
  version: string;
  description?: string;
  icon?: string;
  host: { sdk: string; app: string };
  remote: { name: string; entry: string };
  exposes: Record<string, PluginExpose>;
  contributes: PluginContributes;
  apis?: string[];
  settings?: Record<string, FieldSchema>;
}

export type InstallMode = "prompt" | "auto";

/** A row of `GET /platform/plugins`. */
export interface PluginSummary {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  status: PluginStatus;
  installed_version: string | null;
  current_version: string | null;
  owner: string;
  apis: string[];
  contributes: PluginContributes;
  archived?: boolean;
  /** People with it installed, when the server counts them (admin portal §6). */
  installs?: number;
}

export interface PluginVersion {
  version: string;
  digest: string;
  size: number;
  files: number;
  source: { kind: "upload" | "url"; url?: string };
  uploaded_by: string | null;
  created_at: string;
  yanked: boolean;
}

export interface PluginDetail extends PluginSummary {
  enabled?: boolean;
  audience?: Audience;
  install_mode?: InstallMode;
  settings?: Record<string, unknown>;
  versions?: PluginVersion[];
}

export interface PluginMetaPut {
  name?: string;
  description?: string;
  icon?: string;
}

/** The flight call (`PATCH /platform/plugins/{id}`). */
export interface PluginPatch {
  enabled?: boolean;
  audience?: Audience;
  install_mode?: InstallMode;
  current_version?: string;
  settings?: Record<string, unknown>;
}

export interface PluginIngestResult {
  version: string;
  digest: string;
  files: number;
  size: number;
  warnings: string[];
}

export interface BundleIndex {
  manifest: PluginManifest;
  files: { path: string; sha256: string; size: number; type: string }[];
}
