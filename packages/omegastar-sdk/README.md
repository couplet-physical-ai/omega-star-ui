# @exowatt/omegastar-sdk

The contract between an **Omega Star plugin** and the app that hosts it (desktop and web). A plugin is a
Module Federation remote whose React components render natively inside Omega Star; everything they read or
write goes through this SDK, which calls the **host** — Omega Star itself.

- Config-API hooks: `useApi`, `useCollection`, `useRecord`, `useEndpoint`, `useMutation`.
- Read-only core data: `useTable`, `useRow` (the live mirror), `useCoreQuery`, `coreRequest`.
- Files (1.1): `coreUpload`, `coreBlob`, `useBlobUrl` — store a photo, PDF or CSV and show or download it.
- App integration: `useNavigate`, `usePluginSettings`, `usePluginStorage`, `useTheme`, `toast`, `useActor`.
- Tests: `@exowatt/omegastar-sdk/testing` (`createFakeHost`, `renderWithHost`).

**Plugins never see a token.** The host owns transport and identity: the web app calls same-origin with the
person's session cookie; the desktop app calls through Rust with the keychain token. Every request is made as
the signed-in person, and every Omegastar route applies its own permission checks.

Spec: Omega Star Platform contract §7.1 (SDK), §4.3 (config-API HTTP surface), §5.6 (plugin runtime).

## Install

```sh
# .npmrc
@exowatt:registry=https://npm.dev.example.internal/

npm install @exowatt/omegastar-sdk
```

`react` and `react-dom` (`^19.3.0`) are peer dependencies. In a plugin build, the SDK is a **shared
singleton** provided by the host (`import: false`); the `@exowatt/omegastar-plugin` Vite preset configures
that for you. Declare the SDK range your plugin needs in the manifest (`"host": { "sdk": "^1.0.0" }`); a host
whose SDK doesn't satisfy it skips the plugin and shows "Needs a newer Omega Star".

## Quick start

```tsx
import { useCollection, useApi, useMutation, toast, type PluginPageProps } from "@exowatt/omegastar-sdk";
import type { Api, Request } from "./generated/purchase-requests"; // omegastar-plugin types

export default function RequestsPage({ setTitle }: PluginPageProps) {
  const api = useApi<Api>("purchase-requests");
  const list = useCollection<Request>("purchase-requests", "requests", { status: "draft", limit: 25 });
  const create = useMutation((qty: number) => api.create("requests", { part_id: "0190…", qty }));

  return (
    <div className="exowatt_purchase_requests">
      {list.error && <p role="alert">{list.error.message}</p>}
      <ul>{list.items.map((r) => <li key={r.id}>{r.qty}</li>)}</ul>
      {list.more && <button onClick={list.next} disabled={list.loading}>More</button>}
      <button
        disabled={create.pending}
        onClick={() => create.run(1).then(() => toast("Request saved", { tone: "good" }), () => {})}
      >
        New request
      </button>
      {create.error && <p role="alert">{create.error.message} {create.error.hint}</p>}
    </div>
  );
}
```

