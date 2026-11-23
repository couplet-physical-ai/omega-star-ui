# Omega Star architecture

Omega Star is a normal app: a sidebar with six spaces, each with a fixed list of pages
(Dashboard first), one search (⌘K), a slim stage bar saying where you are, and the page. Each
space is one part of the lifecycle (see [`catalog/spaces.json`](../catalog/spaces.json)). Under the
hood every open page or record is a *tab* in the session, so agents (MCP) and the window share one
model; the words on screen never say "tab".

```
┌──────────────────────── Omega Star (one window) ────────────────────────┐
│  React shell (app/src)            │  Feature pages (app/src/pages/*)    │
│  sidebar · stage bar · search ·   │  sheets · CAD · Orb · EMU · canvas  │
│  split · keys                     │                                     │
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

Rust keeps the state. The UI renders the session it is given and asks for changes; it never
edits the session itself. The MCP server applies the same ops, so an agent opening a page and
a person clicking it in the sidebar go through one code path, and the window follows either.

## Session (the one model)

Stored as `session.json` in the app data directory, written atomically after each change.

```jsonc
{
  "version": 1,
  "activeSpace": "manufacturing",
  "layout": "column",            // always "column" (an old "row", tabs across the top, loads as column)
  "sidebarHidden": false,
  "spaces": [
    {
      "id": "manufacturing",     // a catalog space id
      "name": "Manufacturing",
      "icon": "sun",             // a lucide icon name
      "color": "orange",         // one of: orange amber green blue purple pink slate red
      "lifecycle": "02",         // or null
      "pinned": [],              // always empty (pins are gone; kept so older readers load)
      "tabs":   ["t-…"],         // the space's open pages and records, in order
      "activeTab": "t-…",        // or null
      "split": null              // or { "left": "t-…", "right": "t-…" }
    }
  ],
  "tabsById": {
    "t-…": {
      "id": "t-…",
      "page": { "kind": "cad.viewer", "params": { } },   // params: string → string
      "title": "CAD viewer",
      "parent": null,            // the tab it was opened from (a record's origin page), or null
      "createdAt": "2026-10-14T20:00:00Z",
      "lastSeen": "2026-10-14T20:05:00Z"
    }
  },
  "closed": [ /* up to 25 recently closed tabs, newest first: {tab, space, pinned, index} */ ]
}
```

Rules omega-core enforces: a tab id lives in exactly one space's `tabs`; `activeTab` is a tab of
that space or null; `split` names two different tabs of that space; `page.kind` is in
`catalog/pages.json`. Unknown kinds load (a newer build wrote them) but render as a "can't open" page.

**Nav tabs and records.** A space's *nav* is fixed in the catalog (`spaces.json` › `nav`, its
Dashboard `space.home` first, at most six) plus the `global` rows (Home `exodyne.glance`, Activity
`changewatch`, My Tuesday `tuesday.mine`). The first tab of each of those kinds in a space that
isn't a document (`isDoc` / `Catalog::is_doc`: a catalog `record` param set, e.g. a canvas `doc` or
`join`, a CAD `path`) is its **nav tab**: the sidebar row shows it. Every path that opens a page
ends in `tab_open`, which keeps it that way: a nav kind, from any space, from the palette, a page's
`open()`, `omega.open`, a deep link or MCP, shows that one tab in the space whose nav lists it (the
active space for a global row). Bare, it shows the page as left; with params it shows exactly that
view (`landView` / `land_view`: earlier filters such as `site` or `q` go, the page's setup, its
catalog default params like a twin's `url`, stays). `tab_update` still merges.

Every other tab is a **record** (a lot, a unit, a document): Recent lists the newest five, one row
per record, and a space keeps at most eight (`RECORD_TAB_LIMIT`; opening one more closes the least
recently seen into `closed`, never what's on screen). A record has one tab per space too:
`tab_open` of one already open (same kind and catalog `key` params, e.g. `os.entity` type + id,
`recordKey` / `record_key`; every param for kinds without a `key`) shows it, as left, or with
exactly the view asked for; `new: true` opens a second.

**Spaces come from the catalog.** `catalog/spaces.json` is the only source of spaces and their
pages: nobody makes, deletes, renames or reorders one in the app (no `space_create`; `space_delete`
and `space_update` are for the store, tests and MCP only). On load the store reconciles the saved
session with this build's catalog (`session_reconcile`, Rust `ops.rs` and its TS mirror
`omega/ops.ts`, kept in parity by `tests/fixtures/ops`): a catalog space the session lacks is added
where the catalog puts it, showing its Dashboard; a space no longer in the catalog is folded into
the first space (its tabs follow) rather than lost; every pin is unpinned in place; old bookmarks
(and a tab's `bookmark` link) are dropped; the `layout` goes back to column; and the web tabs on
`retiredPinnedSites` (Slack, Gmail and Calendar, which older builds pinned everywhere) are removed,
by exact URL. So a release that changes `spaces.json` shows it to everyone, with their open records
untouched.

**Web tabs** (kind `web`, `params.url`) are live websites in native child webviews. Only agents open
them now (`omega_web_open`); people reach the other Exowatt apps through search's "Other Exowatt
apps ↗", which opens the browser (`shell/external.ts` `openOutside`, Tauri `open_external`). See
docs/agents.md › Web tabs. In a plain browser the page falls back to an iframe. **Easels** are canvas tabs with their own document
(`params.doc`); see Easels below.

## Ops (Tauri commands, same names as MCP tools minus the `omega_` prefix)

Every op returns the whole new session. After any change, Rust also emits the Tauri event
`session` with the session as payload, so every window and the UI stay in step with changes
made by agents.

| Command | Args | Does |
|---|---|---|
| `session_get` | – | the session |
| `catalog_get` | – | `{spaces, pages, apps, global, retiredPinnedSites}` from `catalog/` |
| `tab_open` | `{page, space?, parent?, activate?=true, title?}` | adds a tab (after its parent, else at the end); may close the oldest record over the cap |
| `tab_select` | `{id}` | makes it the active tab, switching space if needed; updates `lastSeen` |
| `tab_close` | `{id}` | removes it, remembers it in `closed`; selects the neighbour |
| `tab_reopen` | – | brings back the newest closed tab where it was |
| `tab_move` | `{id, space, index}` | reorders, or moves to another space (agents only; the UI has no drag) |
| `tab_update` | `{id, title?, params?}` | renames, or stores page state in params (merge) |
| `space_select` | `{id}` | |
| `space_update` | `{id, name?, icon?, color?}` | MCP only (the UI can't rename spaces) |
| `split_set` | `{space, left, right}` / `{space}` with no left/right to clear | |
| `layout_set` | `{sidebarHidden?}` | shows or hides the sidebar (`layout` is ignored) |
| `session_sweep` | `{maxAgeHours, now?}` | the archive: closes records not seen for that long (never a nav tab, never what's on screen); `now` RFC 3339 for tests |
| `session_reconcile` | – | brings the session in line with the catalog (run by the store on load; not over MCP) |
| `space_delete` | `{id, keepTabsIn?}` | kept for the store and tests; not in the UI or over MCP |

`tab_select` also stamps `lastSeen` on the tab it replaces, so the archive counts from when you
looked away. There is no `space_create` (see "Spaces come from the catalog").

Page-specific Rust commands (not session ops):

| Command | Args | Does |
|---|---|---|
| `tool_run` | `{tool, args[], cwd?}` | runs an allow-listed CLI (`orb`) and returns `{code, stdout, stderr}` |
| `file_read` | `{path}` | bytes as base64, for pages that open local files the user picked |
| `file_write` | `{path, base64}` | |
| `mcp_info` | – | `{url, token}` so Settings can show how to connect an agent |
| `webtab_place` / `webtab_hide` / `webtab_close` / `webtab_nav` / `webtab_cover` / `webtab_status` / `webtab_op` / `webtab_script_set` | see `app/src-tauri/src/webtabs.rs` | the native child webview behind a web tab: where it is, its sleep, navigation, and running a page op inside it |
| `omegastar_request` | `{method, path, body?}` | a call to Omegastar (see Connections) |
| `site_ems_request` | `{method, path, body?}` | a call to the configured site's EMS (see Connections) |
| `connections_reset` | – | forgets the cached site-EMS login |

## Omegastar (the shared backend)

Business data (parts, inventory, lots, serials, work orders, faults, people) lives in
Omegastar, one server for everyone. `crates/omega-data` signs in from inside the app (OAuth 2.1
with a loopback redirect; the key goes to the keychain as `omegastarToken`), or uses a key pasted
in Settings › Connections (`omegastarKey`) when nobody has signed in: one identity, two ways in,
and every Rust path that calls Omegastar takes the sign-in first, then the key. It keeps a local
mirror of the types pages render, loaded from disk at start (about 20 ms for 50k rows) and kept
live by a long-poll on `/sync/changes`. Everything else comes from `os_query`, a
stale-while-revalidate cache that deltas invalidate. Rust keeps this state too: the window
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
`os_mirror`). MCP: `omegastar_query`, `omegastar_status`. In the `omegastar` settings block
(`{url, clientId, account}`) only `url` can be set (Settings › Connections); moving it to another
server signs out and forgets the client id, and `clientId`/`account` are written by signing in
and out. `OMEGA_STAR_SERVER_URL` overrides the server. A failed `os_*` command rejects with
`{status, code, message, hint}`, which the window keeps as an `OsError`. The whole contract,
sign-in flow, cache files and troubleshooting are in [omegastar.md](omegastar.md).

**The app gate** (`app/src/shell/AppGate.tsx`, around `<App/>` in `main.tsx`): nothing of the
app renders until Omegastar's Exowatt SSO sign-in is in (`via` `oauth_key`, an `@exowatt.com`
email; in the browser dev build, the dev proxy's key). Until then the window shows only the
sign-in card; another domain or a pasted `omegastarKey` gets "Use your Exowatt account" with
Sign out. There is no skip and no sample data. Signing out, or a 401 from Omegastar (also from
the model-key fetch in [agents.md](agents.md)), brings the gate back.

## The bridge (`app/src/omega`)

Pages and the shell only talk to `omega` (`app/src/omega/index.ts`), never to Tauri directly:

```ts
import { omega } from "../omega";
await omega.open({ kind: "cad.viewer" });          // its nav tab (tab_select), else tab_open
omega.onSession((s) => …);                          // the "session" event
await omega.tool("orb", ["plan", "--json"]);        // tool_run
const tab = omega.tab;                              // in a page: its own tab (via usePage())
```

In a plain browser (`npm run dev:web`, or a page deployed to `*.apps.exowatt.com`) the bridge
falls back to an in-page implementation of the same ops kept in `localStorage`, so the whole
shell and every page run without Tauri. `tool_run` and file access report "needs the desktop
app" there. The production web app at `omegastar.exowatt.com/app/` is described in [`web.md`](web.md).

## Pages

A page is a React component registered in `app/src/pages/registry.ts` under its catalog `kind`:

```ts
export interface PageProps {
  tab: Tab;                                  // its tab (id, title, page.params)
  space: Space;
  setParams(p: Record<string, string>): void // persist small state in the tab (tab_update)
  setTitle(t: string): void
  open(page: PageRef): void                   // a nav page (bare, or with a view) goes to its one tab (openNav);
                                             // a record opens under this page, or shows its open tab
}
```

The shell around a page (`app/src/shell/`):

- **Sidebar** (`Sidebar.tsx`, `nav.ts`): Omega Star, Search (⌘K), Home, the six spaces as an
  accordion (click: its Dashboard; the one you're in shows its nav rows, then **Recent**, the five
  newest records with ×, hidden when empty), Activity and My Tuesday, the update pill, the
  connection pill and the account row. The page in front is lit; a record lights the page it came
  from (`originKind`: up its `parent` trail to the first nav tab). Narrow windows (< 900 px,
  `narrow.ts`) draw it as a drawer behind `NarrowBar`'s menu button.
- **Stage bar** (`Stage.tsx` `StageBar`): `Space › Page`; a record adds `‹ Back` (its parent tab,
  else its origin page) and `Space › Origin › Record`; the space goes to its Dashboard. Right: Copy
  link and the agent pane. Never a title: each page draws its own `PageHeader` under it.
- **Search** (`Palette.tsx`, ⌘K and ⌘T): Recent records, pages as "Space › Page" (plus Home,
  Activity, My Tuesday), Omegastar records (`useRecordSearch`), a few commands, then "Other Exowatt
  apps ↗" (catalog apps with a URL and no page of ours). No address entry, no web search.
- **Row menu** (`Menus.tsx` `rowMenu`): Copy link, and Close on a Recent row.
- **Settings** (`settings/`): General (Account, Appearance with the sidebar's style, the opt-in
  galaxy, its width and how long Recent keeps a record; Keyboard), Advanced (Connections, Passwords,
  Intelligence, Agents/MCP, Jev) and Omega Star (Updates, About; in a browser, where links open).
  One-line rows. Old ids still open: `tabs` → Appearance, `links` → About.

Pages are web code (React + TypeScript). Heavy state (a sheet's cells, a model file) lives in
the page's own storage (`app/src/omega/store.ts`, a keyed blob store: IndexedDB in the page,
files under the app data dir later); `params` holds only small things like a file path or a
camera.

## Easels (canvas documents) and their storage

A canvas tab shows one document: `params.doc` (an easel made with New Easel / `omega_easel_new`,
`c-…`) or, for tabs from before, the tab's own id. Documents and the easel registry (`{id, name,
createdAt, updatedAt}`) live in the page store on this machine behind
`app/src/pages/canvas/storage.ts` (`CanvasStorage`: `list`, `ensure`, `rename`, `remove`, `load`,
`save`; `LocalCanvasStorage` over `omega/store.ts`, keys `canvas/<doc>` and `canvas/registry`).
Closing an easel's tab keeps the document; `easel_delete` forgets it. Today's easels are archived
with the other today tabs (the document stays and can be reopened from the reopen list or listed
with `easel_list`).

Collin wants easels "powered by the new AWS Omega Star cloud" (Felipe's hosted Omegastar,
`crates/omega-data`). Nothing calls it yet: a backend implementing `CanvasStorage` and installed
with `setCanvasStorage` would need, on Omegastar, what Copper Cloud offers canvases —
`GET /v1/canvases` (the registry), `POST /v1/canvases {name}`, `PATCH /v1/canvases/:id {name}`,
`DELETE /v1/canvases/:id`, a document read/write (`GET`/`PUT /v1/canvases/:id/doc`: the Yjs snapshot
plus updates, as `CanvasDoc`), and for live collaboration a y-websocket relay at
`/v1/canvases/:id/ws` — the registry and document calls are enough for sync-on-open/close.

## Connections (Omegastar and a site's EMS)

The Deployment space's Commission and Sites pages talk to two outside services. The webview can't
call them itself (Omegastar sends no CORS headers, a site EMS is often `https://<ip>` with its own
certificate, and keys stay in the keychain), so Rust carries the calls
(`app/src-tauri/src/connections.rs`, pure helpers in `crates/omega-core/src/connect.rs`):

