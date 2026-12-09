<img src="assets/icon.svg" width="64" height="64" alt="">

# Omega Star

**Public mirror of Omega Star, Apache-2.0.** This repository is a scrubbed mirror of Exowatt's `omega-star-ui` repository, published under the [Apache License 2.0](LICENSE) (see also [NOTICE](NOTICE)). Internal infrastructure identifiers (private hostnames and IPs, cloud account and resource ids) were replaced with placeholders such as `example.internal`, `10.0.0.x` and `000000000000`, so deploy scripts and CI configuration here are reference material and do not run as-is. CI is disabled on this mirror; it is updated by re-syncing from the original.

**This repository, `omega-star-ui`, is the Omega Star app**: the desktop app (Tauri), the web app served at
<https://omegastar.exowatt.com/app/>, the layout catalogue, the design system and the `@exowatt/omegastar-*` SDK
packages. Omega Star lives in three repositories:

| Repository | Holds |
|---|---|
| [`omega-star-core`](https://github.com/Exowatt-PhysicalAI/omega-star-core) | The Omegastar server (Rust, PostgreSQL), its `/api/v1`, MCP and production deploy |
| [`omega-star-ui`](https://github.com/Exowatt-PhysicalAI/omega-star-ui) (this one) | The apps: desktop releases, the `/app/` web build, catalogue, SDK packages |
| [`omega-star`](https://github.com/Exowatt-PhysicalAI/omega-star) | The docs site, agent skills and the module catalogue |

Docs: <https://omega-star.docs.exowatt.com>. Rules for agents: [`AGENTS.md`](AGENTS.md).

The ExoDyne workspace: one app where each space is one part of the P3 lifecycle and each page is
one of our own: inventory, work orders, sites, faults, CAD, Orb, the EMU twin and the rest of the
stack. It reads like any normal app: a sidebar with the spaces and their pages, one search, and
the page.

ExoDyne = Dodo + OS. Dodo is the robots (DEXI-5 drones supervised by Jev, the Unitree Go2, and
their sims). Omega Star is the OS they and we run on.

## Spaces

Six spaces, each with a fixed list of pages, the same for everyone
([`catalog/spaces.json`](catalog/spaces.json) › `nav`; titles in [`catalog/pages.json`](catalog/pages.json)):

| | Space | Pages |
|---|---|---|
| 01 | **Procurement** | Dashboard · Inventory · Inbound · Purchase orders |
| 02 | **Manufacturing** | Dashboard · Work orders · CAD viewer |
| 03 | **Deployment** | Dashboard · Transit · Commission · Sites · Wiring & cables · Timeline |
| 04 | **Operations** | Dashboard · Faults & work · EMS · Fleet in 3D · Site in 3D |
| | **R&D** | Dashboard · Orb · CAD viewer |
| | **Simulations** | Dashboard · Scenes · Orb · Canvas |

Outside the spaces: **Home** (the whole lifecycle, every P3 by stage), **Activity** (every change,
live) and **My Tuesday**. They open in the space you're in. People can't make, rename or delete
spaces; the catalog is the list (`session_reconcile` brings every session in line on load).

The other Exowatt apps (Gate, Forge, Floor, ExoDAIP, PhiMech, the SLD editor, EMU Bench,
Orchestra, …) are listed last in search as **Other Exowatt apps ↗** and open in the browser, outside
Omega Star.

Legacy identifiers: the file storage (renamed Xit → Xource, now at
`https://xource.apps.exowatt.com`) keeps the catalog app id `xit` in `catalog/pages.json`,
because saved tabs store it as `params.app`.

## What it does

- **The sidebar**: Omega Star, Search (⌘K), Home, then the six spaces. Click a space for its
  Dashboard. The space you're in is open on its pages, then **Recent**: the last five records you
  opened there (a lot, a unit, a site), each with × to put it away. Activity, My Tuesday and your
  account sit at the foot. ⌘1… go to the space's pages (⌘1 is its Dashboard); Ctrl+Alt+1… or
  Ctrl+Alt+← / → switch space. In a narrow window the sidebar is a drawer behind the menu button.
- **The stage bar** over every page says where you are: `Space › Page`, or `‹ Back · Space › Inventory
  › Lot L-1` for a record. The space goes to its Dashboard; Copy link (⌘⇧C) and the agent pane are
  on the right. Each page draws its own header under it.
- **Search** (⌘K): pages by where they live ("Manufacturing › Work orders"), the records you
  have open, every Omegastar record by name or code, a few commands, and the other Exowatt apps.
- **Pages, not tabs**: a page you go to again is the same page, as you left it; a link to a view of
  it (a Dashboard's "Open faults") shows exactly that view on it. A record you open again is its
  one row in Recent, not a second (at most eight a space; the oldest drops off, ⌘⇧T brings it
  back). No pins or bookmarks. Everything comes back after a restart.
- **Split view** (⌘\\): two pages side by side, with a divider you can drag.
- **The agent pane** (⌘E, ⌘⇧E with the page in front): Claude (Haiku, Sonnet, Opus) through the
  Exowatt gateway with the key Omegastar provides at sign-in, or your own Anthropic key. It uses Omega Star's
  own tools plus your MCP servers from `mcp.json`, with prompt caching and activity rows.
- **Jev**: `jev_run` / `jev_step` / `jev_observe` / `jev_extract`. Hand over a goal and the
  ultrafast loop works the page until DONE or BLOCKED.
- **Who is driving**: a pill and a warm ring whenever an agent acts, a card per driver with its
  steps (⌥⌘J), and Stop, which refuses that driver's next calls for 30 s.
- **MCP for everything**: about 65 tools on `127.0.0.1:4124`. They cover the session (spaces, pages
  and records, split, open any page), every setting (keys are write-only, kept in the OS keychain),
  the page in front (`page_snapshot`, `page_click`, `page_type`, `page_screenshot`, …), each page's
  own data (`sheet_read`/`sheet_write`, `inventory_query`, `orders_create`, `inbound_set_status`,
  `timeline_add`, `ops_move`, `goals_set`, `cad_open`, `orb_plan`, `canvas_apply`,
  `commission_scan_qr`, `sites_list_provisionings`, …), the shell's commands, and Jev. The old
  pin and bookmark tools still answer, changing nothing. Settings › Agents has the `claude mcp add`
  line. See [`docs/agents.md`](docs/agents.md).
- **Settings** (⌘,): General (Account; Appearance, where the starry galaxy sidebar is an opt-in;
  Keyboard), Advanced (Connections, Passwords, the model, agents and MCP, Jev), and Updates / About.
- **Links to exactly what you see** (⌘⇧C): a record, a page with its filters, a canvas. Omega Star
  links open in the desktop app when you have it, else in the web app. See [docs/web.md › Links](docs/web.md#links).

The pages themselves:

- **Commission** (Deployment): one scan of a P3's QR records the unit in Omegastar and enrolls it in
  its site's EMS (parse, resolve, locate, record, enroll, link back; a failed step offers Retry).
  **Sites** lists every provisioned unit. Set the services up in Settings › Connections; without them
  (or in a browser) both run a labelled demo, scenario `p3-qr-sim`. Flow:
  [`docs/architecture.md`](docs/architecture.md#connections-omegastar-and-a-sites-ems); on the web:
  [`docs/web.md`](docs/web.md) › Commissioning on the web.
- **Inventory** (Procurement): Omegastar's stock levels by part, place and lot, with the last RFID
  sighting; editing On hand records a cycle count. Sample data without a connection. See
  [`docs/architecture.md`](docs/architecture.md#inventory-appsrcpagessheetsinventory).
- **Unit** (opened from Home, Sites, Wiring and a serial's page): one P3 in plain words, live from
  its site-EMS controller every 4 s while shown, its components, and one log. Read-only.
- **Home**: the P3 lifecycle from planned to online, and what needs a look
  (feeds mapped in [`catalog/feeds.json`](catalog/feeds.json)).
- **Wiring & cables** (Deployment): cable operations, network and power planes, cable lots and the
  site BOM, with the versioned wiring design next to it. See [`docs/wiring-ops.md`](docs/wiring-ops.md).
- **EMS** (Operations): every cloud-EMS site through Omegastar's EMS gateway. Each site shows its health
  and why, status, thermal and electrical SOC (never averaged), last-hour power, fault codes, SLA and
  heartbeat age, with when the data was fetched. A site opens its systems, SLA and last 24 hours.
  Read-only; see [`docs/architecture.md`](docs/architecture.md#ems-appsrcpagesems).
- **Transit** (Deployment): every truck carrying P3s, live from Omegastar's fleet board, each with its
  ETA, trail and units; simulated trips say so. See [Transit tracking](https://omega-star.docs.exowatt.com/guides/transit-tracking/).
- **Scenes** (Simulations): the recorded simulation scenes Omegastar holds, and their clips. See
  [`docs/scene-review.md`](docs/scene-review.md).
- **Purchase orders** stay local (sample data) until purchasing is in Omegastar, and say so.

(⌘ is Ctrl on Windows and Linux. All shortcuts are in Settings › Keyboard.)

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
Omegastar, never to an EMS). Then Home, Wiring & cables and the Unit page run live in the browser
(pages on `omega/data` use the `/os-api` proxy with `OMEGASTAR_DEV_KEY` instead): tunnel :5288 from your laptop (`ssh -L 5288:127.0.0.1:5288 …`).
Every `/__dev/` route requires a real loopback socket peer, including status and sim logs; forwarded
headers cannot grant access. Remote tailnet clients must use the SSH local forward above. Upstream
redirects are refused so service keys stay on the configured loopback target. Without the variable,
or in a build, nothing changes.

The production web app (<https://omegastar.exowatt.com/app/>, `npm run build:web`, deployed by Roadrunner with
`scripts/rr-deploy-web.sh`) is a different build of the same code: see [`docs/web.md`](docs/web.md).

`OMEGA_STAR_DATA_DIR` points the app at a throwaway data folder (session, agent token),
`OMEGA_STAR_MCP_PORT` moves the agent server off 4124, `OMEGA_STAR_SECRETS=memory` keeps keys in
memory for the run (the OS keychain is never opened; set them with `omega_secret_set`), and
`OMEGA_STAR_BACKGROUND=1` starts without taking focus (for scripted runs next to someone's work).

Checks:

```sh
cd app && npm run typecheck && npm test
cargo test --workspace
```

Every push builds the macOS app (`omega-star-macos-aarch64`: a zipped
`.app`) in [`.github/workflows/client.yml`](.github/workflows/client.yml), with the tests
running beside it on Roadrunner ([`.woodpecker/ci.yaml`](.woodpecker/ci.yaml)). Windows (`.msi`, setup `.exe`) and Linux (`.deb`) installers build on
main, from Actions › client › Run workflow with `platforms: all`, for a PR labelled
`all-platforms`, or for a commit whose message says `[all-os]`.

## Fast loop

Builds happen on the VM and in CI, never on the test Mac (`mbx2`). From the VM:

```sh
scripts/mac-dev.sh             # UI work: live UI on the Mac, hot reload, no build
scripts/mac-ship.sh            # Rust work: install the CI build of origin/main's HEAD
scripts/release.sh v0.8.0      # a release: bump, tag, build, publish (from a laptop)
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
- **Release** (`release.sh vX.Y.Z`): from a clean `main` level with origin, sets the version in
  `Cargo.toml` (and `package.json`), commits, pushes, tags and pushes the tag; Roadrunner
  builds the `.deb` and creates the GitHub release while the script builds macOS on
  `$OMEGA_MAC_BUILD_HOST`, then it publishes the feed and the tap and prints the release URL.
  `--dry-run` shows the plan; `--no-bump` tags HEAD as it is; `--resume` finishes a pushed tag.

Env: `OMEGA_MAC` (ssh target, default `collinrijock@collins-macbook-exowatt-2`), `OMEGA_DEV_PORT`,
`OMEGA_DEV_HOST`, `OMEGA_BRANCH` (default `main`), `OMEGA_PR` (default 1).

## Install

Full guide: [omega-star.docs.exowatt.com/desktop](https://omega-star.docs.exowatt.com/desktop/) (install, Linux,
Windows status, releases, the tap, keys, repair).

Once installed, Omega Star updates itself from Omegastar's signed feed: it downloads quietly and
relaunches only when you click Relaunch to Update. Settings › Updates also has a Download button
for the newest installer. See [docs/agents.md](docs/agents.md#updates-omegastars-signed-feed-homebrew-on-macos).

macOS (Apple silicon) installs through the private tap
[Exowatt-PhysicalAI/homebrew-omega-star](https://github.com/Exowatt-PhysicalAI/homebrew-omega-star):

```sh
export HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)"   # the releases are private; keep this in ~/.zshrc
brew tap exowatt-physicalai/omega-star https://github.com/Exowatt-PhysicalAI/homebrew-omega-star.git
brew trust exowatt-physicalai/omega-star || true
brew install --cask omega-star
brew upgrade --cask omega-star                        # only if you want to; the app updates itself
```

The Linux `.deb` is on the same [releases](https://github.com/Exowatt-PhysicalAI/omega-star-ui/releases) (0.8.1 and
older: [omega-star's](https://github.com/Exowatt-PhysicalAI/omega-star/releases)).
Builds are unsigned; the cask clears the macOS quarantine flag for you.

Windows is not part of the release yet. For now, take the `.msi` or setup `.exe` from a
[`client`](.github/workflows/client.yml) run's artifacts. Next step: give Windows a regular install
path too (winget or a signed MSI on the release), without its ~30 min build holding up macOS and Linux.

## Release

```sh
OMEGA_MAC_BUILD_HOST=user@mac scripts/release.sh v0.8.0
```

The tag runs [`.woodpecker/release.yaml`](.woodpecker/release.yaml) on Roadrunner: the signed Linux `.deb`
([`scripts/rr-release.sh`](scripts/rr-release.sh)) and the GitHub release of this (private) repo. The script
builds the signed macOS bundle on the Mac, adds the DMG to the release, publishes the update feed to S3
(`client/releases/<version>/`, then `client/latest.json`, built by
[`packaging/update-manifest.sh`](packaging/update-manifest.sh) and never moved backwards) and pushes the
re-rendered cask ([`packaging/render-cask.sh`](packaging/render-cask.sh)) to the tap. The updater key was
rotated on 2026-11-16: apps up to 0.7.0 need one manual upgrade. Details, keys and repair:
[Releases](https://omega-star.docs.exowatt.com/desktop/releases/).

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

Canvas is Copper's (`app/public/canvas.html`, MIT, © Office Commun): the committed `dist/canvas.html` of
[copper-browser/canvas-app](https://github.com/copper-browser/canvas-app) branch `omega-star/text-fix` at `9285ef4`
(`dc8715e` plus whole-character text splices), byte for byte (sha256 `a72ef972…`): built there with bun 1.4.3,
`BUN_CONFIG_REGISTRY=https://npm.dev.example.internal/ bun install --frozen-lockfile && bun run build`.
`src/pages/canvas/realBundle.test.ts` runs it in jsdom, hosted as `Board.tsx` hosts it: edits next to emoji keep every
character, and a refused update stops reconnecting. A refresh of `canvas.html` from canvas-app must keep that test green
(and name the new canvas-app commit here); a bundle from a canvas-app commit without the fix fails it.
