// The fake host's in-memory Omegastar: config collections with the server's list rules (newest first,
// keyset cursor, exact-match filters, `q`), endpoint answers, core routes, a call log and injected failures.
import { OmegastarRequestError } from "./errors";
import { inlineBlobType } from "./files";
import type { HostTransport } from "./kit";
import type { Actor, CoreBlob, HttpMethod, OmegastarError, UploadMeta } from "./types";

/** An endpoint answer: a value, or a function of the call's arguments (GET: query strings; else the JSON body). */
export type FakeAnswer = (args: Record<string, unknown>, ctx: { method: HttpMethod; slug: string; name: string }) => unknown;
/** A core route answer: a value, or a function of the request. */
export type FakeCoreAnswer = (req: { method: HttpMethod; path: string; query: Record<string, string>; body?: unknown }) => unknown;

export interface FakeCall {
  method: HttpMethod;
  /** The full path the real host would call, e.g. `/api/v1/x/purchase-requests/requests?limit=5`. */
  path: string;
  body?: unknown;
}

type Row = Record<string, unknown> & { id: string };
const RESERVED = new Set(["limit", "cursor", "q", "expand", "offset"]);
const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;

let last = 0;
let seq = 0;
/** A fresh, time-ordered UUIDv7 (ids sort by creation, like Omegastar's). */
export function fakeId(): string {
  const now = Math.max(Date.now(), last);
  seq = now === last ? seq + 1 : 0;
  last = now;
  const hex = now.toString(16).padStart(12, "0") + seq.toString(16).padStart(4, "0").slice(-3);
  const rand = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${hex.slice(12, 15)}-8${rand.slice(0, 3)}-${rand.slice(3, 15)}`;
}

export const fail = (status: number, code: string, message: string, hint?: string): never => {
  throw new OmegastarRequestError({ status, code, message, ...(hint ? { hint } : {}) });
};

function splitPath(path: string): { parts: string[]; query: Record<string, string> } {
  const [p, q = ""] = path.split("?");
  return { parts: p.split("/").filter(Boolean).map(decodeURIComponent), query: Object.fromEntries(new URLSearchParams(q)) };
}

const matchesFilters = (r: Row, query: Record<string, string>) =>
  Object.entries(query).every(([k, v]) => RESERVED.has(k) || String(r[k] ?? "") === v);

const matchesSearch = (r: Row, q: string | undefined) =>
  !q || Object.values(r).some((v) => typeof v === "string" && v.toLowerCase().includes(q.toLowerCase()));

function listPage(rows: Row[], query: Record<string, string>): { items: Row[]; next_cursor: string | null } {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(query.limit) || DEFAULT_LIMIT));
  const hits = rows.filter((r) => matchesFilters(r, query) && matchesSearch(r, query.q) && (!query.cursor || r.id < query.cursor));
  const items = hits.slice(0, limit);
  return { items, next_cursor: hits.length > limit ? items[items.length - 1].id : null };
}

/** One config API's records and answers. */
class FakeApi {
  collections = new Map<string, Row[]>();
  endpoints = new Map<string, unknown>();
  constructor(
    readonly slug: string,
    seed: Record<string, unknown>,
    private actor: () => Actor | null,
  ) {
    for (const [name, v] of Object.entries(seed)) {
      if (Array.isArray(v)) this.collections.set(name, sortRows(v.map((r) => withId(r as Record<string, unknown>))));
      else this.endpoints.set(name, v);
    }
  }

  methodOf(name: string): HttpMethod {
    if (this.collections.has(name)) return "GET";
    if (!this.endpoints.has(name)) return fail(404, "not_found", `No endpoint "${name}" in API "${this.slug}"`);
    return typeof this.endpoints.get(name) === "function" ? "POST" : "GET";
  }

  async handle(method: HttpMethod, path: string, body: unknown): Promise<unknown> {
    const { parts, query } = splitPath(path);
    const [name, id] = parts;
    if (name === "_batch" && method === "POST" && id === undefined) return this.batch(body as { ops?: BatchIn[] });
    if (this.collections.has(name)) return this.collection(method, name, id, query, body);
    if (!this.endpoints.has(name) || id !== undefined) return fail(404, "not_found", `No route ${method} /x/${this.slug}/${parts.join("/")}`);
    const answer = this.endpoints.get(name);
    const args = method === "GET" ? query : ((body ?? {}) as Record<string, unknown>);
    return typeof answer === "function" ? (answer as FakeAnswer)(args, { method, slug: this.slug, name }) : answer;
  }

  private collection(method: HttpMethod, name: string, id: string | undefined, query: Record<string, string>, body: unknown): unknown {
    const rows = this.collections.get(name)!;
    if (id === undefined && method === "GET") return listPage(rows, query);
    if (id === undefined && method === "POST") return this.create(name, rows, body as Record<string, unknown>);
    const i = rows.findIndex((r) => r.id === id);
    if (id === undefined || i < 0) return fail(404, "not_found", `No ${name} record ${id ?? ""}`.trim(), "Check the id, then try again.");
    if (method === "GET") return rows[i];
    if (method === "PATCH") return (rows[i] = patchRow(rows[i], body as Record<string, unknown>));
    if (method === "DELETE") return void rows.splice(i, 1);
    return fail(405, "method_not_allowed", `${method} isn't allowed on a record`);
  }

  /** `_batch`: every op on copies of the collections, kept only when all succeed. Rules are the server's, not checked here. */
  private batch(body: { ops?: BatchIn[] } = {}): { results: unknown[] } {
    const ops = body.ops ?? [];
    if (!Array.isArray(ops) || ops.length < 1 || ops.length > 100) return fail(400, "invalid_spec", "ops must hold 1-100 ops", "ops: 1-100 ops");
    const saved = new Map([...this.collections].map(([k, v]) => [k, [...v]]));
    const refs = new Map<string, string>();
    try {
      return { results: ops.map((op, i) => this.batchOne(op, refs, i)) };
    } catch (e) {
      this.collections = saved;
      throw e;
    }
  }

  private batchOne(op: BatchIn, refs: Map<string, string>, i: number): unknown {
    const at = (e: unknown): never => {
      const x = e as OmegastarRequestError;
      throw new OmegastarRequestError({ status: x.status, code: x.code, message: x.message, hint: `ops[${i}]: ${x.hint ?? x.message}` });
    };
    try {
      const rows = this.collections.get(op.collection) ?? fail(404, "not_found", `No collection ${op.collection}`);
      if (op.op === "create") return this.batchCreate(op, rows, refs);
      const id = withRefs(op.id, refs) as string;
      const row = rows.find((r) => r.id === id) ?? fail(404, "not_found", `No ${op.collection} record ${id}`);
      for (const [k, v] of Object.entries(op.expect ?? {})) if ((row[k] ?? null) !== v) fail(409, "precondition_failed", `${k} is not ${String(v)}`);
      const item = op.op === "delete" ? null : patchRow(row, withRefs(op.patch, refs) as Record<string, unknown>);
      const j = rows.indexOf(row);
      if (item) rows[j] = item;
      else rows.splice(j, 1);
      return { op: op.op, collection: op.collection, item };
    } catch (e) {
      return at(e);
    }
  }

  private batchCreate(op: BatchIn, rows: Row[], refs: Map<string, string>): unknown {
    const item = this.create(op.collection, rows, withRefs(op.data, refs) as Record<string, unknown>);
    if (op.ref) refs.set(op.ref, item.id);
    return { op: "create", collection: op.collection, item };
  }

  private create(name: string, rows: Row[], body: Record<string, unknown> = {}): Row {
    const id = typeof body.id === "string" ? body.id : fakeId();
    if (rows.some((r) => r.id === id)) return fail(409, "conflict", `A ${name} record ${id} already exists`, "Use a new id.");
    const now = new Date().toISOString();
    const row: Row = { ...body, id, created_at: now, updated_at: now, created_by: { person_id: this.actor()?.personId ?? null, agent_id: null } };
    rows.push(row);
    rows.sort((a, b) => (a.id < b.id ? 1 : -1));
    return row;
  }
}

