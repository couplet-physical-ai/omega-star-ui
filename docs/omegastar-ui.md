# Omegastar data in pages (`omega.data`)

Pages read the shared Omegastar (prod `https://omegastar.exowatt.com`) through
`app/src/omega/data`. The desktop app keeps a **mirror** of the small, hot tables on disk
and streams changes into it. Pages read the mirror synchronously, so they render on the
first frame with no fetch waterfall. Anything that is not mirrored is a `useQuery` call with
a stale-while-revalidate cache.

```ts
import { useTable, useRow, useIndex, useLookup, useQuery, useWrite, useOsStatus, uuidv7 } from "../../omega/data";
import { SignInGate, useOsGate } from "../../shell/SignInGate";
```

## Where the data comes from

| Running as | Backend | Sign-in |
| --- | --- | --- |
| Desktop (Tauri) | `os_*` commands and `os_status` / `os_delta` / `os_reset` events from the Rust client, which keeps the mirror on disk and runs the sync loop. | **Sign in with Exowatt** opens the browser for SSO (`os_sign_in`), or you paste an API key (`os_sign_in_key`). |
| `npm run dev:web` | `web.ts`. The same loop runs in JS: `GET /sync/snapshot` (with ETag), then `GET /sync/changes?after=<seq>&wait=25` as a long-poll. Requests go through the Vite proxy `/os-api/* → $OMEGASTAR_URL/api/v1/*`, which adds `Authorization: Bearer $OMEGASTAR_DEV_KEY` on the server side. | **Sign in** uses the dev key. A pasted key is sent as-is. |
| Tests | `fakeData()` from `omega/data/fake.ts`, set with `setDataBackend(fake)`. | `signedInStatus()` |

To use the web backend, create `app/.env.local`. These variables are never exposed to the bundle:

```sh
OMEGASTAR_URL=http://localhost:8080      # default
OMEGASTAR_DEV_KEY=os_…                   # a personal key for a dev/staging server; never prod writes
```

**Mirrored types** (read with `useTable`, `useRow`, `useIndex` or `useLookup`):
`people, agents, parts, part_revisions, bom_lines, locations, stations, tools,
qualifications, sites, functional_locations, stock_levels, lots, work_orders,
commissionings, installed_assets, faults, ncrs, ems_links, documents, tuesday_links`.

**Query-only types:** the tall tables `serials, stock_moves, genealogy_*, scans,
measurements, step_executions, tool_calibrations`. These are never mirrored. A write to one
of them arrives in a delta as `touched`, which invalidates the queries that depend on it.

Row types live in `omega/data/types.ts` and are written by hand from the server structs.
Every row has a string `id`, and type keys are snake_case.

## Hooks

Every hook subscribes to **one type**. A delta re-renders only the components reading a type
it changed. Untouched consumers do not re-render. Returned arrays and maps keep the same
identity until their type changes, so you can use them as `useMemo` dependencies.

### `useTable(type) → readonly Row[]`

```tsx
function PartsList() {
  const parts = useTable("parts"); // same array until a delta touches parts
  return <ul>{parts.map((p) => <li key={p.id}>{p.part_number} {p.name}</li>)}</ul>;
}
```

### `useRow(type, id) → Row | null`

This hook re-renders only when *that* row changes. Pass `null` when there is no id yet.

```tsx
const wo = useRow("work_orders", woId);
```

### `useIndex(type, keyFn) → Map<key, Row[]>` and `useLookup(type, keyFn) → Map<key, Row>`

`useIndex` groups rows by key; `useLookup` maps a unique key to one row. Each is built once
per type version. Pass a stable `keyFn`: a module-level function, or one wrapped in
`useCallback`.

```tsx
const byPart = (l: StockLevel) => l.part_id;
function OnHand({ partId }: { partId: string }) {
  const levels = useIndex("stock_levels", byPart).get(partId) ?? [];
  return <span className="num">{levels.reduce((n, l) => n + Number(l.qty), 0)}</span>;
}
const partsByNumber = useLookup("parts", (p) => p.part_number);
```

### `useQuery(path, params?, opts?) → { data, loading, error, stale }`

`useQuery` is for anything that is not mirrored. `path` is relative to `/api/v1`; a leading
`/api/v1` is also accepted.

How it behaves:

- A cached answer is returned on the first render, then revalidated in the background
  (`stale: true` while that runs).
- A delta that changes or touches the query's types marks the query stale and refetches it.
  By default the type is the path's first segment: `/serials/…` → `serials`, `/stock-moves` →
  `stock_moves`. Use `types` to add more.
- An error keeps the last good `data`.

Options:

- `maxAgeMs` (default 60 s) is how long a cached answer counts as fresh.
- `enabled: false` (or `path: null`) waits.

```tsx
const { data, loading, error, stale } = useQuery<Page<Serial>>("/serials", { part_id: partId, limit: 100 });
const trace = useQuery<Trace>(`/genealogy/trace`, { serial }, { types: ["genealogy_edges", "genealogy_events"] });
if (loading) return <GateSkeleton rows={4} />;
```

