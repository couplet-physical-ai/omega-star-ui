// The plugin ↔ host contract's data shapes (CONTRACT §7.1). Types only: no runtime code here.

/** A page to open: a catalog kind (`inventory.sheet`, `cfg:<slug>`, `plugin:<id>/<page>`) and its params. */
export interface PageRef {
  kind: string;
  params?: Record<string, string>;
}

/** One node of the resolved layout (a page, section, tab, column…), as the host hands it to a plugin. */
export interface LayoutNode {
  id: string;
  kind?: string;
  title?: string;
  label?: string;
  icon?: string;
  hidden?: boolean;
  props?: Record<string, unknown>;
  children?: LayoutNode[];
}

export interface PluginPageProps {
  params: Record<string, string>;
  setParams(p: Record<string, string>): void;
  setTitle(t: string): void;
  open(ref: PageRef, opts?: { newTab?: boolean }): void;
  visible: boolean;
  space: { id: string; title: string };
  node: LayoutNode;
}

export interface PluginSectionProps {
  node: LayoutNode;
  page: string;
  params: Record<string, string>;
  record?: { kind: string; id: string };
}

export interface PluginWidgetProps {
  node: LayoutNode;
  size: "s" | "m" | "l";
}

/** Every failed call, in Omegastar's error shape (`{"error":{code,message,hint}}`) plus the HTTP status. */
export interface OmegastarError {
  status: number;
  code: string;
  message: string;
  hint?: string;
}

/** A keyset page (`?limit&cursor`, newest first). */
export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

/** The signed-in person, as plugins see them. */
export interface Actor {
  personId: string;
  email: string;
  name: string;
  roles: string[];
  admin: boolean;
}

/** Fields every config-collection record carries (CONTRACT §4.3). */
export interface RecordMeta {
  id: string;
  created_at: string;
  updated_at: string;
  created_by: { person_id: string | null; agent_id: string | null };
}

/** One collection in a generated `Api` interface (`GET /platform/apis/{slug}/types.ts`). */
export interface ApiCollectionShape<Item = Record<string, unknown>, New = Record<string, unknown>, Patch = Record<string, unknown>> {
  kind: "collection";
  item: Item;
  new: New;
  patch: Patch;
}

/** One endpoint in a generated `Api` interface: query params, a JSON body, and what it returns. */
export interface ApiEndpointShape<Params = Record<string, unknown>, Input = Record<string, unknown>, Output = unknown> {
  kind: "endpoint";
  params: Params;
  input: Input;
  output: Output;
}

/** What `useApi` is typed with when no generated `Api` is given: any name, untyped JSON. */
export interface UntypedApi {
  [name: string]: {
    kind: "collection" | "endpoint";
    item: Record<string, unknown>;
    new: Record<string, unknown>;
    patch: Record<string, unknown>;
    params: Record<string, unknown>;
    input: Record<string, unknown>;
    output: unknown;
  };
}

type KindOf<E> = E extends { kind: infer K } ? K : never;

/** The collection names of `A`. */
export type CollectionName<A> = { [K in keyof A]: "collection" extends KindOf<A[K]> ? K : never }[keyof A] & string;
/** The endpoint names of `A`. */
export type EndpointName<A> = { [K in keyof A]: "endpoint" extends KindOf<A[K]> ? K : never }[keyof A] & string;

export type ItemOf<A, C extends keyof A> = (A[C] extends { item: infer T } ? T : Record<string, unknown>) & RecordMeta;
export type NewOf<A, C extends keyof A> = A[C] extends { new: infer T } ? T & { id?: string } : Record<string, unknown>;
export type PatchOf<A, C extends keyof A> = A[C] extends { patch: infer T } ? T : Record<string, unknown>;
export type ArgsOf<A, E extends keyof A> = A[E] extends { params: infer P; input: infer I } ? P | I : Record<string, unknown>;
export type OutputOf<A, E extends keyof A> = A[E] extends { output: infer O } ? O : unknown;

/** A list query: exact-match filters, `q` search, `expand`, and keyset paging. */
export type ListQuery = Record<string, string | number> & { limit?: number; cursor?: string; q?: string; expand?: string };

/** `"$ref:<name>"`: in a batch, the id of an earlier `create` with that `ref`. */
export type BatchRef = `$ref:${string}`;
type Refable<T> = { [K in keyof T]: T[K] | BatchRef };
/** Field → value (or null) the stored record must hold, else the whole batch fails `409 precondition_failed`. */
export type BatchExpect<A, C extends keyof A> = { [K in keyof ItemOf<A, C>]?: ItemOf<A, C>[K] | null };

