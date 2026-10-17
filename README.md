<img src="../assets/icon.svg" width="64" height="64" alt="">

# Omega Star

The ExoDyne workspace: one desktop app where each space is one part of the P3 lifecycle, and
each tab is one of our own pages. It works like Copper (spaces, a column of tabs, one field,
a command palette, split view, canvases, an agent server), but instead of websites the tabs hold
inventory, manufacturing sheets, CAD, Orb, the EMU twin and the rest of the stack.

ExoDyne = Dodo + OS. Dodo is the robots (DEXI-5 drones supervised by Jev, the Unitree Go2, and
their sims). Omega Star is the OS they and we run on.

## Spaces

From the Oct 14 whiteboard ([`catalog/spaces.json`](catalog/spaces.json)):

| | Space | Pages it starts with |
|---|---|---|
| 01 | **Procurement** | Overview · Inventory · Purchase orders |
| 02 | **Manufacturing** | Overview · Manufacturing sheet · CAD viewer |
| | **R&D** | Overview · Orb · CAD viewer |
| 03 | **Deployment** | Overview · Commission · Transit · Deployment timeline · Sites · Wiring & cables · EMU site twin · ExoDyne scenes |
| 04 | **Operations** | Overview · O&M board · EMU Global · EMU site twin |
| | **Simulations** | Overview · Orb · Canvas · ExoDyne scenes |

Every space also has **At a glance** and **ChangeWatch**.

Any page opens in any space. Internal apps (Gate, Forge, Floor, ExoDAIP, PhiMech, the SLD
editor, EMU Bench, Orchestra, …) open as tabs too ([`catalog/pages.json`](catalog/pages.json)).

**ExoDyne scenes** in Deployment and Simulations lists the scenes Omegastar holds as
`scene-evidence` documents and plays their recorded clips (blobs) with the signed-in
person's session. Site records and scene-linked sites show **Vehicles & survey data**: recorded
Available → In use → Released usage alongside survey video, matching LiDAR previews and verified
CSV downloads. These are explicitly recorded simulation events, not live fleet status or vehicle
commands. With nothing uploaded it says so. See [`docs/scene-review.md`](docs/scene-review.md).

**P3 Commissioning** (an app in Deployment, pinned there as Commission) scans a P3's QR label on
an iPad or this screen. Omegastar records the scan through the P3 QR connector and the site relay
enrolls the unit in its site EMS; At a glance, Sites, Unit, Journey and the serial's history follow
it live. See [`docs/web.md`](docs/web.md) › Commissioning on the web.

## What it does

- **Spaces** with a name, icon and colour the whole window wears. Ctrl+Alt+← / → or the chips at
  the foot of the column switch them; right-click a chip to edit or delete.
- **Tabs** down the side or across the top (⌘⇧S). Pinned tabs sit as icons above today's tabs.
  Drag to reorder, or drop on a space chip to move a tab there. A page opened from another page
  sits under it as a trail.
- **One field** (⌘T): open a page or an app in this space. **⌘K**: jump to any tab in any space,
  switch space, or run a command.
- **Split view** (⌘\\): two tabs side by side, with a divider you can drag.
- **Canvas**: Copper's whiteboard, offline, saved with the tab.
- **The agent pane** (⌘E, ⌘⇧E with the page in front): Claude (Haiku, Sonnet, Opus) through the
  Exowatt gateway with the key Omegastar provides at sign-in, or your own Anthropic key. It uses Omega Star's
  own tools plus your MCP servers from `mcp.json`, with Copper's prompt caching and activity rows.
- **Jev**: `jev_run` / `jev_step` / `jev_observe` / `jev_extract`. Hand over a goal and the
  ultrafast loop (TypeSafe System One, as in Copper) works the page until DONE or BLOCKED.
- **Who is driving**: a pill and a warm ring whenever an agent acts, a card per driver with its
  steps (⌥⌘J), and Stop, which refuses that driver's next calls for 30 s.