| | Omegastar | Site EMS (site-controller) |
|---|---|---|
| Settings | `omegastar.url` (default `https://omegastar.exowatt.com`, the same URL the data client uses) | `siteEms.url` (e.g. `https://203.0.113.17/site-api`), `siteEms.auth`, `siteEms.email`, `siteEms.acceptSelfSigned` |
| Secret | the sign-in (`omegastarToken`), else the pasted `omegastarKey`, sent as `Authorization: Bearer` | `siteEmsPassword` (login), or `siteEmsApiKey` (`exwk_…`) as `X-API-Key` |
| Login | – | `POST /api/v1/auth/login {email, password}` → `access_token`, cached in memory until `expires_at` (30 min if absent), signed in again once on a 401 |

- Paths must start with `/api/v1/`. Methods are GET, POST, PUT, PATCH and DELETE.
- Timeouts are 8 s to connect, and 20 s overall for Omegastar, 60 s for a site EMS (a loaded site
  controller takes 10 s or more to answer an enrollment, which waits for the unit's first read).
- Answers come back as `{status, body, contentType, ms}`.
- Failures come back as `{status, code, message, hint, body?, ms}`:
  - From Omegastar's `{error: {code, message, hint}}`, or from FastAPI's `detail` (a string, an
    object, or a 422 list).
  - Transport failures get the codes `timeout`, `tls`, `unreachable` and `network`, each with a
    hint for that service.
  - A missing URL or key gives `not_configured`.
- Logs show the method, the path, the status and the time (failures too, with their code), never
  headers, bodies or keys.
- `acceptSelfSigned` uses a separate client for that host only, and that client follows no
  redirects.
- In a plain browser these calls fail with `needs_desktop`; every page shows a sign-in state (never
  bundled data). The web app reaches Omegastar only: Commission scans there and the site relay enrolls.

`commission.mode` is kept in settings for compatibility and ignored: Commission and Sites are live only. `commission.operator` is shown for the scan; Omegastar records the key's
actor as the operator. `commission.gps {lat, lon}` is the default position for desktops without
location services.

### Commission and Sites (`app/src/pages/commission/`)

**`deploy.commission`** runs one scan as a stepper (`flow.ts`, a pure state machine).

| Step | Call |
|---|---|
| Parse | `p3Qr.ts`: `exowatt://p3-v<maj>-<min>-<patch>-<yyyymmdd>-<SERIAL>`, offline |
| Resolve | `GET /api/v1/p3/resolve?qr=` → `exowatt.p3-provisioning/v1` |
| Locate | browser geolocation (sent as source `phone`), else Settings › default position (`manual`), else none (GPS-FIX stays open) |
| Record scan | `POST /api/v1/provisionings/{id}/scan {qr, gps, device: {kind: "desktop", id, app}}` (Omegastar records the key's actor as the operator) |
| Enroll | site EMS `GET /api/v1/enrollments/capabilities` (checks the site, protocol and contract first), then `POST /api/v1/enrollments` with the scanned doc → `exowatt.p3-enrollment-result/v1`. If that says `connected: false`, it checks `GET /api/v1/enrollments/{serial}` (every 3 s, up to 2 min live) and once the unit is online enrolls the same doc again (`unchanged`, `connected: true`) |
| Link back | `POST /api/v1/provisionings/{id}/enrolled` with that result, then `GET /api/v1/commissionings/{id}` and `GET /api/v1/provisionings/{id}` for the checklist and status |

- Every step is safe to repeat. A failed step shows the server's message and hint, and offers
  Retry from that step.
- Omegastar passes EMS-ONLINE and completes the commissioning only from a connected result, so
  Enroll waits for one before Link back. A unit still not online after the wait links back with
  EMS-ONLINE open: the run ends "Enrolled · EMS-ONLINE open" (never "Commissioned"), and Run again
  from Enroll (`commission_continue {from: "enroll"}`) finishes it once the PLC answers.
- Locate waits 1.5 s for location services when Settings has a default position (6 s without):
  the macOS webview never answers a location request, so a long wait cost every scan.
- The site controller sends errors as FastAPI `detail` text. `explainSiteError` (`flow.ts`) names
  the common ones: `endpoint_taken`, `wrong_site`, `unsupported_contract`,
  `outside_site_network`, `system_id_taken`, `enrolled_as_other` and `ems_unavailable`. Each
  gets a hint saying what to change and where.
- "Step through" pauses before each call.
- Runs persist per tab in the page store (`deploy.commission/<tabId>`): the current run and the
  last 20.
- The Payload disclosure shows every call as sent and received.
- The camera button uses `getUserMedia` and the bundled `jsqr` (WKWebView has no
  `BarcodeDetector`).
- `app/src-tauri/Info.plist` carries the camera and location usage strings.

**`deploy.sites`** lists `GET /api/v1/sites`, then a site's `GET /api/v1/provisionings?site_id=`
(serials and functional locations fill in serial, slot and module). Both follow `next_cursor`
(up to 25 pages of 200): a site with soak runs has hundreds of retired rows. It has status and Sim/Real
filters and a row per unit with its `qr.svg` label. "Commission this unit" opens Commission with
`params.qr`.

`demo.ts` is the tests' simulated Omegastar and site EMS (never shown in the app), built from the
PLAN.md examples, scenario `p3-qr-sim`. It has two sites and eight P3-QRSIM units, and each unit
shows one path: clean, already enrolled, a timeout that a Retry clears, a 409 `endpoint_taken`,
retired, a PLC slow to come online (online on the second check), wrong site, and unknown.

### Procurement pages (`app/src/pages/sheets/`)

Inventory and Inbound & receiving render the Omegastar mirror (`omega/data`): they open from
memory, follow `os_delta` live, and write through `os_write` with optimistic rows that show as
pending (`usePending`) until Omegastar answers. Neither has a sample mode; signed out, the
sign-in card stands in.

**`inventory.sheet`** (`InventoryPage.tsx`, `inventory/`) joins `parts`, `stock_levels` and
`locations` from the mirror, by part or by part × location (a warehouse covers its bins).

- Status compares the part's total with `attrs.reorder_point` (Low at or under it, Out at 0).
- A count is an `adjust` stock move for the difference from Omegastar's quantity now:
  `recordCount` reads the level fresh (`GET /stock-levels?part_id&location_id&lot_id|serial_id`,
  `maxAgeMs: 0`), then posts `POST /stock-moves {id: <UUIDv7>, kind: "adjust", qty: |difference|,
  to_location_id (more) | from_location_id (fewer)}`. Equal is no move; nothing is written over.
- The reorder point is `PATCH /parts/{id} {attrs}`. Attrs are replaced whole, so
  `setReorderPoint` reads the part fresh and keeps the other attrs and the value's type.
- Count import (`.xlsx`/`.csv`) previews the adjust moves, then records them in order.
- The part panel shows stock by lot or serial, the latest scans (`GET /scans`) and InvenTree's
  live view (`GET /parts/{id}/inventree`) in a separate, read-only panel.
- The toolbar wears "Live · Omegastar <host>" and a refresh (`os_sync_now`). A failed sync
  shows the error card (message, status · code, hint, Retry and Settings) over the last good rows.

**`procurement.orders`** (Purchase orders, `OrdersPage.tsx`, `orders/`) keeps local purchase
requests per tab (Omegastar has no purchasing area yet). **`procurement.inbound`** (Inbound &
receiving, `InboundPage.tsx`, `inbound/`) lists Omegastar lots by NetSuite PO reference with
Receive / Release / Quarantine through the lot endpoints.

Both show each part line's **InvenTree (warehouse)** group, read-only (`live/inventree.ts`,
`live/Warehouse.tsx`): InvenTree's on hand, supplier · SKU · MPN and an "Open in InvenTree" link.

- A lot's part: `GET /parts/{id}/inventree`. A bare part number (a local request line):
  `GET /integrations/inventree/parts?q=` for the exact IPN, then its `in_stock`, or
  `GET /integrations/inventree/stock?part_id=&limit=200&offset=` summed over `next_offset`.
- Read only for rows on screen (the tables are virtualized), at most 4 at once, kept for the
  session. A 503 `integration_not_configured` turns the group off for the session; a 502/504
  `integration_upstream` shows "InvenTree unavailable" and asks again after a minute. Neither
  blocks the page.

**`procurement.zip`** (My Zip, `app/src/pages/zip/`) is the signed-in person's own Zip, read
through Omegastar (`/api/v1/zip/me/*`, `zip/api.ts`): a summary strip with Sync now (a spinner only
while the `POST /zip/me/sync` is in flight), approvals waiting on me (direct or through a queue),
my requests and my POs, and a detail pane (approval chain, comments, lines, receipts, invoice status).
It never writes to Zip: every action is "Open in Zip" (`openOutside`). No Zip account, Zip not
configured, a service key (`requires_person`) and an older server without the routes each get one
line. The same reads add a little Zip elsewhere (`zip/integrations.tsx`), each failing quiet so the
page renders as before: a Zip dot on a matching Purchase orders row and a Zip section in its panel
(`GET /zip/me/matches`, else a join on PO number / NetSuite PO), my Zip receipts on Inbound's PO
panel, and one line on Home when approvals or open requests wait.

### Home (`app/src/pages/glance/`)

**`exodyne.glance`** is Home, a global row at the top of the sidebar (it opens in the space you're in). It reads Omegastar live only (`omegastarReady`
in `omega/osRest.ts`); signed out, without a key or offline it shows a sign-in or error state, never
bundled data. Nothing has a route of its own; it is summed up in the page.

| Section | From |
|---|---|
| The P3 lifecycle rail: planned, built, shipped, installed, commissioned, online | `GET /serials?part_id=` for the parts Omegastar flags `attrs.unit_kind = "p3"`, `GET /commissionings` (complete), `GET /ems-links` (active), `GET /installed-assets` (site). A complete commissioning with an active EMS link is Online; without one, Commissioned; otherwise the serial status decides (in_build counts as Planned, tested as Built; returned and retired are off the rail) |
| What feeds Omega Star | `GET /audit/head`, then `GET /audit?after_seq=` read back from the head 200 rows at a time (five pages at once) until an hour is covered, at most 25 pages; `GET /agents` for names. `catalog/feeds.json` lists the workstreams and the rules that put an audit row in one: the first rule whose agent matches and whose other tests hold (entity types; any of site code prefix, scenario prefix, code prefix). `is-deployment-sim` is split: rows at an `X04R1-WIR-` site, with a `wiring-bench` scenario or an `X04R1-` code are Wiring as code; its connections Cable schedule; its stock moves Logistics; the rest Construction. Health: active under 15 min, idle under 2 h, quiet after |
| Site live (one line per reachable site EMS) | `/systems/status` (units online, kW, average SOC) and `/site/power-flow` (the policy decision in a few words, from its active rule or warm-up state; the full headline on hover); each unit opens the Unit page. Units whose EMS link points at a site no controller here answers for are counted in one quiet line |
| Needs attention (at most three lines) | `GET /faults?status=open` and `acknowledged`, units Installed but not commissioned, `GET /connections` without a cable part |

### Unit (`app/src/pages/unit/`)

**`deploy.unit`** (`params.serial`: a serial id or number; or `params.fl`: a slot; or `params.system`
+ `params.ems`: a controller system) shows one P3 across the systems it lives in. Read-only.

- **Omega Star**: the serial and its part, `GET /ems-links?serial_id=`, `/commissionings?serial_id=`,
  `/installed-assets?serial_id=&current=true`, `/provisionings?serial_id=` (site, slot), the site's
  functional locations and the slot's connections (its cables).
- **Which controller**: the active EMS link, else the provisioning's `ems_system_id`, else the
  naming convention `p3-<serial in lower case>` looked up in each reachable site EMS's
  `/systems/status`. The page says which it used, and says so when the link points at a site this
  window doesn't reach (the desktop app reaches the one site EMS in Settings › Connections; the dev
  proxy reaches every loopback controller).
