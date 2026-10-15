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
│  tools:      allow-listed local CLIs (orb) for helper-backed pages      │
└─────────────────────────────────────────────────────────────────────────┘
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
| `omegastar_request` | `{method, path, body?}` | a call to Omegastar (see Connections) |
| `site_ems_request` | `{method, path, body?}` | a call to the configured site's EMS (see Connections) |
| `connections_reset` | – | forgets the cached site-EMS login |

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

## Connections (Omegastar and a site's EMS)

The Deployment space's Commission and Sites pages talk to two outside services (Inventory reads and
counts Omegastar's stock the same way). The webview can't
call them itself (Omegastar sends no CORS headers, a site EMS is often `https://<ip>` with its own
certificate, and keys stay in the keychain), so Rust carries the calls
(`app/src-tauri/src/connections.rs`, pure helpers in `crates/omega-core/src/connect.rs`):

| | Omegastar (system of record) | Site EMS (site-controller) |
|---|---|---|
| Settings | `omegastar.url` (default `https://omegastar.exowatt.com`) | `siteEms.url` (e.g. `https://203.0.113.17/site-api`), `siteEms.auth`, `siteEms.email`, `siteEms.acceptSelfSigned` |
| Secret | `omegastarKey`, sent as `Authorization: Bearer` | `siteEmsPassword` (login), or `siteEmsApiKey` (`exwk_…`) as `X-API-Key` |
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
- In the browser fallback these calls fail with `needs_desktop`; the pages then run in demo mode.

`commission.mode` is `auto | demo | live`. Auto means live once the desktop app has both URLs and
keys, otherwise demo. `commission.operator` is shown for the scan; Omegastar records the key's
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

**Demo mode** (`demo.ts`) is an in-browser Omegastar and site EMS built from the PLAN.md
examples, scenario `p3-qr-sim`. It has two sites and eight P3-QRSIM units, and each unit shows
one path: clean, already enrolled, a timeout that a Retry clears, a 409 `endpoint_taken`, retired,
a PLC slow to come online (online on the second check), wrong site, and unknown. Its state lives in localStorage
`omega.commission.demo.v1`, and the page wears a Demo badge.

### Inventory (`app/src/pages/sheets/inventory/`)

**`inventory.sheet`** reads Omegastar once Settings › Connections has its URL and key
(`omegastar.ts`; `commission.mode` applies the same way: demo keeps the sample, live forces
Omegastar). Without them, or in a browser, it shows the generated sample (`data.ts`) with its
"Sample data" pill; live it wears "Live · Omegastar <host>".

| Reads (all paged by `next_cursor`, 200 a page) | Used for |
|---|---|
| `GET /api/v1/stock-levels` (non-zero) | one row per part, location and lot; a serialized part's units at one location share a row |
| `GET /api/v1/parts` | part no., name (Description), `part_class` (category), `attrs.uom`, `attrs.reorder_point`; a part with a reorder point and no stock gets an Out row |
| `GET /api/v1/locations` | bin = the location's code, warehouse = the top of its parent chain |
| `GET /api/v1/lots` | lot code and status (shown when not `received`) |
| `GET /api/v1/scans` (newest 1,000) | RFID last seen: the lot's (or serials') newest scan, by `meta.agent`, else the agent's name |
| `GET /api/v1/agents` | names for scans without `meta.agent` |

- Reserved is — (Omegastar has no reservations), so Available = On hand. Status compares the
  part's total across locations with its reorder point.
- Search, filters and sort run in the page over the whole set (the API has no search for stock).
- **Editing On hand records a count**: the page reads the lot's level at that location now
  (`GET /stock-levels?lot_id&location_id`), then posts `POST /api/v1/stock-moves {id: <UUIDv7>,
  kind: "adjust", lot_id, qty: |difference|, to_location_id (more) | from_location_id (fewer),
  reference: "cycle-count · Omega Star Inventory: counted N, was M"}`, the same shape Omegastar's
  own demo uses for a cycle count. The stock never gets a number written over it.
- Serialized rows and Out rows without stock are read-only (each unit moves on its own; stock
  arrives with a receive move). Import is off live; Export adds a Lot column.
- A failed read shows the error's message, code and hint with Retry and Settings › Connections.
- The page and its tools share one in-memory copy, so a tool's count shows on an open page.

### At a glance (`app/src/pages/glance/`)

**`exodyne.glance`** is pinned first in every space, so a space opens on it. It reads Omegastar once
Settings › Connections has it (as Inventory does), else a capture of the devbox server (`demo.ts`,
times read from the capture). Nothing has a route of its own; it is summed up in the page.

| Section | From |
|---|---|
| The P3 lifecycle rail: planned, built, shipped, installed, commissioned, online | `GET /serials?part_id=` for the parts named in `catalog/feeds.json › p3Parts`, `GET /commissionings` (complete), `GET /ems-links` (active), `GET /installed-assets` (site). A complete commissioning with an active EMS link is Online; without one, Commissioned; otherwise the serial status decides (in_build counts as Planned, tested as Built; returned and retired are off the rail) |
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

**`deploy.connections`** reads one site's cable runs once Settings › Connections has Omegastar's URL
and key (`commission.mode` applies as for Inventory). It opens on the site of the newest run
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
- Demo mode (`demo.ts`) answers the same GETs from `fixtures/omegastar-local.json`, a capture of the
  devbox server's two simulated sites (≤ 60 runs each), wearing a Demo badge.