- **MCP for everything**: about 70 tools on `127.0.0.1:4124`. They cover the session (spaces,
  tabs, split, layout, open any page or app), every setting (keys are write-only, kept in the OS
  keychain), the page in front (`page_snapshot`, `page_click`, `page_type`, `page_screenshot`, …),
  each page's own data (`sheet_read`/`sheet_write`, `inventory_query`, `orders_create`, `inbound_set_status`,
  `timeline_add`, `ops_move`, `goals_set`, `cad_open`, `orb_plan`, `canvas_apply`,
  `commission_scan_qr`, `sites_list_provisionings`, …), the shell's
  commands, and Jev. Settings › Agents has the `claude mcp add` line. See [`docs/agents.md`](docs/agents.md).
- **One-scan commissioning** (Deployment › Commission): scan a P3's QR with a keyboard-wedge
  scanner, paste it, or use the camera. One scan records the unit in Omegastar and enrolls it in
  the site's EMS: parse, resolve, locate, record, enroll, link back. Each step shows its time and
  fields, and a failed step shows the server's hint with Retry from there. **Sites** lists every
  provisioned unit with its status, last scan, EMS id and QR label.
  - Set the services up in Settings › Connections: the Omegastar URL and key, the site-EMS URL,
    and either email + password or an `exwk_` key. You can also accept one site's self-signed
    certificate there.
  - Without those settings (or in a browser), both pages run in a labelled demo mode, scenario
    `p3-qr-sim`.
  - The guide is in the app (Guide, or the "Enrollment → EMS" goal); the flow is in
    [`docs/architecture.md`](docs/architecture.md#connections-omegastar-and-a-sites-ems).
- **Inventory from Omegastar** (Procurement › Inventory): with the Omegastar URL and key in
  Settings › Connections, the page shows Omegastar's stock levels (one row per part, location and
  lot, with the last RFID sighting) under a "Live · Omegastar <host>" pill, and editing On hand
  records a cycle count as an `adjust` stock move instead of overwriting the number. Without
  them (or in a browser) it shows the sample data as before. `inventory_query`,
  `inventory_update` and `inventory_export` use the same source. See
  [`docs/architecture.md`](docs/architecture.md#inventory-appsrcpagessheetsinventory).
- **Unit** (Deployment, Operations; opened from At a glance, Sites, Wiring and a serial's page): one P3
  in plain English: where it is, one sentence on what it is doing now from its site-EMS controller
  (polled every 4 s while shown, with power and battery sparklines), its components (PCU, output,
  storage, each hive, the controller, its cables) with their raw signals a click away, what the
  controller and the site policy are doing, and one log across Omega Star, the EMS, wiring and
  commands. Read-only.
- **At a glance** (a bookmark in every space): the P3 lifecycle from planned to online, what each
  workstream is writing to Omegastar right now (from the audit log, mapped in
  [`catalog/feeds.json`](catalog/feeds.json)), and at most three things that need attention.
- **Wiring & cables** (Deployment): recorded cable operations, network and power planes, cable lots/test
  evidence and the computed site BOM, refreshed while visible. Versioned wiring design evidence adds
  the modelled power/loss budget, network topology counts and equipment/cable design BoM, with source
  status and revision-alignment warnings. Design quantities are not a released procurement BOM or live
  telemetry. Without Omegastar it shows a connection state, never bundled sample records.
  See [`docs/wiring-ops.md`](docs/wiring-ops.md).
- **Transit** (Deployment, pinned there; the P3 Transit app in Deployment and Operations): every truck
  carrying P3s from Omegastar's fleet board (`GET /tracking/shipments`), live (planned and in transit by
  default; filter by status and scenario). Each row has the bill of lading, truck, destination, ETA (UTC
  and relative), how the ETA was found (GPS pace, GPS speed, or "Plan · no GPS"), late or early against the
  plan, progress, km to go, the last fix's age and the units on board. A shipment opens its trail on a plain
  SVG plot (origin, fixes, last position and heading, destination and geofence; no map tiles), the ETA
  panel, the units (to their journey or Unit page) and the fixes. Simulated trips are labelled with their
  scenario and their times are sim time, never compared with this clock. The P3 journey's In transit card
  shows the same tracking. See [`../docs/guides/transit-tracking.md`](../docs/guides/transit-tracking.md).
- **Purchase orders stay local**: purchasing isn't in Omegastar yet, so the page keeps its own
  requests (sample data) and says so.
- Tabs and spaces come back after a restart. ⌘⇧T reopens closed tabs.
- **Links to exactly what you see** (⌘⇧C): copies the focused tab's link (a record, a page with its
  filters, a canvas, or a site's own address). Omega Star links open in the desktop app when you have it,
  else in the web app. See [docs/web.md › Links](docs/web.md#links).

(⌘ is Ctrl on Windows and Linux. All shortcuts are in Settings.)

## How it's built

Tauri v2 with a Rust core, and pages written in React + TypeScript. Rust keeps the session and
the machine (files, local tools, the agent server); pages are web code, so they're fast to
build and can also ship as `*.apps.exowatt.com` apps. See
[`docs/architecture.md`](docs/architecture.md).

```
crates/omega-core   session model, ops, persistence, catalog
crates/omega-mcp    MCP server for agents
app/src-tauri       the desktop app (commands, events, windows, local tools)
app/src/shell       sidebar, palette, split, keys, settings
app/src/pages       the pages, one folder each
catalog/            spaces, pages and apps (edit these, not code)
```

How each kind of tool gets in:

| Kind | Examples | In Omega Star |
|---|---|---|
| Our pages | sheets, CAD viewer, timeline, O&M | React pages, in the app |
| In-page engines | STEP/IGES via OpenCascade WASM, three.js | run inside the page, on Mac and Windows alike |
| Local helpers | the `orb` CLI | Rust runs the allow-listed CLI; the page shows the result |
| Internal web apps | Gate, Forge, EMU, Orchestra | a tab, or their own window if they refuse framing |
| Heavy native tools | SolidWorks, KiCad, MATLAB | not embedded: open beside Omega Star, files through Windchill (next) |

## Run it

Needs Node 22 and Rust stable. On Linux also the WebKitGTK 4.1 dev packages
([Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)).

```sh
cd app
npm install
npm run tauri dev       # the desktop app
npm run dev:web         # just the UI, in a browser at http://127.0.0.1:5288 (state stays in that browser)
```

**Live pages in a browser (devbox only).** `OMEGA_DEV_PROXY=1 npm run dev` adds a dev-server proxy
(`app/devProxy.ts`): the page calls `/__dev/omegastar/*` and `/__dev/ems/<ems_site_id>/*`, and the
dev server forwards them to the loopback Omegastar (127.0.0.1:8080) and the loopback site-EMS
controllers it finds in `~/.config/exodyne/*.env`, adding their keys itself. Keys never reach the
page; targets must be loopback; only GETs pass (`OMEGA_DEV_PROXY_WRITES=1` lets writes through to
Omegastar, never to an EMS). Then At a glance, Wiring & cables and the Unit page run live in the browser
(pages on `omega/data` use the `/os-api` proxy with `OMEGASTAR_DEV_KEY` instead): tunnel :5288 from your laptop (`ssh -L 5288:127.0.0.1:5288 …`).
Every `/__dev/` route requires a real loopback socket peer, including status and sim logs; forwarded
headers cannot grant access. Remote tailnet clients must use the SSH local forward above. Upstream
redirects are refused so service keys stay on the configured loopback target. Without the variable,
or in a build, nothing changes.

The production web app (<https://omegastar.exowatt.com/app/>, `npm run build:web`, deployed with
`client/scripts/deploy-web.sh`) is a different build of the same code: see [`docs/web.md`](docs/web.md).

`OMEGA_STAR_DATA_DIR` points the app at a throwaway data folder (session, agent token),
`OMEGA_STAR_MCP_PORT` moves the agent server off 4124, `OMEGA_STAR_SECRETS=memory` keeps keys in
memory for the run (the OS keychain is never opened; set them with `omega_secret_set`), and
`OMEGA_STAR_BACKGROUND=1` starts without taking focus (for scripted runs next to someone's work).

Checks:

```sh
cd app && npm run typecheck && npm test
cargo test --workspace
```

Every push that touches `client/` builds the macOS app (`omega-star-macos-aarch64`: a zipped
`.app`) in [`.github/workflows/client.yml`](../.github/workflows/client.yml), with the tests
running beside it on Linux. Windows (`.msi`, setup `.exe`) and Linux (`.deb`) installers build on
main, from Actions › client › Run workflow with `platforms: all`, for a PR labelled
`all-platforms`, or for a commit whose message says `[all-os]`.

## Fast loop

Builds happen on the VM and in CI, never on the test Mac (`mbx2`). From the VM:

```sh
client/scripts/mac-dev.sh             # UI work: live UI on the Mac, hot reload, no build
client/scripts/mac-ship.sh            # Rust work: install the CI build of origin/mvp's HEAD
client/scripts/release.sh v0.4.0      # a release: bump, tag, push, wait for release.yml
```

- **Live UI** (`mac-dev.sh`): starts `npm run dev:tailnet` (Vite on the VM's Tailscale IP, port
  5288, in the background; `--stop` ends it) and relaunches the installed app on the Mac with
  `--dev-url http://<vm-ip>:5288`. Save a file under `app/src` and the Mac's window changes in about
  a second. A pink **DEV UI · host:port** badge sits on top while it's on; quitting the app ends it
  (the next ordinary launch is the bundled UI). Changes under `src-tauri/` or `crates/` still need
  a build: push and run `mac-ship.sh`. By hand, on the Mac:
  `open -a "Omega Star" --args --dev-url http://100.64.0.10:5288` (or `OMEGA_STAR_DEV_URL=…`).
  - Only loopback and Tailscale addresses (`100.64.0.0/10`, as an IP) are accepted, and only at
    launch: the dev page gets the app's full Tauri IPC (files, tools, keys, settings), so whoever
    serves it controls the app. Nothing stores the choice, and no page or agent can turn it on.
  - If the server doesn't answer within 3 s the bundled UI loads with an amber "DEV UI
    unreachable" badge. The live UI has its own localStorage (a different origin, `omegadev://`).
  - macOS may ask once to let Omega Star find devices on the local network; allow it.
- **Ship a build** (`mac-ship.sh [<sha>|--pr] [--front]`): finds the `client` run for the commit,
  waits for its `macos-aarch64` job (about 3–4 min after a push), downloads the artifact, copies it
  to the Mac, quits the app, installs `/Applications/Omega Star.app`, clears quarantine, launches it
  in the background (`--front` to bring it forward) and checks the process, the window and
  `omega_session` over MCP. The last line is `OK …` or `FAIL …`. `--dispatch` starts a run for a
  commit that has none; `--download` just saves the package here. A CI build is a development
  build (stamped with its commit, commit time, branch and run): it never checks for, downloads or
  offers updates on its own, so a release cut from older code can't replace it. Settings › Updates
  says how it compares with the newest release and has Install release anyway, behind a confirm.
- **Release** (`release.sh vX.Y.Z`): from a clean `mvp` or `main` level with origin, sets the
  version in `client/Cargo.toml` (and `package.json`), commits, pushes, tags, pushes the tag and
  waits for [`release.yml`](../.github/workflows/release.yml), then prints the release URL.
  `--dry-run` shows the plan; `--no-bump` tags HEAD as it is.

Env: `OMEGA_MAC` (ssh target, default `collinrijock@collins-macbook-exowatt-2`), `OMEGA_DEV_PORT`,
`OMEGA_DEV_HOST`, `OMEGA_BRANCH` (default `mvp`), `OMEGA_PR` (default 1).

## Install

Full guide: [omega-star.docs.exowatt.com/desktop](https://omega-star.docs.exowatt.com/desktop/) (install, Linux,
Windows status, releases, the tap, keys, repair).

Once installed, Omega Star updates itself from Omegastar's signed feed: it downloads quietly and
relaunches only when you click Relaunch to Update. Settings › Updates also has a Download button
for the newest installer. See [docs/agents.md](docs/agents.md#updates-omegastars-signed-feed-homebrew-on-macos).

macOS (Apple silicon) installs through the private tap
[Exowatt-ExoDyne/homebrew-omega-star](https://github.com/Exowatt-ExoDyne/homebrew-omega-star):

```sh
export HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)"   # the releases are private; keep this in ~/.zshrc
brew tap exowatt-exodyne/omega-star https://github.com/Exowatt-ExoDyne/homebrew-omega-star.git
brew trust exowatt-exodyne/omega-star || true
brew install --cask omega-star
brew upgrade --cask omega-star                        # only if you want to; the app updates itself
```

The Linux `.deb` is on the same [releases](https://github.com/Exowatt-ExoDyne/omega-star/releases).
Builds are unsigned; the cask clears the macOS quarantine flag for you.

Windows is not part of the release yet. For now, take the `.msi` or setup `.exe` from a
[`client`](../.github/workflows/client.yml) run's artifacts. Next step: give Windows a regular install
path too (winget or a signed MSI on the release), without its ~30 min build holding up macOS and Linux.

## Release

Push a `v<major>.<minor>.<patch>` tag: [`.github/workflows/release.yml`](../.github/workflows/release.yml)
builds macOS and Linux with that version, signed for the updater (`TAURI_SIGNING_PRIVATE_KEY` and
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets). It then:

- publishes a GitHub release of this (private) repo;
- publishes the update feed to S3 (`client/releases/<version>/`, then `client/latest.json`, built by
  [`packaging/update-manifest.py`](packaging/update-manifest.py) and never moved backwards), using
  the repo variables `OMEGASTAR_ARTIFACTS_BUCKET` and `AWS_RELEASE_ROLE_ARN`;
- pushes the re-rendered cask ([`packaging/render-cask.sh`](packaging/render-cask.sh)) to the tap
  with the `TAP_DEPLOY_KEY` secret (a write deploy key on the tap repo).

To re-run a release, start it from the tag (`gh workflow run release --ref v0.1.1 -f tag=v0.1.1`):
the AWS role trusts only tag refs.

```sh
client/scripts/release.sh v0.1.1      # or by hand: git tag v0.1.1 && git push origin v0.1.1
```

## Next

- Sync for spaces and canvases through Omegastar.
- A purchasing area in Omegastar for the PO page (it has none yet; the page keeps local
  requests), and Windchill behind the CAD page.
- Inventory: reservations (Omegastar has none, so Reserved shows —), counting serialized units
  per serial, and receiving stock from the page.
- SolidWorks hand-off: open from Windchill in SolidWorks, watch the file, push back; the
  eDrawings control in a pane on Windows.
- Isaac Sim viewports over Kit's WebRTC stream, behind an internal proxy.
- Orb Studio's own UI as a page (its `Platform` layer already runs in a browser), and a
  `file_list` command so the Orb page can open a whole project folder.
- Real Mac and Windows runs: CI builds both, but so far the app has only been run on Linux.
- The agent pane and `jev_run` with live keys: tested against fake model and TypeSafe servers;
  this VM has no keys.
- Copper's agent links (FluxBots using the app) and voice.

Canvas is Copper's (`app/public/canvas.html`, MIT, © Office Commun).
