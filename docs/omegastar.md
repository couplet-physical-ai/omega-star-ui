# Omegastar in Omega Star

Omegastar is Exowatt's shared backend (parts, BOMs, inventory, lots, serials and genealogy,
work orders, faults, NCRs, sites, people). One server serves everyone: production is
`https://omegastar.exowatt.com`. Omega Star signs in to it from inside the app, keeps a local
mirror of the data its pages render, and fetches the rest on demand.

The code:

- `crates/omega-data`: the client. It has no window and no keychain.
  - `auth.rs`: OAuth 2.1 sign-in.
  - `api.rs`: HTTP and errors.
  - `mirror.rs`: the mirror and its file.
  - `sync.rs`: the sync loop.
  - `query.rs`: the on-demand cache.
  - `data.rs`: `OmegaData`, which ties them together.
- `app/src-tauri/src/omegastar.rs`: wires the client to the app. It handles settings, the
  keychain and window events, and provides the `os_*` commands and the `omegastar_*` MCP tools.

Startup never waits on the network. The mirror file loads on a background thread (about
20 ms for 50k rows). Then the window gets `os_reset` and renders from memory, and sync catches
up behind it.

## The server

| Source | Wins when |
|---|---|
| `OMEGA_STAR_SERVER_URL` (e.g. `http://localhost:8080`) | Set at launch (dev and staging) |
| Settings `omegastar.url` | The server the saved sign-in belongs to |
| `https://omegastar.exowatt.com` | Default |

You can't patch `omegastar` through `settings_set`. Only signing in and signing out write it.
If the effective server differs from `omegastar.url`, for example because the env var points
at a dev server, the app is signed out for that server. The saved sign-in, key and mirror for
the other server stay where they are.

## Sign-in (OAuth 2.1 with a loopback redirect)

```
Omega Star                                   Omegastar                     browser
  │ GET /.well-known/oauth-authorization-server ─▶│
  │ POST /oauth/register (once per install+server)▶│  → client_id (kept in settings)
  │ listen 127.0.0.1:<random port> /callback      │
  │ open {authorize}?response_type=code&client_id&redirect_uri=http://127.0.0.1:<port>/callback
  │      &code_challenge(S256)&code_challenge_method=S256&state&scope=omegastar ───────────────▶│
  │                                               │◀── Google SSO, consent ────────────────────│
  │◀─────────────── GET /callback?code&state ─────────────────────────────────────────────────│
  │ POST /oauth/token (form: code, code_verifier, client_id, redirect_uri) ─▶│ → os_… key
  │ GET /api/v1/auth/me, GET /api/v1/people/{id} ─▶│ → account
  │ ──── "Signed in — you can close this tab" (dark, Exowatt-branded) ────────────────────────▶│
```

Registration:

- `client_name` is `Omega Star (<hostname>)`.
- `redirect_uris` is `["http://127.0.0.1/callback"]`. The server matches a loopback redirect
  on any port, so each sign-in can use a fresh ephemeral port.
- `token_endpoint_auth_method` is `none`.
- `grant_types` is `["authorization_code"]`.

The flow:

- **PKCE and state.** The verifier is 32 random bytes in base64url. `state` is 24 random
  bytes. A callback with the wrong `state` gets an "out of date" page and is ignored.
- **When the attempt ends.** `os_sign_in` resolves when the browser comes back. It fails with
  `timeout` after 5 minutes, or with `cancelled` when another sign-in starts.
- **A browser that never comes back.** The saved client may be gone on the server, for example
  after a database reset. If so, the next attempt registers a new client.
- **The key.** The key is an `os_…` API key. It has no refresh and no expiry. It's stored in
  the OS keychain as secret `omegastarToken` (service "Omega Star"), and its flag appears in
  `settings.secrets`. `secret_set` refuses `omegastarToken`; use the commands below.
- **The account.** `/auth/me` gives the person's id and email. `GET /people/{id}` gives their
  name; when it's empty, the email's local part stands in. The account is stored in settings
  as `omegastar.account` = `{email, name, personId, keyId, via}`.
- **Pasting a key.** `os_sign_in_key {key}` checks a pasted `os_…` key against `/auth/me`
  before keeping it. A refused key changes nothing.

### Signing out