- **Live** (every 4 s while the tab is shown and the window visible): `/systems/status`,
  `/systems/{id}/metrics`, `/systems/{id}/diagnostics`, `/site/power-flow` (policy headline,
  blockedReason, this unit's attribution) and `/commands?system_id=`. `model.ts` turns them into one
  state sentence ("Online · running · making 4.2 kW · battery 63 % · 4 of 4 hives tracking the sun";
  "Online · initializing · waiting to start: nothing has commanded it yet"; "Offline since 18:40 (no
  data from the controller)"), tiles (PCU, output, storage, each `HiveNN_*` hive, controller, plant
  sensors) whose raw signals open in a table with readable labels, and power and battery sparklines
  kept in memory for about six minutes.
- **Words** come from the PLC's enums in `catalog/nebula_v1.json`, copied from the site-controller's
  `nebula_v1/plc_tags.json` (a test compares them when that file is on the machine): `machine_status`
  (SystemStatus), `ModeActual` ("Charging thermal storage while generating, 17.7 kW") and
  `ModeSubState`, each hive's `State`, and the engine's `PCU_Engine_ControlState` (diagnostics
  telemetry; `/metrics` `engine_status` is never filled for nebula, so an absent state reads "engine
  state not reported", never "off").
- **Illustrative values**: the simulator leaves hive az/el/state, engine telemetry and alarms at 0;
  the `exodyne-ems-day` driver writes them, derived from sim power, SOC and the sun. The hive and
  engine tiles of a unit the driver drives say "illustrative (sim driver)": the units listed in its
  `driver-state.json` (dev proxy), else, where that file can't be read, the units on
  `site-exodyne-local`, the only site it drives.
- **Log**, newest first, filterable by source, read again every 30 s: Omega Star (serial audit,
  faults, scans, measurements, commissioning checklist), EMS (`/alarms?system_id=`, `/events` for this
  system, `/logs?system_id=`), wiring (faults on the unit's slot from a wiring scenario), commands, and
  the sim driver's journal (`/__dev/simlog`: each command it sent with its reason, and its scripted
  misaims, trips and resets).
  `/logs` needs a key with `can_view_logs`; without one the page says so.

### The dev proxy (`app/devProxy.ts`, dev server only)

`OMEGA_DEV_PROXY=1 npm run dev` mounts a middleware on the dev server: `/__dev/simlog?system_id=` and
`/__dev/sim/state` (the exodyne-ems-day driver's `events.jsonl` and `driver-state.json`, read-only,
from `OMEGA_DEV_SIM_DIR`, default `~/projects/exodyne/.scratch/ems-day`), `/__dev/status` (on, the
Omegastar host, the reachable ems_site_ids; never a key), `/__dev/omegastar/*` → the loopback
Omegastar's `/api/v1/*`, `/__dev/ems/<ems_site_id>/*` → that site EMS's `/api/v1/*`. It reads
`~/.config/exodyne/*.env` (KEY=VALUE, never executed): Omegastar from the file whose `OMEGASTAR_URL`
is `OMEGA_DEV_OMEGASTAR_URL` (default http://127.0.0.1:8080), key `OMEGA_DEV_OMEGASTAR_KEY` (default
`OMEGASTAR_KEY_ORB_OMEGASTAR`); a site EMS from each file with `EMS_SITE_URL`, `EMS_SITE_ID` and a read
key (`EMS_SITE_API_KEY`, else a non-operator `*_API_KEY`). Loopback targets only; GETs only unless
`OMEGA_DEV_PROXY_WRITES=1` (Omegastar only). `connect.ts` asks `/__dev/status` once before the app
renders (`probeDevProxy`, only on the dev server and outside Tauri) and then routes calls through it;
otherwise calls behave as before.

### Wiring & cables (`app/src/pages/wiring/`)

**`deploy.connections`** reads one site's cable runs live from Omegastar only (signed out: a sign-in
state; `commission.mode` does not apply). It opens on the site of the newest run
(`GET /api/v1/connections?limit=1`).