interface BatchIn {
  op: "create" | "update" | "delete";
  collection: string;
  id?: string;
  ref?: string;
  data?: Record<string, unknown>;
  patch?: Record<string, unknown>;
  expect?: Record<string, unknown>;
}

/** `v` with each `"$ref:<name>"` string replaced by that create's id. */
function withRefs(v: unknown, refs: Map<string, string>): unknown {
  if (typeof v === "string" && v.startsWith("$ref:")) return refs.get(v.slice(5)) ?? fail(400, "invalid_spec", `unknown ${v}`, `${v}: no earlier create has that ref`);
  if (Array.isArray(v)) return v.map((x) => withRefs(x, refs));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withRefs(x, refs)]));
  return v;
}

function withId(r: Record<string, unknown>): Row {
  return typeof r.id === "string" ? (r as Row) : { ...r, id: fakeId() };
}

const sortRows = (rows: Row[]) => rows.sort((a, b) => (a.id < b.id ? 1 : -1));

function patchRow(row: Row, patch: Record<string, unknown> = {}): Row {
  const out: Row = { ...row, updated_at: new Date().toISOString() };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "id") continue;
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

interface Failure {
  match?: string;
  error: OmegastarError;
}

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/** Content-addressed like `blob.blobs`: the same bytes are the same row (200), a first upload is new (201). */
class FakeBlobs {
  rows = new Map<string, { row: CoreBlob; bytes: Uint8Array }>();
  constructor(private actor: () => Actor | null) {}