`os_sign_out` does the following:

1. It revokes the key with `POST /api/v1/api-keys/{keyId}/revoke`, but only for keys the app
   minted itself (`via: oauth_key`). A pasted personal key is forgotten, not revoked.
2. It forgets the key and the account.
3. It deletes the mirror, both in memory and on disk, and clears the query cache.
4. It emits `os_reset` and `os_status`.

The registered client id stays, so signing in again doesn't register a new client.

If the server answers **401** to the stored key (revoked elsewhere, or the person was
deactivated), the app is signed out: the key is forgotten and `os_status` says so in `error`.
The account and mirror are kept, so pages can still show the cached data until someone signs
in again. Signing in as a different person deletes the previous person's mirror.

## Sync

The server contract is `GET /api/v1/sync/snapshot` and `GET /api/v1/sync/changes`. It is
described in omega-star `docs/guides/sync.md` and in 03-design §1.1.

1. **Snapshot.** The app requests the snapshot, sending `If-None-Match: "<seq>"` when it
   already has a mirror.
   - `304` keeps the mirror and costs about 2 ms when the connection is warm.
   - `200` replaces the mirror, emits `os_reset` and clears the query cache.
2. **Follow.** The app calls `GET /sync/changes?after=<seq>&wait=25&limit=5000` in a loop:
   - Each delta is applied to the mirror, sent to the window as `os_delta`, and invalidates
     the query cache entries of the types it names.
   - When `more` is true, the next call is made at once with `wait=0`.
   - An empty delta after 25 s just starts the next long-poll.
3. **Errors.** On a network error, a 5xx or a 429, the app sets `online: false` and the error
   in `os_status`. It waits 0.5 s, doubling up to 30 s, with ±25 % jitter, then retries with
   `wait=0`, so `online` comes back the moment the server does. `os_sync_now` cuts the wait
   short, as it also cuts a long-poll short.
