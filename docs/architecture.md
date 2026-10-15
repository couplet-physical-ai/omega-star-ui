# Omega Star architecture

Omega Star is a desktop workspace with Copper's shape (spaces, a column of tabs, one field,
a command palette, split view, canvases, an agent server), except a tab holds one of our own
pages instead of a website. Each space is one part of the lifecycle (see
[`catalog/spaces.json`](../catalog/spaces.json)).

```
┌──────────────────────── Omega Star (one window) ────────────────────────┐
│  React shell (app/src)            │  Feature pages (app/src/pages/*)    │
│  sidebar · palette · split · keys │  sheets · CAD · Orb · EMU · canvas  │
├───────────────── window.omega bridge (app/src/omega) ───────────────────┤
│  Tauri commands + "session" event │  in a plain browser: local fallback │
├─────────────────────────── Rust (app/src-tauri) ────────────────────────┤
│  omega-core: session model, ops, persistence, catalog                   │
│  omega-mcp:  MCP server on 127.0.0.1 for agents (same ops as the UI)    │
│  omega-data: Omegastar sign-in, the synced mirror, cached reads, writes │
│  tools:      allow-listed local CLIs (orb) for helper-backed pages      │
└──────────────────────────────────┬──────────────────────────────────────┘
                                   │ HTTPS (HTTP/2, zstd): OAuth, /api/v1, /sync
                     Omegastar (https://omegastar.exowatt.com)
```

Rust owns the state. The UI renders the session it is given and asks for changes; it never
edits the session itself. The MCP server applies the same ops, so an agent opening a tab and
a person pressing Ctrl+T go through one code path, and the window follows either.

## Session (the one model)

Stored as `session.json` in the app data directory, written atomically after each change.

```jsonc
{
  "version": 1,
  "activeSpace": "manufacturing",
  "layout": "column",            // "column" (tabs down the left) | "row" (across the top)
  "sidebarHidden": false,
  "spaces": [
    {
      "id": "manufacturing",     // stable; catalog ids for the defaults, "s-<uuid>" for new ones
      "name": "Manufacturing & R&D",
      "icon": "sun",             // a lucide icon name
      "color": "orange",         // one of: orange amber green blue purple pink slate red
      "lifecycle": "02",         // or null
      "pinned": ["t-…"],         // tab ids, in order (kept across days)
      "tabs":   ["t-…"],         // today's tabs, in order
      "activeTab": "t-…",        // or null
      "split": null              // or { "left": "t-…", "right": "t-…" }
    }
  ],
  "tabsById": {
    "t-…": {
      "id": "t-…",
      "page": { "kind": "cad.viewer", "params": { } },   // params: string → string
      "title": "CAD viewer",
      "parent": null,            // the tab it was opened from (trails), or null
      "createdAt": "2026-10-14T20:00:00Z",
      "lastSeen": "2026-10-14T20:05:00Z"
    }
  },
  "closed": [ /* up to 25 recently closed tabs, newest first: {tab, space, pinned, index} */ ]
}
```

Rules omega-core enforces: a tab id lives in exactly one space's `pinned` or `tabs`;
`activeTab` is a tab of that space or null; `split` names two different tabs of that space;
`page.kind` is in `catalog/pages.json`. Unknown kinds load (a newer build wrote them) but
render as a "can't open" page.

## Ops (Tauri commands, same names as MCP tools minus the `omega_` prefix)

Every op returns the whole new session. After any change, Rust also emits the Tauri event
`session` with the session as payload, so every window and the UI stay in step with changes
made by agents.