### `useWrite() → { write, retry, clearError, pending, error }`

`write` sends `POST`, `PUT`, `PATCH` or `DELETE`. It behaves as follows:

- The optional `optimistic` rows show immediately. They roll back if the server says no, and
  they survive a mirror reload while the write is still in flight.
- `write` rejects with an `OsError` (`status`, `code`, `message`) after rolling back.
- `retry()` re-sends the last failed write with the **same Idempotency-Key**, so the server
  applies it once.
- The real row arrives through the next delta and replaces the optimistic one.

```tsx
const { write, retry, pending, error } = useWrite();
const id = uuidv7();
await write("POST", "/ncrs", { id, title, part_id }, { optimistic: { type: "ncrs", row: { id, title, part_id, status: "open" } as Ncr } });
await write("DELETE", `/documents/${doc.id}`, undefined, { optimistic: { type: "documents", remove: doc.id } });
{error && <Callout>{error.message} <button onClick={() => retry()}>Retry</button></Callout>}
```

Pass `{ agent: "claude" }` to attribute a write to an agent; it is sent as `X-Agent`.

### `useOsStatus() → OsStatus`

```ts
{ serverUrl, signedIn, account: { email, name, personId } | null, via, online, syncing,
  seq, lastSyncAt, counts: { [type]: n }, error }
```

### Imperative: `omega.data`

`omega.data` is the `data` object exported from `omega/data/client.ts`. Its methods are:
`status`, `signIn`, `cancelSignIn`, `signInWithKey`, `signOut`, `query`, `write`, `syncNow`,
`clearCache`, plus the `onStatus`, `onDelta` and `onReset` events. MCP page tools use these
methods. For mirrored data, read the mirror directly: `mirror.rows("parts")` or
`mirror.row("parts", id)`. This is the same store the hooks read.

Each delta is also announced on `storeEvents` with `origin: "server"` and key `os/<type>`
(for example `os/stock_levels`). Code that already listens to `storeEvents` therefore
refreshes without subscribing to anything new.

## Sign-in gate

The shell and local-only pages never wait for Omegastar. Wrap only the **body** of a
server-backed page, and keep your toolbar outside the gate:

```tsx
export default function Inventory() {
  return (
    <div className="page">
      <Toolbar />
      <SignInGate skeleton={<GateSkeleton rows={12} />}>
        <StockTable />
      </SignInGate>
    </div>
  );
}
```

| State | What renders |
| --- | --- |
| `signed-out` | The "Sign in to Omegastar" card: **Sign in with Exowatt** (shows "Waiting for your browser…" and **Cancel**), **Use an API key** (an inline field) and **Continue without data**. |
| `skipped` | The page, with a slim "Signed out — no Omegastar data · Sign in" banner. The choice is remembered per profile and cleared by an explicit Sign out. |
| `pending` / `syncing` (empty mirror) | Nothing for 120 ms, then the skeleton, so a warm start never flashes. |
| `ready` | The page. |
| `offline` | The page with the last data and an "Offline — showing data from 10:42 · Retry" banner. Children are not remounted. |

Pages that draw their own states can call `useOsGate()`, which returns
`{ state, status, show, signedIn }`. `Delayed` and `GateSkeleton` are also exported.

The account pill (avatar initials plus a sync dot: green live, amber offline, grey signed
out) sits in the top bar in row layout and in the sidebar foot in column layout. Clicking it
opens **Settings › Account**, which shows:

- the server, account and sign-in method
- live sync status, seq and last sync
- row counts per type
- **Sync now**, **Clear cache** and **Sign out** (sign out asks for confirmation)

## Testing pages

```tsx
import { setDataBackend, mirror } from "../omega/data";
import { fakeData, signedInStatus } from "../omega/data/fake";

beforeEach(() => {
  mirror.dispose();
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: { parts: [{ id: "a", name: "Bolt" }] } } });
  fake.onQuery = async (path, q) => ({ items: [] });
  fake.onWrite = async (method, path, body) => body;
  setDataBackend(fake);
});
// act(() => fake.emitDelta({ seq: 2, upserts: { parts: [...] }, touched: { serials: ["s1"] } }));
// act(() => fake.setStatus({ online: false }));
// fake.calls: every query, write, sync and clear, in order
```

## Performance

Figures are from `mirror.test.ts` in jsdom on the dev box, with a 50k-row `stock_levels`
mirror of 14.3 MB:

| Step | Time |
| --- | --- |
| `os_mirror` bytes → `TextDecoder` → `JSON.parse` → loaded (`decodeMirror` + `mirror.replace`) | **19–27 ms** best of 5; 36–38 ms median |
| Id index (built lazily, in 2 000-row `requestIdleCallback` slices after load) | ~20–34 ms total, never in one frame |
| 100-row delta | **0.3–0.7 ms** (O(changed rows)) |
| `useTable` array after a delta | 0.3 ms |

The load path does no copying and no hashing. The parsed arrays *are* the tables until the
first lookup or delta.

The UI font is Inter, self-hosted at `app/public/fonts`: woff2, `font-display: swap`, latin
preloaded. The app makes no Google Fonts request.