  async put(bytes: Uint8Array, meta: UploadMeta): Promise<CoreBlob> {
    const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes.slice()));
    const hit = [...this.rows.values()].find((b) => b.row.sha256 === sha256);
    if (hit) return (hit.row = { ...hit.row, filename: hit.row.filename ?? meta.filename ?? null });
    const row: CoreBlob = {
      id: fakeId(),
      sha256,
      size_bytes: bytes.byteLength,
      content_type: meta.contentType,
      filename: meta.filename ?? null,
      kind: meta.kind,
      bucket: meta.kind === "record" ? "fake-records" : "fake-blobs",
      key: `${meta.kind}s/${sha256}`,
      person_id: this.actor()?.personId ?? null,
      agent_id: null,
      created_at: new Date().toISOString(),
    };
    this.rows.set(row.id, { row, bytes: bytes.slice() });
    return row;
  }

  get(id: string): Blob {
    const hit = this.rows.get(id) ?? fail(404, "not_found", `blob ${id} not found`, "Check the id, then try again.");
    return new Blob([hit.bytes.slice()], { type: inlineBlobType(hit.row.content_type) });
  }
}

/** The fake Omegastar behind a fake host: a `HostTransport` plus what tests inspect. */
export class FakeServer implements HostTransport {
  calls: FakeCall[] = [];
  private apis = new Map<string, FakeApi>();
  private failures: Failure[] = [];
  private files: FakeBlobs;

  constructor(
    apis: Record<string, Record<string, unknown>>,
    private core_: Record<string, unknown>,
    private methods: Record<string, HttpMethod>,
    actor: () => Actor | null,
  ) {
    for (const [slug, seed] of Object.entries(apis)) this.apis.set(slug, new FakeApi(slug, seed, actor));
    this.files = new FakeBlobs(actor);
  }

  /** Every stored file's row, oldest first. */
  blobs(): CoreBlob[] {
    return [...this.files.rows.values()].map((b) => b.row);
  }

  async upload(bytes: Uint8Array, meta: UploadMeta): Promise<CoreBlob> {
    this.record("POST", "/api/v1/blobs", { ...meta, size_bytes: bytes.byteLength });
    return this.files.put(bytes, meta);
  }

  async blob(id: string): Promise<Blob> {
    this.record("GET", `/api/v1/blobs/${id}/content?stream=true`, undefined);
    return this.files.get(id);
  }

  failNext(error: OmegastarError, match?: string) {
    this.failures.push({ match, error });
  }

  records(slug: string, collection: string): Record<string, unknown>[] {
    return [...(this.apis.get(slug)?.collections.get(collection) ?? [])];
  }

  private record(method: HttpMethod, path: string, body: unknown) {
    this.calls.push(body === undefined ? { method, path } : { method, path, body });
    const i = this.failures.findIndex((f) => !f.match || `${method} ${path}`.includes(f.match));
    if (i >= 0) throw new OmegastarRequestError(this.failures.splice(i, 1)[0].error);
  }

  private api_(slug: string): FakeApi {
    return this.apis.get(slug) ?? fail(404, "not_found", `No config API "${slug}"`, "Check the slug in createFakeHost({ apis }).");
  }

  async api<T>(slug: string, method: HttpMethod, path: string, body?: unknown): Promise<T> {
    this.record(method, `/api/v1/x/${encodeURIComponent(slug)}/${path}`, body);
    return (await this.api_(slug).handle(method, path, body)) as T;
  }

  async methodOf(slug: string, name: string): Promise<HttpMethod> {
    return this.methods[`${slug}/${name}`] ?? this.api_(slug).methodOf(name);
  }

  async core<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
    this.record(method, `/api/v1${path}`, body);
    const [p, q = ""] = path.split("?");
    const answer = this.core_[`${method} ${p}`] ?? (method === "GET" ? this.core_[p] : undefined);
    if (answer === undefined) return fail(404, "not_found", `No core route ${method} ${p} in this fake host`, "Add it to createFakeHost({ core }).");
    const query = Object.fromEntries(new URLSearchParams(q));
    return (typeof answer === "function" ? await (answer as FakeCoreAnswer)({ method, path: p, query, body }) : answer) as T;
  }
}