4. **401.** The app is signed out (see [Signing out](#signing-out)). Sync stops until the
   next sign-in.

Mirrored types are generic: whatever keys the snapshot sends are kept. Every row has an `id`.
Today the server sends these types:

- **Full:** `people`, `agents`, `parts`, `part_revisions`, `bom_lines`, `locations`,
  `stations`, `tools`, `qualifications`, `sites`, `functional_locations`, `stock_levels`.
- **Active (30 days):** `lots`, `work_orders`, `commissionings`, `installed_assets`, `faults`,
  `ncrs`, `ems_links`, `documents` (metadata only).

The following types are never mirrored. They show up only under `touched` in a delta, so
pages can drop cached copies: `serials`, `genealogy_events`, `stock_moves`, `scans`,
`measurements`, `step_executions`, `tool_calibrations`.

## The contract (window ⇄ Rust)

Errors reach the window as strings of the form `"<code>: <message> (<hint>)"`, for example
`"signed_out: sign in to Omegastar first …"` or `"not_found: …"`.

### Commands

| Command | Args | Returns |
|---|---|---|
| `os_status` | – | `OsStatus` |
| `os_sign_in` | – | `OsStatus` after the browser comes back (≤ 5 min) |
| `os_sign_in_key` | `{key}` | `OsStatus` |
| `os_sign_out` | – | `OsStatus` (signed out) |
| `os_mirror` | – | `{seq, mirror: {type: "full"\|"active"}, entities: {type: [rows]}}`. A `tauri::ipc::Response` of pre-built JSON; the window receives a parsed object. |
| `os_query` | `{path, query?, maxAgeMs?}` | The server's JSON for `GET /api/v1{path}` (see below) |
| `os_write` | `{method, path, body?, idempotencyKey?, agent?}` | The server's JSON (`null` for an empty body) |
| `os_sync_now` | – | – (polls now, ends a backoff wait) |
| `os_sign_in_cancel` | – | – (a pending `os_sign_in` rejects with `cancelled`; the loopback listener closes) |
| `os_clear_cache` | – | `OsStatus` (query cache and this account's mirror dropped, in memory and on disk; a fresh snapshot follows when signed in) |

### Events

| Event | Payload | When |
|---|---|---|
| `os_status` | `OsStatus` | Sign-in and sign-out, online/offline, after a snapshot, after each non-empty delta |
| `os_delta` | `{seq, upserts: {type: [rows]}, removed: {type: [ids]}, touched: {type: [ids]}}` | Each non-empty delta, after it's applied (all three maps present, possibly empty) |
| `os_reset` | `{}` | The mirror was replaced (loaded from disk, a new snapshot, or a sign-out); re-read `os_mirror` |

### `OsStatus`

```ts
{
  serverUrl: string;
  signedIn: boolean;
  account: { email: string; name: string; personId: string } | null; // kept after a 401
  via: "oauth_key" | "personal_key" | "service_key" | null;
  online: boolean;
  syncing: boolean;              // a snapshot or a `more` backlog is in progress
  seq: number;                   // the mirror's audit seq (0 = empty)
  lastSyncAt: number | null;     // epoch ms of the last answer from the sync feed
  counts: Record<string, number>; // rows per mirrored type
  error: string | null;
}
```

### `os_query`

`path` is relative to `/api/v1`. The `/api/v1` prefix is optional, and the path may carry
`?query`. It can't name a host or use `..`. `query` adds parameters: arrays join with commas
and `null` is dropped. Answers are cached by path plus sorted query:

- **Fresh** (younger than `maxAgeMs`, 30 000 by default): the answer comes from memory with
  no request.
- **Older:** the cached answer is returned at once, and a background fetch refreshes it
  (stale-while-revalidate).
- **Invalidated:** a delta named one of the path's types, so the answer is fetched before the
  command returns. Types come from the path's segments in snake_case; for example
  `/lots/{id}/serials` → `lots`, `serials`. A path that names no known type, such as
  `/search`, is invalidated by every delta.
- **`maxAgeMs: 0`:** always fetched.
- **Offline:** the last cached body is returned instead of an error.

Identical requests in flight share one fetch. The cache holds up to 512 entries or 64 MB,
dropping the least recently used first. A body over 16 MB is never cached.

### `os_write`

`method` is `POST`, `PUT`, `PATCH` or `DELETE`. Reads go through `os_query`. Every write
sends an `Idempotency-Key`: the caller's, or a fresh UUIDv7. When an agent drives the write,
`X-Agent: <agent>` is sent too. The change comes back to every window through sync as an
`os_delta`.

### MCP tools

| Tool | Does |
|---|---|
| `omegastar_query` | `{path, query?, maxAgeMs?}`: the same read as `os_query`, as the signed-in person. It's read-only, and answers over 256 KB are cut with a note to page. |
| `omegastar_status` | `OsStatus` |

### Deep links (`omegastar://open/{type}/{id}`)

The **Open in Omega Star** button on an Omegastar entity card (`https://omegastar.exowatt.com/e/{type}/{id}`)
opens `omegastar://open/{type}/{id}`. The app registers the scheme with `tauri-plugin-deep-link`
(`plugins.deep-link` in tauri.conf.json; packaged installs register it at install time, dev builds and
AppImages at startup). On Linux and Windows a second launch hands its URL to the running app through
`tauri-plugin-single-instance` and exits; macOS delivers it to the running app directly.

Rust (`src-tauri/src/deep_link.rs`) keeps only `omegastar://` URLs, focuses the main window and emits
`deep_link` (`string[]`). Links that arrive before the window listens wait for `deep_link_take`.
`app/src/shell/deepLink.ts` accepts only a known singular `type` (`part, part_revision, serial, lot, site,
installed_asset, ncr, fault, work_order, commissioning, location, person`) and a UUID `id`, then selects the
current space's `os.entity` tab for that entity or opens one there. Anything else is ignored.

## Cache files

The mirror is saved to
`<app data dir>/omegastar/<first 16 hex of sha256(server + "\n" + personId)>/mirror.bin.zst`.

The app data dir:

| Platform | Path |
|---|---|
| macOS | `~/Library/Application Support/com.exowatt.omegastar` |
| Linux | `~/.local/share/com.exowatt.omegastar` |
| Windows | `%APPDATA%\com.exowatt.omegastar` |
| Any | `OMEGA_STAR_DATA_DIR`, when set |

How the file is written and read:

- **Format.** A zstd stream (level 1, with a checksum) of a small binary framing:
  - `OSMIRROR1`
  - the seq
  - the type modes
  - then, per type: its name and row count, then each row's id and its JSON text, all
    length-prefixed.
- **Why binary.** Loading copies slices; it never parses JSON. That makes a load 3× faster
  than a JSON file (see below).
- **Writes.** At most every 2 s, and on exit. Each write goes through a temp file and a
  rename, so a crash leaves the previous file whole.
- **A damaged file.** A file that fails to read is ignored, and a fresh snapshot replaces it.

Deleting the `omegastar/` folder is always safe: the next start fetches a snapshot.

## Performance

`cargo bench -p omega-data` uses the release profile as shipped and a synthetic mirror of
50 000 rows (about 400 bytes each, 24.9 MB of JSON):

| What | Median | Target |
|---|---|---|
| Load the mirror from disk | 21.3 ms | ≤ 50 ms |
| Load plus build the `os_mirror` payload | 23.5 ms | ≤ 50 ms |
| (for comparison) the same as `mirror.json.zst` (zstd 1 or 3) | 67.7 ms | |
| `os_mirror` (the cached payload as an owned string) | 0.77 ms | ≤ 10 ms |
| `os_mirror` right after a delta (rebuilt) | 1.8 ms | ≤ 10 ms |
| 1k-row delta: apply | 0.66 ms | ≤ 2 ms |
| 1k-row delta: parse, apply and the `os_delta` JSON | 1.2 ms | ≤ 2 ms |
| Sign-in callback to the "Signed in" page (mock server) | 0.40 ms | |

The mirror file is 1.1 MB. Saving it takes 38 ms, off the async threads.

Against production, from the devbox (`cargo run --release -p omega-data --example
prod_smoke`; read-only):

| What | Time | Detail |
|---|---|---|
| Snapshot, cold connection | 67 ms | 6.0 KB zstd → 24.7 KB JSON |
| `304` | 2 ms | |
| Key sign-in (`/auth/me` + `/people/{id}`) | 13 ms | |
| Sign-in → mirror ready | 26 ms | 65 rows, 20 types |
| Restart → mirror from disk (`os_reset`) | 4 ms | |
| Restart → server confirms with `304` | 14 ms | |

## Development

- **Point at a local server:** `OMEGA_STAR_SERVER_URL=http://localhost:8080 npm run tauri dev`.
  Signing in registers a client on that server, separate from production's.
- **Throwaway profile:** add `OMEGA_STAR_DATA_DIR=$(mktemp -d)`. You start signed out, with no
  mirror, and your real sign-in is untouched. Keychain entries are shared, though.
- **Tests:** `cargo test -p omega-data` runs the client against an in-crate axum mock of the
  contract. It covers snapshot and `304`, deltas over the long-poll, backoff, `401`,
  persistence, OAuth end to end with a fake authorize redirect, the query cache and writes.
- **Smoke test against a real server** (GETs only; the key is never printed):
  `OMEGASTAR_TOKEN_FILE=~/.config/exowatt/<you>.token cargo run --release -p omega-data --example prod_smoke`.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| The browser opens, but sign-in never finishes | The authorize page showed an error (unknown client after a server reset). Close it and sign in again: the app registers a new client. |
| "This sign-in link is out of date" in the browser | The tab came from an earlier attempt. Start again from the app. |
| `os_sign_in` fails with `timeout` | Nothing came back within 5 minutes. Sign in again. |
| `os_sign_in` fails with `callback` | The app couldn't listen on `127.0.0.1` (a firewall or sandbox). Paste a personal `os_…` key instead (`os_sign_in_key`). |
| `signedIn: false` with an error mentioning a refused key | The key was revoked or the person deactivated (401). The cached data is still shown; sign in again. |
| `online: false` | The server is unreachable. The app retries with backoff (≤ 30 s); `os_sync_now` retries at once. The cached mirror keeps working. |
| The wrong server | Check `OMEGA_STAR_SERVER_URL` in the environment that launched the app. `os_status.serverUrl` shows the effective one. |
| Stale or odd data after a server reset | Sign out and in (wipes the mirror), or quit and delete `<app data dir>/omegastar/`. |
| Logs | `RUST_LOG=omega_data=debug` shows sync errors. Keys and tokens are never logged. |