### O&M board, live (`app/src/pages/ops/live.ts`, `LiveBoard.tsx`)

**`ops.board`** shows Omegastar's open work once Settings › Connections has its URL and key (as for
Inventory); otherwise, and in a browser, it keeps the tab's own board with its sample seed.

| Reads | Cards |
|---|---|
| `GET /api/v1/faults?status=open` / `acknowledged` / `closed` (closed: the newest page) | a fault: title, site code, functional location code (`GET /functional-locations/{id}`), source (EMS, robot, sim, person, test), severity, code, scenario, opened/closed |
| `GET /api/v1/work-orders` | a work order: number and notes, opened/finished |
| `GET /api/v1/sites` | site codes and names |

- Three columns: Needs attention (open and acknowledged faults, work orders not started), In progress,
  and Done (closed or finished in the last 24 h, folded to a count). Open work sorts by severity, then
  age. The page's one sentence counts them.
- Cards lead with a plain title ("Build P3-SIM-0006" for a simulated build) and a source icon (robot,
  EMS, simulation, person, work order), the code under it; simulated work wears a small "sim" tag
  (the scenario in its tooltip), and more than three simulated builds in a column fold into one card.
- A card moves only along its lifecycle, through its action route: a fault is acknowledged
  (`POST /faults/{id}/acknowledge`) or closed (`/close`); a work order is started (`/work-orders/{id}/start`)
  or completed (`/complete`). The buttons on the card and `ops_move` do the same; `ops_add` and
  `ops_update` refuse while the board is live.

## The sidebar's foot: the account row and the Spaces Manager

The foot of the sidebar (`app/src/shell/Sidebar.tsx`) has two parts. On top, the **account row**
(`app/src/shell/account/`): the signed-in person's round picture (or initials on the space's
colour) and name, with their email in the tooltip and a menu (name/email, Open Bingo profile, Sign
out); signed out, a "Sign in with Google" button. The Settings gear sits at the row's far right.
Below it, the **Spaces Manager** (`.spaces-manager`): the active space's title — just the title,
wrapping rather than cut short, no lifecycle number and no icon — above the space chips (the chips
carry the icons). Lifecycle numbers ("01"…"04") are kept in the data (`lifecycle`, for tools) but
are never drawn: the home rail and hero tile show the space's icon, eyebrows its short name.

## Account (Bingo)

Who is signed in comes from **Bingo**, Exowatt's people directory
(`https://bingo.apps.exowatt.com`, docs at `bingo.docs.exowatt.com`), behind the platform's Google
SSO. `crates/omega-account` holds the logic (Bingo client, `account.json` profile, picture cache,
MCP tools); `app/src-tauri/src/account.rs` holds the windows.

- **Sign in**: "Sign in to Bingo" (window `bingo-signin`, 480×640, desktop Safari user agent so
  Google allows OAuth) opens Bingo's own page. After SSO, a script run on each Bingo page load reads
  `GET /api/v1/me` with the page's session and mints a read key "Omega Star · <hostname>"
  (`POST /api/v1/api-keys {name, scopes: ["read"]}`), then hands it to Rust with
  `plugin:bingo|signed_in`. That one command is the only thing reachable from the remote origin:
  a Tauri remote capability (`capabilities/bingo-signin.json`) grants exactly
  `bingo:allow-signed-in`, for that window and `https://bingo.apps.exowatt.com/*` only; the
  command lives in an inlined plugin (`build.rs`) so the app's other commands stay outside the ACL.
  Rust keeps the key only after Bingo accepts it on `/api/v1/me`.
- **Storage**: the key is the `bingoKey` secret (OS keychain, write-only over MCP); the profile
  (name, email, role, person id, picture URL, key id/name/prefix) is `account.json` beside
  `session.json`; the picture is fetched by Rust, cached in `account-picture.json` and handed to the
  window as a `data:` URL.
- **Refresh**: `GET /api/v1/me` with `Authorization: Bearer <key>` at launch and daily. 401 signs
  out with a note ("Bingo no longer accepts this computer's key…"); offline keeps the account.
- **Sign out**: forgets the key and profile at once, then revokes the key on Bingo. A read key
  can't revoke itself (`DELETE /api/v1/api-keys/{id}` needs `write`), so when that is refused a
  hidden window with no Tauri access sends the DELETE with the SSO session; if the key still works
  afterwards the person is told to revoke it under Bingo › Keys.
- Window side: `account_status`, `account_sign_in`, `account_sign_out`, `account_refresh` and the
  `account` event; Settings › Account (first in the rail). In a plain browser the row shows a
  disabled "Sign in (desktop app)"; `?account=fake` (`&picture=0` for initials) fakes a signed-in
  person for screenshots.

## MCP server

`omega-mcp` serves MCP over streamable HTTP on `127.0.0.1:4124/mcp` (Copper uses 4123), with a
bearer token generated on first launch and kept in the app data dir (0600). Tools:
`omega_session`, `omega_catalog`, and one `omega_<op>` per session op above. Every call is
logged with the agent's `reason` argument, as in Copper.

## Why these choices

- **Tauri v2, Rust core:** see the README. The engine differs per OS (WebView2 on Windows,
  WKWebView on macOS), so pages stick to WebGL2 and standard web APIs and are checked on both.
- **React for pages:** the internal-apps template is React 19 + Vite, so a page can also ship
  as a `*.apps.exowatt.com` app.
- **Canvas** is Copper's own `canvas.html` (MIT), hosted the way Copper hosts it.