| Reads (paged by `next_cursor`, 200 a page) | Used for |
|---|---|
| `GET /api/v1/sites` | the site picker |
| `GET /api/v1/connections?site_id=` | the runs: from/to functional location and port, `cable_class`, `status`, `length_m`, `source_status`, `cable_part_id`, `scenario`, `route` (`simulated`, `spec_id`, `spec_pending`, `trench_codes`) |
| `GET /api/v1/functional-locations?site_id=` | names, kinds and parents (the diagram's columns and folding) |
| `GET /api/v1/sites/{id}/bom` | Cable to buy: connection lines (per cable part, or per class while the spec is open), then the site kit's released lines and slot counts, folded; a 404 (older server) hides it |

- The page leads with one sentence (runs, units, length, how many are pulled, whether cable specs
  are waiting on electrical design), one bar for planned → pulled → terminated → tested, and the
  caveats once (simulated, scenario tags, where lengths come from).
- The diagram (`graph.ts`, pure) puts places in columns by kind and names them first ("Unit C0 ·
  Hive 2", "AC combiner"), the code under the name. It is bundled: a unit's hives, PCU and TES fold
  into the unit and P3 units into their sub-block, with a count; a click opens one (params.open).
  One line is drawn per pair of places and class, with a count badge when it carries several runs.
  Plane tabs (All, Power, Network, Control, Ground) pick the runs; a site wired on more than two
  planes opens on Power. Each class keeps one colour and one dash, light and dark.
- The table is grouped by unit (else sub-block, else site-wide) and folded; a run shows only what
  the header doesn't: a resolved cable part, a length that isn't illustrative, a status past planned.
- A run without `cable_part_id` is "waiting on electrical design", never a part.
- Tests read a fake Omegastar (`__tests__/fakeOmegastar.ts` over `__tests__/fixtures/`, a devbox
  capture); no app code imports it, so the bundle has no sample data.

### EMS (`app/src/pages/ems/`)

**`ops.ems`** (Operations) is an overview of the EMS fleet, read through Omegastar's EMS gateway, which reads
cloud-EMS (`src/integrations/ems/`). It is read-only: no button acts on a site. The site's cloud-EMS console is a
plain link out, and Fleet in 3D (`emu.global`) is one click away.

| Read (`omega/data` `useQuery`, asked again every 30 s while shown) | Used for |
|---|---|
| `GET /api/v1/ems/sites` | the fleet: counts by health, SLA period, freshness of each source, one row per site, worst health first |
| `GET /api/v1/ems/sites/{site_id}` | one site (`params.site`): standing and reasons, last hour, fault codes, systems, SLA, last 24 hours |

- State is a dot and the word's text colour (`parts.tsx` `State`); there are no pills, tinted boxes or coloured
  borders. Nothing moves unless data changed. A refresh that returns the same values redraws nothing.
- SOC is two numbers: thermal (`soc_thermal_pct`, the P3s' TES beds) and electrical (`soc_electrical_pct`, BESS).
  They are never averaged. Power and SOC are hourly means of the latest metered hour, labelled with that hour.
  A heartbeat-only site (`power: null`) shows "—", never 0. Heartbeat age is liveness, not telemetry.
- The header says when the fleet was fetched ("Fetched 20 s ago from cloud-EMS"). It names each stale or
  failed source in words, and says so when the last refresh failed and older data is shown.
- A 503 `integration_not_configured` (the gateway has no cloud-EMS client secret) shows a calm "EMS gateway
  not configured". A 404 on `/ems/sites` means a server without the gateway.
- The last 24 hours are two small static plots, each with one axis: delivered kW, and SOC % with thermal
  and electrical as separate series. A missing hour breaks the line. "Hourly values" shows every hour as a table.
- Pure words and geometry are in `model.ts`, tested in `model.test.ts`. The page test uses `model.fixture.ts`,
  and the page tools (`ems_fleet`, `ems_site`, `ems_open`) read the same routes.

## The sidebar's foot: Activity, My Tuesday and the account row

The sidebar's foot (`app/src/shell/Sidebar.tsx`), under the spaces: **Activity** and **My Tuesday**
(the catalog's `global` rows after Home), the update pill, the connection pill (only when the data
isn't live), then the **account row** (`app/src/shell/account/`): the person signed in to
**Omegastar** (the app's one identity, see "Account" below): a round picture (or initials on the
space's colour) carrying Omegastar's sync dot (green live, amber offline, grey signed out) and their
name, with email and sync state in the tooltip, and a menu (name/email/sync, Open Bingo profile,
Account settings, Sign out of Omegastar). Signed out of Omegastar (the app gate normally prevents it)
it shows Omegastar's own **Sign in with Google**. The Settings gear sits at the row's far right.
Lifecycle numbers ("01"…"04") are kept in the data (`lifecycle`, for tools and the quiet line
between Operations and R&D) but are never drawn.

## Account (Omegastar), and the picture from Bingo

There is one account: **Omegastar's** Exowatt Google SSO (`crates/omega-data`, `os_*` commands,
`useOsStatus`; `docs/omegastar-ui.md` at the repo root), which is also the app's gate.
`app/src/shell/account/identity.ts` (`useIdentity`) is what the account row, the top-bar pill and
Settings › Account show: name and email from Omegastar (the name from the mirrored `people` row).
Omegastar copies Bingo's people **without pictures**, so the picture comes from **Bingo**,
Exowatt's people directory (`https://bingo.apps.exowatt.com`, docs at `bingo.docs.exowatt.com`),
for the Omegastar account's email; otherwise initials. "Open Bingo profile" goes to
`/people/<id>` (the connected Bingo profile, else the people row's `bingo_id`), else Bingo's
directory searched by email (`/?q=<email>`).

**One login.** Bingo needs no sign-in of its own: it follows the Omegastar sign-in.
`crates/omega-account` holds the logic (Bingo client, `account.json` profile, picture cache, MCP
tools); `app/src-tauri/src/account.rs` wires it, and `omegastar.rs`'s `IdentityHook` hands it every
`os_status` (the last one replayed if the account starts later).

- **Connect** (`Account::follow` → `Account::connect`, no window): once Omegastar is signed in,
  Rust gets this computer a read-only key from Bingo's anonymous agent-key endpoint
  (`POST /api/agent/api-key {name: "Omega Star · <hostname>"}`; the key belongs to a synthetic
  service account, never a person, see bingo.docs.exowatt.com/agent-api-keys) unless the keychain
  already has one, then reads `GET /api/v1/people/by-email/<Omegastar email>` with it: name, person
  id, picture. Nobody in Bingo with that email (404): connected, no picture. Slack originals are
  fetched at 192 px (`_original` → `_192`).
- **Storage**: the key is the `bingoKey` secret (OS keychain, write-only over MCP); the profile
  (name, email, role, person id, picture URL, key id/name/prefix, whether it is an agent key) is
  `account.json` beside `session.json`; the picture is fetched by Rust, cached in
  `account-picture.json` and handed to the window as a `data:` URL.
- **Refresh**: the person by email again, at launch and daily. 401 (the key was revoked): a new
  key, if Omegastar is signed in; offline keeps the account.
- **Signing out of Omegastar** (status signed out with no account left) takes the Bingo profile
  and picture with it. The agent key stays: it isn't the person's, a read key can't revoke itself,
  and the next sign-in reuses it instead of leaving another key behind. A refused token or an
  unreadable keychain (signed out, account kept) leaves Bingo alone.
- **Disconnect** (Settings › Account › Profile picture from Bingo; `omega_account_sign_out`):
  forgets the key and profile and writes `bingo-off`, so following Omegastar leaves Bingo alone
  until **Connect Bingo** (`account_sign_in`, `omega_account_sign_in`) removes it and connects
  again. A personal key (from the fallback window) is also revoked: over the API if allowed, else
  from a hidden window with no Tauri access and the SSO session, else the person is told to revoke
  it under Bingo › Keys.
- **Fallback window**, only from an explicit Connect Bingo when Bingo won't hand out an agent key
  (the edge stops letting the anonymous route through): "Sign in to Bingo" (window
  `bingo-signin`, 480×640, desktop Safari user agent so Google allows OAuth) opens Bingo's own page.
  After SSO, a script run on each Bingo page load reads `GET /api/v1/me` with the page's session and
  mints a personal read key (`POST /api/v1/api-keys {name, scopes: ["read"]}`), then hands it to
  Rust with `plugin:bingo|signed_in`. That one command is the only thing reachable from the remote
  origin: a Tauri remote capability (`capabilities/bingo-signin.json`) grants exactly
  `bingo:allow-signed-in`, for that window and `https://bingo.apps.exowatt.com/*` only; the command
  lives in an inlined plugin (`build.rs`) so the app's other commands stay outside the ACL. Rust
  keeps the key only after Bingo accepts it on `/api/v1/me`.
- Window side: `account_status`, `account_sign_in`, `account_sign_out`, `account_refresh` and the
  `account` event (`connecting` while it connects); the line in Settings › Account. Both re-read
  from Rust when the page loads, so a webview reload shows the same sign-in. In a plain browser
  Connect is disabled (there is no fake account; tests use `__setAccountForTest`).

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