After `create` succeeds, `list` re-fetches by itself (see [Refresh after writes](#refresh-after-writes)).

## The host

The host is published by Omega Star at `globalThis.__OMEGASTAR_HOST__` (interface `HostV1`, `v: 1`) before any
plugin loads. Every SDK function calls `getHost()`, which throws a clear error when there is none (a component
rendered outside Omega Star, or a test that didn't use `renderWithHost`). The `use*` functions are React hooks:
call them only from components or other hooks, unconditionally.

```ts
import { getHost, SDK_VERSION } from "@exowatt/omegastar-sdk";
getHost().appVersion; // "0.5.0" — the Omega Star client
getHost().sdkVersion; // "1.0.0" — the SDK the host implements
SDK_VERSION;          // "1.0.0" — this package
```

## Config APIs

A config API (`omegastar-api/1`) is defined as JSON in Omegastar and served at `/api/v1/x/<slug>/…`. It has
**collections** (records with CRUD) and **endpoints** (`query`, `connector`, `tool`, `proxy`). Generate its
TypeScript types with `omegastar-plugin types <slug>` (from `GET /api/v1/platform/apis/<slug>/types.ts`) and
pass the generated `Api` interface to `useApi<Api>` for typed names, bodies and results.

Every collection record has the server's metadata on top of its declared fields:

```ts
interface RecordMeta {
  id: string;            // UUIDv7, newest sorts first
  created_at: string;    // RFC 3339
  updated_at: string;
  created_by: { person_id: string | null; agent_id: string | null };
}
```

### `useApi<A = UntypedApi>(slug): ApiClient<A>`

A client for one API, stable per `slug`. Outside React use `apiClient<A>(slug)` (same object, not memoized).

| Method | HTTP | Resolves with |
|---|---|---|
| `list(collection, query?)` | `GET /x/{slug}/{collection}?…` | `Page<Item>` = `{ items, next_cursor }` |
| `get(collection, id)` | `GET /x/{slug}/{collection}/{id}` | the record |
| `create(collection, body)` | `POST /x/{slug}/{collection}` | the created record (pass `id` to choose a UUIDv7 yourself) |
| `update(collection, id, patch)` | `PATCH /x/{slug}/{collection}/{id}` | the updated record; `null` clears an optional field |
| `remove(collection, id)` | `DELETE /x/{slug}/{collection}/{id}` | `void` (soft delete) |
| `call(name, paramsOrBody?)` | the endpoint's method | the endpoint's output |

`list` query keys: `limit`, `cursor` (from `next_cursor`), `q` (searches the collection's `search` fields),
`expand=<ref field>,…` (adds `_expand: {field: {kind, id, code, title}}`), and each declared filter as an
exact-match key (`{ status: "draft" }`).

`call(name, args)` picks the method from the API's spec: **query endpoints are `GET`** with `args` in the
query string (values become strings); `connector`/`tool`/`proxy` endpoints use their declared `method`
(default `POST`) and send `args` as the JSON body (a `GET` one takes them as the query string). Query
endpoints answer `{ items, next_offset }`; page them with an `offset` argument (≤ 10 000).

### `useCollection<T>(slug, collection, query?)`

```ts
{ items: T[]; loading: boolean; error: OmegastarError | null; more: boolean; next(): void; refresh(): void }
```

Loads the first page (newest first) and re-loads when `slug`, `collection` or the **contents** of `query`
change (a new object with the same keys and values does not re-fetch). `next()` appends the next page (no-op
while loading or at the end); `more` says whether there is one. `refresh()` reloads from the first page and
keeps showing the current items until the answer arrives. Use `query.limit` for the page size (server
default 50, max 200).

### `useRecord<T>(slug, collection, id | null)`

```ts
{ record: T | null; loading: boolean; error: OmegastarError | null; refresh(): void }
```

`id = null` loads nothing (`loading: false`). A missing record gives `error.code === "not_found"`.

### `useEndpoint<T>(slug, name, params?, opts?)`

```ts
{ data: T | null; loading: boolean; error: OmegastarError | null; refresh(): void }
```

Calls endpoint `name` with `params` (method rules as `call`), and again whenever the contents of `params`
change. `{ skip: true }` waits (nothing is called, `loading: false`) — use it until an input is known.

### `useMutation(fn)`

```ts
const m = useMutation((id: string) => api.update("requests", id, { status: "submitted" }));
m.run(id);        // Promise of fn's result
m.pending;        // true while running
m.error;          // OmegastarError | null — cleared when run starts again
```

`run` is stable across renders and always calls the latest `fn`. On failure it sets `error` and **rejects**
with an `OmegastarRequestError`; catch it (`m.run(x).catch(() => {})`) when the UI shows `m.error` instead.

### Refresh after writes

Every successful **non-GET** call made through the SDK — `create`, `update`, `remove`, a `POST`/`PATCH`/…
endpoint `call`, or `coreRequest` with a write method — re-fetches the mounted hooks of the same API
(`useCollection`, `useRecord`, `useEndpoint` for that `slug`; `useCoreQuery` for core writes). GET calls never
trigger refreshes, so effects that read data can't loop. Changes made elsewhere (another person, an agent) show
up on `refresh()`, on remount, or when the host invalidates the API.

## Errors

Every failure has one shape, plain data you can render or serialize:

```ts
interface OmegastarError {
  status: number;  // HTTP status; 0 when there was no answer (offline, timeout, refused path)
  code: string;    // "invalid_input", "not_found", "forbidden", "not_verified", "conflict", "output_mismatch", …
  message: string; // a sentence for people
  hint?: string;   // what to do; for invalid_input the JSON path and reason, e.g. "qty: must be at least 1"
}
```

- Hook state (`error` in every hook) is a plain `OmegastarError`.
- Promises (`ApiClient` methods, `coreRequest`, `useMutation().run`) reject with `OmegastarRequestError`
  (`extends Error`, same fields; `JSON.stringify` gives the plain shape).
- `toOmegastarError(e)` turns anything thrown into the plain shape; `toRequestError(e)` into the class.

Common codes: `invalid_input` (400, body failed the spec), `not_found` (404, unknown API/name/record, or a
`draft` API you don't own), `forbidden` (403, the API's `access` excludes you), `not_verified` (403, the
person's key isn't owner-verified for a write), `conflict` (409, duplicate id), `output_mismatch` (502, a
draft proxy/tool answered outside its declared `output`), `bad_request` with status 0 (the host refused a path
containing `.`/`..`, a leading `/` in a config path, a fragment, or a file id that isn't a UUID), `too_large` with
status 0 (a file over 64 MiB, never sent), `unsupported` with status 0 (a host older than Omega Star 0.6 has no file
calls).

## Core data (read-only mirror and routes)

### `useTable<T>(kind)` · `useRow<T>(kind, id | null)`

Live rows of Omega Star's synced mirror: `kind` is the table (`parts`, `stock_levels`, `purchase_orders`,
`people`, …) or the entity kind (`part`, `stock_level`, `person`). The array is the same reference until that
table changes, and components re-render only when it does. Read-only: write through a config API, a `tool`
endpoint, or `coreRequest`. Unknown kinds read as empty.

### `useCoreQuery<T>(path, query?)` · `coreRequest<T>(method, path, body?)`

Any core Omegastar route, `path` relative to `/api/v1` and starting with `/` (`/serials`, `/parts/<id>`).
`useCoreQuery` is a GET with `{ data, loading, error, refresh }`; `coreRequest` is one call of any method and
resolves with the JSON body. The person's own permissions apply.

```ts
const serials = useCoreQuery<Page<Serial>>("/serials", { part_id, limit: 50 });
await coreRequest("POST", "/scans", { serial_id, station_id });
```

## Files (1.1)

### `coreUpload(data, opts?)` · `coreBlob(id)` · `useBlobUrl(id | null)`

`coreUpload` stores a `File`, `Blob`, `ArrayBuffer` or `Uint8Array` through `POST /api/v1/blobs` as the
signed-in person and resolves with the blob row `CoreBlob` (`id`, `sha256`, `size_bytes`, `content_type`,
`filename`, `kind`, …). Files are content-addressed: the same bytes return the same `id`, whether new (201) or
already stored (200). Keep the `id` in a record field and the file stays reachable. Options: `filename`
(default the `File`'s name; sent as ASCII, accents dropped and other characters `_`), `contentType` (default the
`Blob`'s type, else `application/octet-stream`) and `kind: "record"` for the write-once (Object-Lock) bucket.
Files are at most **64 MiB** (`MAX_UPLOAD_BYTES`); a larger one rejects with `too_large` (status 0) before
anything is read or sent.

`coreBlob(id)` resolves with the file's bytes as a `Blob`. Only a PNG, JPEG, GIF, WebP or AVIF image keeps its
type. Anything else, SVG and HTML included, is `application/octet-stream`, so a stored page can never run on the
app's origin (`inlineBlobType(type)` and `inertBlob(blob)` apply the rule; the real type is `content_type` on
`GET /blobs/<id>`). `useBlobUrl(id)` turns it into `{ url, loading, error }`: an object URL for `<img src>` or
`<a download>` that is revoked when `id` changes or the component unmounts. Both work the same on the web (same-origin, the session cookie)
and on desktop (through Rust, the keychain token). An id that isn't a UUID rejects with `bad_request` (status
0); a host older than Omega Star 0.6 rejects with `unsupported`.

```tsx
function Evidence({ recordId, photoId }: { recordId: string; photoId: string | null }) {
  const api = useApi<Api>("exotree");
  const attach = useMutation(async (file: File) => {
    const blob = await coreUpload(file);
    return api.update("evidence", recordId, { photo_blob_id: blob.id });
  });
  const photo = useBlobUrl(photoId);
  return (
    <div>
      {photo.url && <img src={photo.url} alt="Nameplate" />}
      <input type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && void attach.run(e.target.files[0]).catch(() => {})} />
      {attach.error && <p role="alert">{attach.error.message}</p>}
    </div>
  );
}
```

## App integration

### `useNavigate()`

```ts
const nav = useNavigate();
nav.open({ kind: "inventory.sheet", params: { q: "bolt" } }); // any page kind in the person's layout
nav.openRecord("part", partId);                                 // the record page (kind or table name)
nav.openPluginPage("requests", { new: "1" });                   // this plugin's page → plugin:<id>/requests
```

Opens like a clicked Omega Star link: the matching open tab is selected (and moved to the link's view), else a
tab opens in the current space. `openPluginPage` needs the plugin id, which the host knows while your component
renders inside Omega Star; pass a full `plugin:<id>/<page>` kind to open another plugin's page. Page
components also receive `open(ref, { newTab })` in `PluginPageProps` for child tabs.

### `usePluginSettings<T>()`

The values your plugin's owner or an admin set (`PATCH /api/v1/platform/plugins/{id}` `{settings}`), shaped by
the manifest's `settings` schema. `{}` until known; re-renders when they arrive.

### `usePluginStorage()`

```ts
const store = usePluginStorage();
store.set("view", { compact: true }); // JSON-serializable values
store.get<{ compact: boolean }>("view"); // null when unset or unreadable
store.remove("view");
```

Device-local (this browser / this desktop install), namespaced by plugin id (`omega-star.plugin.<id>.<key>`),
never synced. Not reactive: read it when you need it.

### `useTheme()`

`{ theme: "light" | "dark" }`, re-rendering when the person switches. Prefer `@exowatt/omegastar-ui` tokens
(CSS variables) over branching on the theme.

### `toast(text, opts?)`

```ts
toast("Request submitted", { tone: "good", action: { label: "Open", run: () => nav.openPluginPage("requests") } });
```

A short note at the bottom of the window, replacing any toast already showing. `tone`: `neutral` (default),
`good`, `bad` (announced as an alert). It hides by itself (4 s; 6 s with an action or `bad`).

### `useActor()`

`{ personId, email, name, roles, admin } | null` — the signed-in person and their platform tier (`roles`
contains `"author"` for authors; `admin` for admins). `null` while loading or signed out. For UI decisions
only: the server enforces every permission.

## Component props

The host passes these to your exposed components (manifest `exposes[*].kind`):

```ts
interface PluginPageProps {        // kind "page"
  params: Record<string, string>; setParams(p: Record<string, string>): void; setTitle(t: string): void;
  open(ref: PageRef, opts?: { newTab?: boolean }): void; visible: boolean;
  space: { id: string; title: string }; node: LayoutNode;
}
interface PluginSectionProps {     // kind "section" (e.g. on record pages: record = { kind: "part", id })
  node: LayoutNode; page: string; params: Record<string, string>; record?: { kind: string; id: string };
}
interface PluginWidgetProps { node: LayoutNode; size: "s" | "m" | "l" } // kind "widget"
```

`node` is your layout node (id, `title` override, `props` set by overlays). `params` persist with the tab.

## Testing: `@exowatt/omegastar-sdk/testing`

```tsx
import { createFakeHost, renderWithHost } from "@exowatt/omegastar-sdk/testing";
import { expect, it } from "vitest";
import RequestsPage from "../src/RequestsPage";

it("lists requests and saves a new one", async () => {
  const host = createFakeHost({
    apis: {
      "purchase-requests": {
        requests: [{ id: "0190a000-0000-7000-8000-000000000001", part_id: "p1", qty: 2, status: "draft" }],
        "low-stock": { items: [], next_offset: null },                    // value → answered for GET
        "create-po": (body) => ({ po_id: `po-${String(body.vendor)}` }), // function → POST
      },
    },
    tables: { parts: [{ id: "p1", part_number: "PN-1", name: "Bolt" }] },
    settings: { approverEmails: ["ana@exowatt.com"] },
  });
  const r = renderWithHost(<RequestsPage {...pageProps} />, host);
  await r.waitFor(() => expect(r.container.textContent).toContain("Bolt"));
  r.container.querySelector("button")!.click();
  await r.flush();
  expect(host.records("purchase-requests", "requests")).toHaveLength(2);
  expect(host.toasts.at(-1)?.text).toBe("Request saved");
  r.unmount();
});
```

### `createFakeHost(options?) → FakeHost`

| Option | Meaning |
|---|---|
| `actor` | the signed-in person (default `TEST_ACTOR`, "Test Person"); `null` = signed out |
| `apis` | `{ [slug]: { [name]: seed } }` — an **array** is a collection's seed records (missing ids are generated); anything else is an endpoint answer: a value (method `GET`) or `(args, {method, slug, name}) => output` (method `POST`; may return a promise or throw an `OmegastarError`-shaped object) |
| `methods` | method overrides per endpoint, `{ "<slug>/<name>": "GET" }` (GET args arrive as strings) |
| `tables` | mirror tables for `useTable`/`useRow`, by table name |
| `settings` | what `usePluginSettings()` returns |
| `core` | core routes: `{ "GET /serials": value, "POST /scans": (req) => … }` (`"/serials"` alone means GET) |

Files work out of the box: an in-memory store, content-addressed like Omegastar's (same bytes → same `id`, the
first filename kept), so `coreUpload`, `coreBlob` and `useBlobUrl` run unchanged. To show an existing file,
store it in the test's setup: `const { id } = await host.coreUpload(new Uint8Array([…]), { contentType: "image/png" })`.
| `theme`, `appVersion` | `"light"` by default; `"0.0.0-test"` |

Collections behave like Omegastar's: newest id first, keyset `cursor`, `limit` (default 50, max 200),
exact-match filters on any field, case-insensitive `q` over string fields, `PATCH` with `null` clearing a
field, `409 conflict` on a duplicate id, `404 not_found` for unknown APIs, names and ids. Writes stamp
`created_at`, `updated_at` and `created_by.person_id` from the actor.

`FakeHost` adds, for assertions and driving:

| Member | Use |
|---|---|
| `calls` | every request as `{ method, path, body? }` with the path the real host would call (`/api/v1/x/<slug>/…`) |
| `records(slug, collection)` | current records, newest first |
| `blobs()` | every stored file's `CoreBlob` row, oldest first (calls log `POST /api/v1/blobs` with `{filename, contentType, kind, size_bytes}`) |
| `failNext(error, match?)` | the next call whose `"METHOD /api/v1/…"` contains `match` (any call when omitted) rejects with `error` |
| `toasts`, `navigations`, `storage` | what the plugin showed, opened and stored |
| `invalidate(slug?)` | re-fetch mounted hooks, as a change by someone else would |
| `setTable`, `setSettings`, `setTheme`, `setActor` | change host state; mounted components re-render (wrap in `act`) |

### `renderWithHost(ui, host?) → { container, host, rerender, unmount, flush, waitFor }`

Installs `host` (default `createFakeHost()`) as `globalThis.__OMEGASTAR_HOST__`, renders `ui` with React 19
into a fresh container in `document.body` (Vitest `jsdom` environment), and enables React's act environment.
`flush()` lets pending calls settle inside `act`; `waitFor(assertion, timeoutMs = 1000)` retries until the
assertion passes; `unmount()` cleans up and restores the previous host. It works with Testing Library too
(`screen` queries see `document.body`).

## For host implementers

Omega Star implements `HostV1`; another host (a Storybook harness, a docs playground) can too:

```ts
import { createHostData, SDK_VERSION, type HostV1, type HostTransport } from "@exowatt/omegastar-sdk";

const transport: HostTransport = {
  api: (slug, method, path, body) => myFetch(method, `/api/v1/x/${encodeURIComponent(slug)}/${path}`, body),
  methodOf: async (slug, name) => "GET", // query endpoints + collections: GET; others: their spec's method (default POST)
  core: (method, path, body) => myFetch(method, `/api/v1${path}`, body),
  upload: (bytes, meta) => myUpload(bytes, meta), // POST /api/v1/blobs: content-type, x-filename, x-blob-kind headers
  blob: (id) => myBlob(`/api/v1/blobs/${id}/content?stream=true`), // a Blob typed with the file's content type
};
const host: HostV1 = { v: 1, appVersion: "0.5.0", sdkVersion: SDK_VERSION, ...createHostData(transport), /* useActor, useTable, … */ };
globalThis.__OMEGASTAR_HOST__ = host;
```

`createHostData` supplies `apiRequest`, `apiCall`, `coreRequest`, `coreUpload`, `coreBlob` (with the 64 MiB,
kind, filename and UUID checks done before the transport is called; a transport's `blob` should type the `Blob`
with `inlineBlobType`), the four data hooks, error normalization
(rejections become `OmegastarRequestError`) and refresh-after-write; it also returns `invalidate(slug?)`.
Per-plugin hooks (`usePluginSettings`, `usePluginStorage`, `useNavigate().openPluginPage`) need to know which
plugin is rendering — Omega Star wraps every plugin render in a scope for that.

## Exports

`SDK_VERSION`, `getHost`, `apiClient`, `useActor`, `useApi`, `useCollection`, `useRecord`, `useEndpoint`,
`useMutation`, `useTable`, `useRow`, `useCoreQuery`, `coreRequest`, `coreUpload`, `coreBlob`, `useBlobUrl`,
`MAX_UPLOAD_BYTES`, `checkBlobId`, `useNavigate`, `usePluginSettings`,
`usePluginStorage`, `useTheme`, `toast`, `OmegastarRequestError`, `toOmegastarError`, `toRequestError`,
`createHostData`, `queryString`, `stableKey`; types `HostV1`, `HostTransport`, `HostData`, `PageRef`,
`LayoutNode`, `PluginPageProps`, `PluginSectionProps`, `PluginWidgetProps`, `OmegastarError`, `Page`, `Actor`,
`RecordMeta`, `ApiClient`, `UntypedApi`, `ApiCollectionShape`, `ApiEndpointShape`, `ListQuery`,
`CollectionState`, `RecordState`, `DataState`, `MutationState`, `Navigator`, `PluginStorage`, `ToastOptions`,
`HttpMethod`, `BatchOp`, `BatchRef`, `BatchResult`, `CoreBlob`, `UploadData`, `UploadOptions`, `UploadMeta`, `BlobUrlState`. Testing: `createFakeHost`, `renderWithHost`, `TEST_ACTOR`, `fakeId`, types `FakeHost`,
`FakeHostOptions`, `FakeNavigation`, `FakeCall`, `FakeAnswer`, `FakeCoreAnswer`, `RenderedWithHost`.