/** One op of `POST /api/v1/x/<slug>/_batch` (CONTRACT §2.3), typed per collection of `A`. */
export type BatchOp<A = UntypedApi> = {
  [C in CollectionName<A>]:
    | { op: "create"; collection: C; ref?: string; data: Refable<NewOf<A, C>> }
    | { op: "update"; collection: C; id: string | BatchRef; expect?: BatchExpect<A, C>; patch: Refable<PatchOf<A, C>> }
    | { op: "delete"; collection: C; id: string | BatchRef; expect?: BatchExpect<A, C> };
}[CollectionName<A>];

/** What a batch did, op by op (a delete's `item` is null). */
export interface BatchResult<A = UntypedApi> {
  results: { [C in CollectionName<A>]: { op: "create" | "update" | "delete"; collection: C; item: ItemOf<A, C> | null } }[CollectionName<A>][];
}

/** One config API (`/api/v1/x/<slug>/…`), typed per its generated `Api` interface. */
export interface ApiClient<A = UntypedApi> {
  /**
   * Up to 100 creates/updates/deletes in one transaction: all apply or none (the error's hint starts `ops[<i>]: `).
   * `note` lands on each audit row.
   */
  batch(ops: readonly BatchOp<A>[], opts?: { note?: string }): Promise<BatchResult<A>>;
  list<C extends CollectionName<A>>(collection: C, query?: ListQuery): Promise<Page<ItemOf<A, C>>>;
  get<C extends CollectionName<A>>(collection: C, id: string): Promise<ItemOf<A, C>>;
  create<C extends CollectionName<A>>(collection: C, body: NewOf<A, C>): Promise<ItemOf<A, C>>;
  update<C extends CollectionName<A>>(collection: C, id: string, patch: PatchOf<A, C>): Promise<ItemOf<A, C>>;
  remove<C extends CollectionName<A>>(collection: C, id: string): Promise<void>;
  call<E extends EndpointName<A>>(name: E, paramsOrBody?: ArgsOf<A, E>): Promise<OutputOf<A, E>>;
}

export interface CollectionState<T> {
  items: T[];
  loading: boolean;
  error: OmegastarError | null;
  more: boolean;
  next(): void;
  refresh(): void;
}

export interface RecordState<T> {
  record: T | null;
  loading: boolean;
  error: OmegastarError | null;
  refresh(): void;
}

export interface DataState<T> {
  data: T | null;
  loading: boolean;
  error: OmegastarError | null;
  refresh(): void;
}

export interface MutationState<A extends unknown[], R> {
  run(...a: A): Promise<R>;
  pending: boolean;
  error: OmegastarError | null;
}

export interface Navigator {
  open(ref: PageRef): void;
  openRecord(kind: string, id: string): void;
  openPluginPage(pageId: string, params?: Record<string, string>): void;
}

export interface PluginStorage {
  get<T>(k: string): T | null;
  set(k: string, v: unknown): void;
  remove(k: string): void;
}

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** A stored file, as `POST /api/v1/blobs` answers: content-addressed (the same bytes are the same blob). */
export interface CoreBlob {
  id: string;
  /** Lowercase hex SHA-256 of the bytes. */
  sha256: string;
  size_bytes: number;
  content_type: string;
  filename: string | null;
  kind: "blob" | "record";
  bucket: string;
  key: string;
  person_id: string | null;
  agent_id: string | null;
  created_at: string;
}

/** What `coreUpload` stores: a `File`/`Blob`, or raw bytes. */
export type UploadData = Blob | ArrayBuffer | Uint8Array;

export interface UploadOptions {
  /** Default: the `File`'s name. Sent as ASCII (accents dropped, other characters become `_`), at most 255 characters. */
  filename?: string;
  /** Default: the `Blob`'s type, else `application/octet-stream`. */
  contentType?: string;
  /** `record` stores the bytes in the Object-Lock (write-once) bucket. Default `blob`. */
  kind?: "blob" | "record";
}

/** What the host's transport uploads: tight bytes plus header-safe metadata (built by the SDK). */
export interface UploadMeta {
  filename?: string;
  contentType: string;
  kind: "blob" | "record";
}

/** `useBlobUrl`: an object URL for a stored file (revoked when the id changes or the component unmounts). */
export interface BlobUrlState {
  url: string | null;
  loading: boolean;
  error: OmegastarError | null;
}

export interface ToastOptions {
  tone?: "neutral" | "good" | "bad";
  action?: { label: string; run(): void };
}