| Command | Args | Does |
|---|---|---|
| `session_get` | – | the session |
| `catalog_get` | – | `{spaces, pages, apps}` from `catalog/` |
| `tab_open` | `{page, space?, pinned?, parent?, activate?=true, title?}` | adds a tab (to today's tabs unless pinned) |
| `tab_select` | `{id}` | makes it the active tab, switching space if needed; updates `lastSeen` |
| `tab_close` | `{id}` | removes it, remembers it in `closed`; selects the neighbour |
| `tab_reopen` | – | brings back the newest closed tab where it was |
| `tab_pin` | `{id, pinned}` | moves between `pinned` and `tabs` |
| `tab_move` | `{id, space, index, pinned?}` | reorders, or moves to another space |
| `tab_update` | `{id, title?, params?}` | renames, or stores page state in params (merge) |
| `space_select` | `{id}` | |
| `space_create` | `{name, icon?, color?}` | |
| `space_update` | `{id, name?, icon?, color?}` | |
| `space_delete` | `{id, keepTabsIn?}` | refuses to delete the last space |
| `split_set` | `{space, left, right}` / `{space}` with no left/right to clear | |
| `layout_set` | `{layout?, sidebarHidden?}` | |

Page-specific Rust commands (not session ops):

| Command | Args | Does |
|---|---|---|
| `tool_run` | `{tool, args[], cwd?}` | runs an allow-listed CLI (`orb`) and returns `{code, stdout, stderr}` |
| `file_read` | `{path}` | bytes as base64, for pages that open local files the user picked |
| `file_write` | `{path, base64}` | |
| `mcp_info` | – | `{url, token}` so Settings can show how to connect an agent |

## Omegastar (the shared backend)

Business data (parts, inventory, lots, serials, work orders, faults, people) lives in
Omegastar, one server for everyone. `crates/omega-data` signs in from inside the app (OAuth 2.1
with a loopback redirect; the key goes to the keychain as `omegastarToken`). It keeps a local
mirror of the types pages render, loaded from disk at start (about 20 ms for 50k rows) and kept
live by a long-poll on `/sync/changes`. Everything else comes from `os_query`, a
stale-while-revalidate cache that deltas invalidate. Rust owns this state too: the window
reads it and asks for writes.

| Command | Args | Does |
|---|---|---|
| `os_status` | – | `OsStatus` (signed in, account, online, seq, counts, error) |
| `os_sign_in` | – | browser sign-in; resolves when the browser comes back |
| `os_sign_in_key` | `{key}` | sign in with a pasted `os_…` key |
| `os_sign_out` | – | revoke the app's key, forget it, wipe the mirror |
| `os_mirror` | – | `{seq, mirror, entities: {type: [rows]}}` as pre-built JSON |
| `os_query` | `{path, query?, maxAgeMs?}` | cached `GET /api/v1{path}` |
| `os_write` | `{method, path, body?, idempotencyKey?, agent?}` | a write with an `Idempotency-Key` |
| `os_sync_now` | – | poll now |
| `os_sign_in_cancel` | – | abort a pending browser sign-in |
| `os_clear_cache` | – | drop the query cache and the mirror (memory + disk), re-sync |

Events: `os_status`, `os_delta` `{seq, upserts, removed, touched}`, `os_reset` `{}` (re-read
`os_mirror`). MCP: `omegastar_query`, `omegastar_status`. The `omegastar` settings block
(`{url, clientId, account}`) is read-only; only signing in and out write it, and
`OMEGA_STAR_SERVER_URL` overrides the server. The whole contract, sign-in flow, cache files
and troubleshooting are in [omegastar.md](omegastar.md).

## The bridge (`app/src/omega`)

Pages and the shell only talk to `omega` (`app/src/omega/index.ts`), never to Tauri directly:

```ts
import { omega } from "../omega";
await omega.open({ kind: "cad.viewer" });          // tab_open
omega.onSession((s) => …);                          // the "session" event
await omega.tool("orb", ["plan", "--json"]);        // tool_run
const tab = omega.tab;                              // in a page: its own tab (via usePage())
```

In a plain browser (`npm run dev:web`, or a page deployed to `*.apps.exowatt.com`) the bridge
falls back to an in-page implementation of the same ops kept in `localStorage`, so the whole
shell and every page run without Tauri. `tool_run` and file access report "needs the desktop
app" there.

## Pages

A page is a React component registered in `app/src/pages/registry.ts` under its catalog `kind`:

```ts
export interface PageProps {
  tab: Tab;                                  // its tab (id, title, page.params)
  space: Space;
  setParams(p: Record<string, string>): void // persist small state in the tab (tab_update)
  setTitle(t: string): void
  open(page: PageRef, opts?: { pinned?: boolean }): void  // opens a child tab (trail parent = this tab)
}
```

Pages are web code (React + TypeScript). Heavy state (a sheet's cells, a model file) lives in
the page's own storage (`app/src/omega/store.ts`, a keyed blob store: IndexedDB in the page,
files under the app data dir later); `params` holds only small things like a file path or a
camera.

## MCP server

`omega-mcp` serves MCP over streamable HTTP on `127.0.0.1:4124/mcp` (Copper uses 4123), with a
bearer token generated on first launch and kept in the app data dir (0600). Tools:
`omega_session`, `omega_catalog`, and one `omega_<op>` per session op above, plus
`omegastar_query` and `omegastar_status` (read-only Omegastar, as the signed-in person).
Every call is logged with the agent's `reason` argument, as in Copper.

## Why these choices

- **Tauri v2, Rust core:** see the README. The engine differs per OS (WebView2 on Windows,
  WKWebView on macOS), so pages stick to WebGL2 and standard web APIs and are checked on both.
- **A mirror, not request-per-render:** pages render Omegastar data from memory, so a tab
  opens instantly and works offline. The mirror is the server's row JSON, kept verbatim, so
  `os_mirror` and `os_delta` are copies rather than re-serialisation. See [omegastar.md](omegastar.md).
- **React for pages:** the internal-apps template is React 19 + Vite, so a page can also ship
  as a `*.apps.exowatt.com` app.
- **Canvas** is Copper's own `canvas.html` (MIT), hosted the way Copper hosts it.
