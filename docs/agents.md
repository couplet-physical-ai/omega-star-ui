# Agents in Omega Star: MCP, the agent pane, Jev, and who is driving

Omega Star gives agents what Copper gives them, for our pages instead of websites:

1. **The MCP server** (`127.0.0.1:4124/mcp`): every setting and every use of the app is a tool.
   That covers the session (spaces, tabs, split, layout), settings, the page in front (read it,
   click, type, screenshot), each page's own data (sheet cells, inventory rows, POs,
   milestones, O&M cards, CAD files, Orb plan/apply, canvases) and Jev.
2. **The agent pane** (⌘E, ⌘⇧E with the page in front): a chat with Claude (Haiku, Sonnet or
   Opus) that calls the same tools locally, plus your own MCP servers from `mcp.json`.
3. **Jev** (`jev_run`, `jev_step`, `jev_observe`, `jev_extract`): hand over a goal and the
   ultrafast loop works the page until DONE or BLOCKED, as in Copper.
4. **Who is driving**: whenever a hand that isn't yours is on a page, a pill in the stage's
   top-right corner names it (*Claude Code is driving*, *Jev is driving*), a warm ring sits just
   inside the stage, and the driver's card (⌥⌘J) shows its steps. **Stop** takes the app back:
   that driver's acting calls are refused for 30 s with Copper's message.

## The tool registry (Rust)

`crates/omega-mcp/src/provider.rs`. Every tool comes from a `ToolProvider` in one
`ToolRegistry`. The HTTP server's `tools/list` / `tools/call` go through it, and so does the
agent pane's loop, so an outside agent and the pane always see the same tools. Each call
carries a `Caller` (`id`, `name`, `kind: Mcp | Pane | Jev`). Every tool's schema includes an
optional `reason` string, one sentence on what and why. It's never acted on, and it's shown
on the driver card. Tools with `acts: true` light the ring and are refused after Stop.

| Provider | Lives in | Tools |
|---|---|---|
| Session | `omega-mcp` | `omega_session`, `omega_catalog`, `omega_<op>` (every session op but the hidden `space_delete` / `session_reconcile`: tabs, spaces, split, layout, `omega_session_sweep`; the retired `omega_tab_pin` and `omega_bookmark_add / _remove / _move / _open` answer `{changed: false, note}` and change nothing), `omega_open_page {kind \| app, space?}`, `omega_web_open {url, space?, title?, new?}` (a website in a web tab), `omega_easel_new {name?, space?}` and `omega_easel_rename {tab, name}` |
| Settings | `omega-mcp` + `omega-core/settings.rs` | `omega_settings_get`, `omega_settings_set`, `omega_secret_set`, `omega_secret_status` |
| Page bridge | `omega-mcp` (over `PageBridge`) | `page_snapshot`, `page_text`, `page_click`, `page_type`, `page_press_key`, `page_scroll`, `page_select_option`, `page_screenshot`, `page_wait_for`, `page_tools`; shell commands `omega_commands`, `omega_command_run` (Settings, the field, ⌘K, every registered ExtCommand); `omega_open_link` (any of our links, as a click: omegastar://open|page|canvas, or the server's /e/, /app/p/ and /c/ links) and `omega_connection_test` (Settings › Connections › Test), shell ops in `shell/settings/uiBridge.tsx` |
| Page tools | forwarded through the bridge | one MCP tool per entry the window registers (e.g. `sheet_read`, `sheet_write`, `inventory_query`, `orders_create`, `inbound_set_status`, `timeline_add`, `ops_move`, `cad_open`, `orb_plan`, `canvas_read`, `canvas_apply`, `easel_list`, `easel_delete`, `goals_set`; Omegastar's canvases `canvas_list` … `canvas_upload`; records `record_*`; Tuesday `tuesday_*`; the open doc `docs_view_*`; web tabs `web_info`, `web_navigate`; embeds `embed_info`, `embed_navigate`). Every page kind has some |
| Jev | `omega-agent` | `jev_run`, `jev_step`, `jev_observe`, `jev_extract` (only while Settings › Jev is on) |
| Driver | `omega-mcp` | `omega_driver_status` (who's driving, recent steps) |
| Updates | `omega-update` (registered in `app/src-tauri/src/updates.rs`) | `omega_update_status`, `omega_update_check` (as Check now: a feed offer then downloads in the background; a development build only reports), `omega_update_install` (downloads and verifies the signed feed's update, or upgrades through Homebrew; refused in a development build; there is deliberately no restart tool — the person clicks Relaunch to Update), `omega_update_setup` (Homebrew, macOS), `omega_update_snooze` (Remind Me Later) |
| Account (Bingo picture) | `omega-account` (registered in `app/src-tauri/src/account.rs`) | Bingo for the Omegastar account (its picture and Bingo page), connected on its own from the Omegastar sign-in: no second sign-in. `omega_account_status` (Bingo connected: signedIn, name, email, connecting, signingIn, note, error — never the key), `omega_account_sign_in` (connect again after a disconnect; the "Sign in to Bingo" window only if Bingo won't hand out a key), `omega_account_sign_out` (disconnects and keeps it off: forgets the key and profile; Omegastar untouched) |
| Passwords | `omega-vault` (registered in `app/src-tauri/src/vault.rs`) | `omega_vault_status` (sources, locked/unlocked, counts, `agentAccess` — no values), `omega_vault_list {tab?, host?, query?}` (site + username of the accounts agents may use), `omega_sign_in {tab?, account?, what?: password\|otp, submit?}` and `omega_autofill {tab?, kind: card\|identity, name?, submit?}` (fill in-process; never return a password, code, card number or address), `omega_vault_connect_copper` (Settings' *Use Copper's* Bitwarden: Copper's sign-in copied into Omega Star's; state and counts only). Fills and lists only while Settings › Passwords › Agents (`passwords.agentAccess`) allows it, which `omega_settings_set` refuses to change. See [passwords.md](passwords.md) |
| The panels' buttons | `app/src-tauri/src/app_tools.rs` (`AppTools`) | Omegastar: `omegastar_status` and `omegastar_query` (omegastar.rs), `omegastar_sign_in` (opens Omegastar's Google sign-in; the person finishes it), `omegastar_sign_in_cancel`, `omegastar_sign_out`, `omegastar_sync`, `omegastar_clear_cache`; releases: `omega_update_latest`, `omega_update_download_installer`; `omega_account_refresh`; Settings › Intelligence: `omega_intelligence_status`, `omega_intelligence_refresh`, `omega_agent_test`; Settings › Agents: `omega_agent_servers`, `omega_agent_servers_reload`; the pane: `omega_agent_chat`, `omega_agent_ask` (outside agents only), `omega_agent_stop`, `omega_agent_new_chat` |

## Navigation, records, web tabs and easels (what "access everything" means)

**Navigation is fixed.** Each space's `nav` in `catalog/spaces.json` (its Dashboard, `space.home`,
first) plus the `global` rows (Home, Activity, My Tuesday) are the sidebar, the same for everyone.
Each nav page has ONE tab in its space (`nav: true` in `omega_session`): `omega_open_page` /
`omega_tab_open` of it, from anywhere, shows that tab; with params it shows exactly that view
(earlier filters cleared, its setup such as a twin's url kept). Every other tab is a record (a lot,
a unit, a canvas `doc`, a CAD `path`: catalog `record` params), listed under the space's Recent;
a space keeps 8. Pins and bookmarks are gone: `omega_tab_pin` and `omega_bookmark_*` are no-ops.

A **web tab** (page kind `web`, `params.url`) is a live website in a native Tauri child webview
(`app/src-tauri/src/webtabs.rs`, `Window::add_child`, the `unstable` feature) positioned over the
page area, with one shared persistent data store (logins stick; a Safari user agent so Google
sign-in allows it), the page's title, url and favicon written back into the tab (`tab_update`, so
the session persists them and `omega_session` shows them), back/forward/reload and "open in your
browser" in the toolbar, and `window.open` / `target=_blank` opening a new web tab in the same space
(a trail). At most four child webviews are alive; the rest sleep (the webview is closed, the tab
keeps its url) and wake when shown. While the palette, a dialog or a menu covers the page area the
child webviews are hidden (`pages/web/webtab.ts`).

Agents read and drive a web tab **exactly as any page**: Rust injects `public/webtab.js`
(`app/src/webtab/entry.ts`, built by `scripts/build-webtab.mjs`: the same DOM ops as
`bridge/dom.ts` and Jev's `bridge/jev.ts`) into every child webview, and the bridge forwards a page
op aimed at a web tab to `webtab_op`, which runs it inside the child (`run`, then polled `take`
through `eval_with_callback`). So `page_snapshot`, `page_text`, `page_click`, `page_type`,
`page_press_key`, `page_scroll`, `page_select_option`, `page_screenshot`, `page_wait_for`, and
`jev_run` / `jev_observe` / `jev_act` all work on any site (GitHub, Grafana, Slack…) with the same refs
and the same `tab` argument. `omega_web_open {url}` opens one (reusing an open tab with that url
unless `new: true`). The app doesn't offer web browsing to people (other Exowatt apps open outside
Omega Star, in the browser); web tabs are an agent tool, and old ones in a session stay as records.

**Easels** are canvases of their own: `omega_easel_new {name?}` opens a canvas tab whose
`params.doc` is a fresh document id (`c-…`); `canvas_read` / `canvas_apply` with that `tab` draw on
it; `omega_easel_rename` renames tab and document; `omega_tab_close` closes the tab (the document
stays: `easel_list` lists them with the tabs showing each, `easel_delete {id}` forgets one and
closes its tabs). Storage is `app/src/pages/canvas/storage.ts` (`CanvasStorage`; the page store on
this machine today, a cloud backend plugs in with `setCanvasStorage`).

**The archive**: `omega_session_sweep {maxAgeHours, now?}`
closes record tabs (web tabs, easels, opened records, in every space) not seen for that long into the
reopen list; a space's nav pages and what is on screen (the tab in front, both sides of a split)
are never touched. The app runs it 2 s after launch, every half hour and on space switch with
Settings › Appearance › Sidebar › Clear Recent after (`tabs.archiveAfter`: `12h | 24h | 48h | 7d |
never`, default `24h`; `omega_settings_set {tabs: {archiveAfter}}`).

## Settings

`app/src/omega/settings.ts` is the shape (Rust mirrors it in `omega-core/src/settings.rs`,
stored as `settings.json` next to `session.json`). Secrets (`anthropicKey`, the Omegastar
sign-in `omegastarToken`, for the Commission page `omegastarKey`, `siteEmsPassword`,
`siteEmsApiKey`, and the account's Bingo read key `bingoKey`) go to the OS keychain (`keyring` crate:
Keychain on macOS, Credential Manager on Windows, Secret Service on Linux). They are never
returned, only `secrets.<name>: bool`. The browser fallback keeps them in memory only.

Tauri commands: `settings_get`, `settings_set {patch}` (deep merge, validated and clamped, unknown
keys refused; returns the new settings), `secret_set {name, value: string | null}`. Event:
`settings` (payload: Settings). Bridge: `omega.settings.get()`, `omega.settings.set(patch)`,
`omega.settings.onChange(fn)`, `omega.settings.setSecret(name, value)`.

**Rust API** (for `agent.rs`): `omega_core::settings` has `Settings` (the struct, `apply_patch`,
`patch_schema()`), and the `Secrets` trait (`secret(name)`, `set_secret(name, Option<&str>)`,
`has_secret`, `backend()`). The app's `Core` (`app/src-tauri/src/lib.rs`) offers:

```rust
core.settings() -> Settings                 // secrets as flags
core.set_settings(&patch) -> Result<Settings, String>
core.secret("anthropicKey") -> Option<String>
core.secrets() -> Arc<dyn omega_core::Secrets>
core.set_secret(name, Some(v) | None) -> Result<Settings, String>
core.set_cloud(CloudSettings { url, fingerprint, account }) -> Settings   // pairing / unlink
core.on_settings(|s: &Settings| …)          // after every change (also emitted as `settings`)
core.tracker() -> Arc<DriverTracker>        // every tool call goes through it (see Drivers)
core.page_bridge() -> Arc<dyn PageBridge>   // page ops: `text`, `jev_observe`, `jev_act`, …
```

Live: `mcp.enabled` / `mcp.port` restart the server (`OMEGA_STAR_MCP_PORT` still wins over the
port), `mcp.announce` goes to the tracker, and `appearance` reaches the window through the
`settings` event (`app/src/shell/appearance.ts` applies it). `OMEGA_STAR_SECRETS=memory` keeps
secrets in memory for the run and never opens the keychain, not even to probe it (tests, a
throwaway profile, scripted runs: set them with `omega_secret_set`). No keychain (a headless Linux
box without Secret Service): secrets are kept in memory for the run, with a warning in the log.
Either way `omega_secret_status` says `secretsStore: "memory"`. Limits (both sides): sidebarWidth 200–420,
appearance.tint/grain/glassTint 0–100, appearance.tone −100–100, updates.intervalHours 1–168,
maxTurns 1–500, jev.maxActions 1–300, jev.maxSeconds 10–1800, mcp.port 1024–65535,
commission.gps.lat −90–90 and lon −180–180, tabs.archiveAfter one of 12h/24h/48h/7d/never; URLs http(s). Nullable settings (`siteEms.url`,
`siteEms.email`, `commission.operator`, `commission.gps.*`) take `null` or `""` to clear.
In the browser fallback settings live in localStorage (`omega-star.settings.v1`).

## Updates (Omegastar's signed feed; Homebrew on macOS)

**The feed is the update path on every OS.** Omegastar serves it (server repo:
`docs/desktop/updates.md`): `GET /api/v1/client/updates/{target}/{arch}/{current_version}` answers
`204` (up to date) or the signed offer, behind the same Bearer as the rest of the API.
`app/src-tauri/src/updates.rs` implements `omega_update::Feed` with `tauri-plugin-updater`:

- **Endpoint and Bearer.** The endpoint is rebuilt on every check from the Omegastar base URL the
  data layer uses (Settings › Connections, `OMEGA_STAR_SERVER_URL`); `tauri.conf.json` only holds
  the production default. The Bearer is the signed-in credential (`omegastarToken`, else
  `omegastarKey`).
- **Signed out.** No credential or a `401` skips the check quietly (`signedOut` in the status). It
  never asks anyone to sign in, and it checks again right after the next sign-in.
- **Errors.** Any other error is "couldn't check" (logged in `update.log`, `failedStep: check`).
  The next tick retries.
- **Download.** An offer is downloaded in the background right after the check (launch + ~30 s,
  every `updates.intervalHours`, default 6, and Check now). It is verified against the minisign
  public key in `tauri.conf.json` and kept in memory (`staged`; after a quit it is fetched
  again).
- **Install and relaunch.** Nothing installs or relaunches on its own. Relaunch to Update (the
  pill or Settings › Updates → `update_restart`) installs the staged bytes, then
  `AppHandle::request_restart`:
  - Linux asks for a password (`pkexec dpkg -i`).
  - Windows' MSI runs passive and quits the app (the session is saved first via `on_before_exit`).
- **Which builds.** The feed is on in an installed bundle (a `.app` on macOS, a `.deb`/`.msi`
  elsewhere) and off in a dev build. Override with `OMEGA_STAR_UPDATES_FEED=1|0`. Without it,
  Linux and Windows don't update themselves.

**Provenance decides, not the version** (`crates/omega-update/src/provenance.rs`). CI builds of a
branch carry whatever version Cargo.toml says, which once let v0.3.0 (cut from older code) replace
a build of `mvp` that was days ahead of it.

- **Never a downgrade.** `app/src-tauri/build.rs` embeds the build's commit time
  (`OMEGA_BUILD_COMMIT_TIME`); release.yml writes `commit` and `commit_time` into latest.json
  (`packaging/update-manifest.sh`). The feed check skips any release whose `commit_time` is at or
  before this build's (`older_than_this_build` in `updates.rs`), whatever the versions say.
- **The rest of the stamp.** build.rs also stamps the commit SHA, the branch and the CI run
  (`OMEGA_STAR_BUILD_SHA`, `_BRANCH`, `_RUN`; client.yml sets them, else the checkout's `git`, else
  GitHub Actions' variables). It is in `omega_update_status` (`build`), Settings › Updates and
  Settings › About.
- **Channels.** `release` is only what release.yml builds (`OMEGA_STAR_CHANNEL=release`, or GitHub
  Actions running the `release` workflow). Everything else is `dev`: client.yml's CI builds,
  `tauri dev`, a local `tauri build`. `OMEGA_STAR_UPDATE_CHANNEL=release|dev` at launch overrides
  it (to try the updater from a dev build).
- **A dev build** never checks on a schedule or after sign-in, never downloads in the background,
  never installs, never relaunches and never shows the pill, even when a genuinely newer release is
  out. An explicit check (`omega_update_check`) only fills in `latest` and `lineage`. Settings ›
  Updates says "Development build (9d3e7b1, Oct 14, 2026) — ahead of release v0.3.0; updates off"
  and has **Install release anyway** behind a confirm (`update_install_anyway`). That asks the
  feed as `0.0.0` (bypassing the never-downgrade rule, as asked), or signed out on a Mac runs
  `brew install --cask --force`, then waits for Relaunch to Update like any update.
- **Homebrew's path** applies the same rule: the tag's commit and how it relates to this build's
  (`compare` status) come from GitHub via `gh`; a release that is older or the same commit is not
  offered. Without `gh`, the version decides.
- **`lineage`** (in the status and `update_latest`): `newer`, `older` (this build is ahead),
  `same` or `unknown`, from the SHAs, the ancestry, the commit times, or for a release without
  them its publish date.

**Homebrew** (`crates/omega-update/src/brew.rs`) stays for macOS:

- It is the fallback while signed out, if the tap is set up, and the setup path for a copy
  without the feed.
- The cask says `auto_updates true`. A plain `brew upgrade` leaves a feed-updated app alone,
  while `brew upgrade --cask omega-star` (what the fallback runs) still works.
- How it works: brew is found with the login shell's PATH and GitHub token. `brew update` and
  `brew info --json=v2` check, `brew upgrade --cask` installs, and a detached `sh` waiter
  relaunches after the click.

**Status, files and commands.**

- Every step is a dated line in `update.log` (the app's log dir).
- `updates.json` beside settings.json keeps the last check (`via: feed | brew`) and a pending
  relaunch, so the next launch says whether the update landed.
- Remind Me Later is per launch, in memory.
- The window gets the status as the `updates` event.
- Commands: `update_status`, `update_check`, `update_install` (feed: download now; brew:
  install), `update_setup` (brew), `update_restart`, `update_snooze {on}`, `update_open_log`,
  `update_latest` (with `lineage`), `update_download_installer`, `update_install_anyway`.
  - `update_latest` is `GET /api/v1/client/updates/latest`: version, date, notes and this
    computer's installer.
  - `update_download_installer` fetches `installers[<os>-<arch>]` with the Bearer, follows the
    302 to S3, and saves it to Downloads under a free name after checking SHA-256 and size.

**The pill** (`app/src/shell/updates/`) sits full width at the sidebar's foot, as a capsule in the
toolbar with tabs across the top, and as a corner badge with the sidebar hidden.

- With the feed it stays hidden while the download runs. It shows only Relaunch to Update or Retry
  Update; Settings › Updates shows the progress.
- Right-click has What's New…, Remind Me Later and Settings….

**Screenshots without a release (dev server only).**

- `?updatePill=available | downloading&p=0.42 | ready | installing | failed&why=…` forces the pill
  (clicks are rehearsed). It is compiled out of release and web builds (`import.meta.env.DEV`).

**Releases.** `scripts/release.sh` (macOS, on a Mac) and `.woodpecker/release.yaml` (Linux, on
Roadrunner) sign the updater bundles (`TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`).
`release.sh` then:

1. uploads the release to `s3://omegastar-artifacts-000000000000/client/releases/<version>/` (the
   releaser's AWS credentials);
2. writes `client/latest.json` last (`packaging/update-manifest.sh`), never moving it to an older
   version.

The public key is in `tauri.conf.json`. If the private key is lost, installed apps can never
update again.

## The page bridge (window side)

Rust emits the Tauri event `page_request` `{id, op, args, tab, caller}` and the window answers with
`invoke("page_response", {args: {id, ok, result?, error?}})`. Rust waits 30 s at most (2 min for
op `tool`, which may run a CLI) and fails fast if the window's bridge hasn't started. A tab's pane is
`section.pane[data-tab-id]` in the Stage (`aria-hidden` when not shown).
`app/src/omega/bridge/` runs it.

Agents drive the window while it is covered, minimized or behind a locked screen, so the main
window turns WebKit's background throttling off (`backgroundThrottling: "disabled"` in
`tauri.conf.json`; timers would otherwise slow to a crawl and a run could stall for minutes), and
every wait for an animation frame (`bridge/frame.ts`) falls back to a 100 ms timer, since a window
that isn't drawing gets no frames. A screenshot turns CSS transitions off while it takes the
picture, so styles are their end values rather than wherever a transition stopped.

- **Web tabs**: the same ops run inside the tab's native child webview (see "Navigation, records, web tabs
  and easels" above); refs and arguments are the same.
- **DOM ops** act on the shown page (the tab's pane, never the shell): `snapshot` returns an
  accessibility-style tree with `ref`s (`e12`), Playwright-shaped. `text` is the visible text.
  `click`, `type`, `press`, `scroll` and `select` take a `ref` (from the last snapshot) or a
  `selector`. `screenshot` is a PNG of the page (a 3D canvas included).
  - Input goes in as real DOM events, so React sees it: pointer, mouse and click events,
    native value setters plus `input`/`change` events, and key events.
  - If `tab` is given and isn't shown, the bridge selects it first and waits for it to mount.
  - Same-origin iframes (canvas) are reachable; cross-origin app tabs aren't, and say so.
- **Ops registered by features**: `registerPageOp(name, fn, {pane?})` in `app/src/omega/bridge/index.ts`
  (`fn(args, {tab, pane, tools})`; `pane: false` for ops that don't need a tab's DOM).
- **Functions an open page offers to tools**: `useTabApi(tab.id, name, fn)` / `exposeTabApi` (e.g.
  the CAD viewer's `cad_info`, a canvas's `canvas_read` / `canvas_apply`); a tool reaches them with
  `ctx.call(tabId, name, args)`, which shows the tab and waits for the page to offer it.
  Jev registers `jev_observe` and `jev_act` (the ultrafast page script: the indexed control table
  with a freshness marker, then guarded input) from `bridge/jev.ts`.
- **Page tools**: each page kind may export tools from `app/src/pages/<kind>/tools.ts`, as
  `{name, description, inputSchema, acts, run(args, ctx)}`. They work on the page's stored data
  (`omega/store.ts`), not on its DOM, so they work whether or not the tab is open. Once
  registered, the window reports the list with `invoke("page_tools_set", {args: {tools}})`.
  Rust lists them over MCP and forwards calls as `page_request {op: "tool", args: {name, args}}`.
  After a write, the store tells open pages to reload (`store.subscribe(prefix, fn)`).
  Tools write with `store.set(key, value, {origin: "tool"})` after `await store.sync()` (flushes
  pending autosaves); pages reload with `useStoreReload(key, fn)` from `omega/storeEvents.ts`
  (changes from other windows arrive over a BroadcastChannel). The contract is
  `app/src/pages/toolTypes.ts`; the list `app/src/pages/tools.ts`.

### Commission and Sites tools

From `app/src/pages/commission/tools.ts`. They use the same flow as the page, against the same
connections; in demo mode they use the demo servers. Every result says `mode: "demo" | "live"`.

| Tool | Acts | Does |
|---|---|---|
| `commission_scan_qr {qr, tab?, stepThrough?}` | yes | runs a scan in a Commission tab (opening one if needed) and returns the report: outcome, `commissioned` (Omegastar has it complete), `openItems` (e.g. EMS-ONLINE), each step's status and summary, the failed step's `{code, message, hint}`, the ids, the checklist and `next` |
| `commission_continue {tab?, from?, single?}` | yes | carries on the tab's run: retries the failed step (once its hint is dealt with) or takes the next step of a step-through run; `from: "enroll"` runs again from that step (a unit that came online after the run gave up waiting) |
| `commission_status {tab?}` | no | the mode and what live still needs, the current run and recent ones, the demo samples |
| `sites_list` | no | the sites with their EMS site ids |
| `sites_list_provisionings {site, status?, units?}` | no | a site's units (`units`: all, sim or real): serial, slot, endpoint, contract, status, last scan, EMS system, QR |
| `sites_commission_unit {provisioningId \| serial, site?}` | yes | opens Commission with that unit's QR filled in, for a person to run |

A run can outlast the bridge's 2 minutes (Enroll waits up to 2 min for a unit that enrolled before
its PLC answered). After 90 s the two acting tools answer with the run so far (`outcome: "running"`,
`next` says so) and the run carries on in the tab; `commission_status` follows it until `busy` is
false.

The pages label their controls (`aria-label`s on Commission, Camera, Retry from <step>, Step
through, each sample, each unit row and "Commission <serial>"), so `page_snapshot` and Jev can
drive them as well.

### Wiring tools

From `app/src/pages/wiring/tools.ts`, read-only, from the same source as the page (Omegastar, else the
demo capture; the result says `mode`).

| Tool | Acts | Does |
|---|---|---|
| `connections_list {site?, class?, status?, limit?}` | no | a site's runs (from/to code and port, class, status, `lengthM`, `sourceStatus`, cable or "spec pending (electrical design)", scenario, simulated), the summary by class and status, and the site BOM |

### Transit tools

From `app/src/pages/transit/tools.ts`, from the same reads as the page (`GET /tracking/shipments` and
`GET /shipments/{id}/tracking`, live from Omegastar; signed out, they refuse rather than guess).

| Tool | Acts | Does |
|---|---|---|
| `transit_list {status?, scenario?, reference?}` | no | the fleet board (default live: planned + in_transit): per shipment the BOL, truck, destination, ETA and `eta_method` with `eta_from` in words (`planned` = no usable GPS), late/early against the plan, km to go, progress, last fix, units, scenario, simulated |
| `transit_get {shipment, trail?}` | no | one shipment's tracking with its trail (newest `trail` fixes, oldest first) and the same summary |
| `transit_open {shipment?, tab?, space?}` | yes | shows the Transit page on a shipment, or the fleet board |

### EMS tools

From `app/src/pages/ems/tools.ts`, from the same reads as the page (`GET /ems/sites` and `GET /ems/sites/{site_id}`,
Omegastar's EMS gateway over cloud-EMS). Read-only towards the EMS: nothing in the page, the tools or the gateway
commands a site. SOC is two numbers, `soc_thermal_pct` (the P3s' TES beds) and `soc_electrical_pct` (BESS), never
averaged; power and SOC are hourly means of the latest hour with metered minutes, and null means not reported
(heartbeat-only sites send none). Without the gateway configured (503 `integration_not_configured`) they say so.

| Tool | Acts | Does |
|---|---|---|
| `ems_fleet {health?}` | no | counts by health, the SLA period, each source's freshness, and every site worst first: health and reasons, status, heartbeat age, both SOCs, last-hour delivered kW, fault codes and the worst one, SLA status and headline, console link |
| `ems_site {site}` | no | one site: the site, its systems (null when that read failed), the last 24 hourly readings and freshness |
| `ems_open {site?, tab?, space?}` | yes | shows the EMS page on a site, or the fleet |

### Inventory, Purchase orders and Inbound tools

From `app/src/pages/sheets/` (`inventoryTools.ts`, `ordersTools.ts`, `inboundTools.ts`).
Inventory, Purchase orders and Inbound read the Omegastar mirror (any tab, or none, sees the same
rows) and need Omegastar (a sign-in or a pasted key); Inventory and Purchase orders results say
`source: "omegastar"` and `server` (the host). Purchase-order writes go to Omegastar as the calling
agent (`X-Agent`) with an Idempotency-Key; orders imported from Ramp or InvenTree are read-only.

| Tool | Acts | Does |
|---|---|---|
| `inventory_query {search?, status?, location?, class?, view?, sort?, desc?, limit?}` | no | the rows as the page filters and sorts them, with `warehouses`; location rows carry `warehouse` and `countable`; `location` may be a bin code or a warehouse (its bins included) |
| `inventory_update {part, onHand?, reorder?, location?, lot?}` or `{updates: [...]}` | yes | **`onHand` is a count, recorded as an `adjust` stock move** for the difference from Omegastar's quantity now (read fresh), never written over it; a part in several places needs `location` (bin or warehouse) and/or `lot`. `reorder` PATCHes the part's `attrs.reorder_point`, keeping the other attrs. Every update is checked first, then recorded one by one; the result lists the `moves` with `before` and `after`. A failure says which update, the server's code and hint, and how many moves were already recorded |
| `inventory_export {path?, …filters}` | yes | the export table as CSV, or an .xlsx/.csv file |
| `orders_list {status?, search?, limit?}` | no | Omegastar's purchase orders, newest first, with `source` (omegastar, ramp, inventree), counts and USD totals per status |
| `orders_get {id}` | no | one order by PO number, Ramp PO id or uuid: its lines (null qty/price = the source does not say), link and the statuses it can move to (`next`, empty for imports) |
| `orders_create {vendor, title, lines, requester?, needBy?, project?, notes?}` | yes | `POST /purchase-orders`: a request (status `requested`) validated like the page's form; Omegastar assigns the PO number |
| `orders_set_status {id, status, note?}` | yes | `POST /purchase-orders/{id}/status`: requested → approved → ordered → received → closed (or ordered → closed), rejected / cancelled while open; Omegastar orders only |
| `inbound_list {status?, supplier?, search?, limit?}` | no | Inbound & receiving: Omegastar lots grouped by NetSuite PO, open work first |
| `inbound_get {id}` | no | one PO (by NetSuite PO ref) with its lots, or one lot (code or id) with its PO and allowed actions |
| `inbound_expect {po, part, qty, supplier?, supplierLot?, lotCode?}` | yes | registers an expected lot against a PO |
| `inbound_set_status {id, status: receive \| release \| quarantine, qty?, location?, note?}` | yes | receives (a receive move, then the lot's status), releases or quarantines a lot |

### My Zip tools

From `app/src/pages/zip/tools.ts`, reading `/api/v1/zip/me/*` as the page does: only the signed-in
person's own Zip records (a service key gets `requires_person`). Zip is read-only through Omegastar:
approving, commenting and changing a request happen in Zip (every record has its `zip_url`).

| Tool | Acts | Does |
|---|---|---|
| `zip_summary {}` | no | who I am in Zip, when it last synced, and counts (requests, open requests, approvals waiting on me, POs, receipts); `status` says no_zip_user / not_configured / requires_person |
| `zip_requests {state?, q?, limit?, cursor?}` | no | my Zip requests (requester or creator) with vendor, amount, state and how each is mine |
| `zip_request {id}` | no | one request with its approval chain, comments, line items and purchase orders |
| `zip_approvals {limit?, cursor?}` | no | approvals waiting on me, direct or through a queue (`queue_name`) |
| `zip_purchase_orders {state?, limit?, cursor?}` | no | my Zip POs: received share, receipts, invoice status, the Omegastar PO they match |
| `zip_purchase_order {id}` | no | one PO with line items, item receipts and invoices (refreshed from Zip on read) |
| `zip_matches {order}` | no | my Zip records linked to an Omegastar purchase order |
| `zip_sync {}` | yes | refreshes my records from Zip now (≤ 1 per 30 s); changes nothing in Zip |
| `zip_open {kind?, id?, tab?, space?}` | yes | shows My Zip on a request, PO or approval, or its lists |

## Drivers (who is driving)

Rust tracks drivers in the registry wrapper (`omega_mcp::DriverTracker`) and emits the `driver` event:
`{drivers: [{id, name, kind: "mcp" | "pane" | "jev", state: "acting" | "thinking", since, goal?,
reason?, announce, steps: [{tool, reason?, element?, ok, error?, ms, at}]}], stopped: [{id, until}],
announce}` (times are Unix ms; `invoke("driver_list")` returns the same now). An MCP driver's
`id` is its `Mcp-Session-Id` and its name the client's `clientInfo.name` ("Claude Code"). A driver is live from its first acting call and
until 30 s after its last; Jev runs and pane questions are live while they run.

The window draws the pill, the ring and the cards. `invoke("driver_stop", {args: {id}})` ends a
Jev run before its next action. For an MCP client or the pane, it refuses acting calls for 30 s
with: *Stopped by the user in Omega Star: they took the app back. Do not retry; tell them what
you were doing and wait…* `invoke("driver_resume", {args: {id}})` lets it back in early.
`announce: false` in settings hides the pill and ring for outside agents only (they're still
tracked; their entries say `announce: false`).

**Rust API** for the pane and Jev (`core.tracker()`):

```rust
tracker.tools() -> Vec<Tool>                          // the registry's tools + omega_driver_status
tracker.call(name, args, &caller).await -> Option<ToolOutput>   // refuses after Stop; records steps
tracker.begin(&caller, Some(goal))                    // a pane question / Jev run: live until end
tracker.set_acting(&caller, true | false)             // Jev phases
tracker.step(&caller, Step { tool, reason, element, ok, error, ms, at })   // steps outside the registry
tracker.end(&caller)
tracker.is_stopped(&caller.id) -> bool                // check before each Jev action
tracker.on_stop(|caller| …)                           // cancel a run/question when the person stops it
```

## The agent pane

`crates/omega-agent` holds:

- **The loop** (port of Copper's `Agent.swift` / copper-linux): tools from the registry with
  `Caller{kind: Pane}`, plus `mcp.json` servers as `server__tool`. Prompt caching follows Copper
  (`docs/intelligence.md` in Copper): at most 4 `cache_control` marks, stable prefix, sorted keys.
  No temperature, no thinking block, `tool_choice: auto`. The model's text before a tool call is
  shown as the step's words. The `maxTurns` budget applies.
- **The model lanes**:
  - gateway ("Omegastar" in Settings): OpenAI-compatible, LiteLLM, floating aliases
    `haiku`/`sonnet`/`opus`, with the router key Omegastar provides
  - Anthropic: the Messages API with your own key, used only while Omegastar provides none
- **Keys from Omegastar** (`omega-agent/src/omegastar.rs`): with the Exowatt sign-in
  (`omegastarToken`) it calls `GET {omegastar.url}/api/v1/intelligence` with
  `Authorization: Bearer <token>` and gets `{jev: {key, endpoint, model} | null,
  router: {key, url} | null, updated_at, agent}`. It asks at launch, on sign-in (and when the
  server URL or token changes), every 30 minutes, and again (at most once a minute) whenever a
  turn or a Jev run finds a key missing or the gateway answers 401/403. The answer is cached in
  the data dir as `cloud-intelligence.json` (mode 0600, valid only for the same host and
  person). A 401 signs out of Omegastar (the app gate comes back); 403 `sso_required`,
  `person_required`, `exowatt_only` and 503 `sso_not_configured` clear the keys and show the
  reason in Settings › Intelligence; a network error or other 5xx keeps the cached keys and
  retries. No setting holds the gateway or Jev key, and the keys never reach the window, the
  logs, events or MCP: `intelligence_status` reports what is provided (`router`, `jev`), when,
  and the last outcome.
- **Jev** (port of copper-linux `crates/copper-mcp/src/ultrafast.rs`): TypeSafe System One. The
  page side is `bridge/jev.ts`.
- **Tauri commands**: `agent_ask {text, withPage}`, `agent_stop`, `agent_new_chat`,
  `agent_chat_get`, `agent_servers_reload`, `intelligence_status`, `intelligence_refresh`.
- **Events**: `agent` (the chat: messages and activity rows, streamed), `intelligence` (the keys'
  status, never a key).

The window side lives in `app/src/shell/agent/`: the pane, the markdown, the activity rows, the
driver pill, ring and cards, and the Intelligence, Agents and Jev settings sections. It
registers through `app/src/shell/extensions.ts`.

### In the web app

The web build (`docs/web.md`) runs the same pane, overlay and settings sections; behind
`agentApi` (`shell/agent/api.ts`) the brain is a TypeScript port in `shell/agent/web/`, loaded on
first use:

- `agent.ts`: the loop (`agent.rs`): system prompt word for word plus one line on what a browser
  lacks, the transcript in the chat shape, sealing, cut-off and "act now" nudges, the turn budget,
  Stop and New chat. The chat is kept per person in localStorage (`omega-star.agent-chat.v1:<person>`).
- `model.ts`: the gateway lane (`model.rs`, `cache.rs`): `POST {router.url}/v1/chat/completions`
  straight from the browser (LiteLLM answers CORS), the same marks and sorted keys, the 4096-token
  fallback. The Anthropic lane stays desktop-only: its key would have to live in the page's storage.
- `intelligence.ts`: tiers, floating names and `GET /api/v1/intelligence` on the SSO cookie
  (`omegastar.rs`): asked at load, every 30 minutes, and again (once a minute at most) when a call
  finds a key missing or the gateway answers 401/403. Keys stay in memory; the Jev key is not kept.
- `tools.ts`, `appTools.ts`: the native registry's tools a browser can serve, with the native
  definitions (`docs/agent-tools.json`, generated by `crates/omega-agent/tests/tool_defs.rs`;
  rerun with `OMEGA_WRITE_AGENT_TOOLS=1` after changing one). Session ops go through `window.omega`,
  page ops and page tools through the in-process page bridge (`pageRequest` in `omega/bridge`).
  `NATIVE_ONLY` lists the rest with the reason; `web/tools.test.ts` fails on a native tool that is
  in neither list.
- `drivers.ts`: the driver tracker (`omega-mcp/src/drivers.rs`): same refusal, grace and payload,
  so the pill, ring and cards show the pane and Jev as on the desktop.
- `jev.ts`: the Jev loop (`jev.rs`). TypeSafe refuses CORS and its key stays on the server, so each
  System One request goes to `POST /api/v1/intelligence/jev` (`src/intelligence_jev.rs`), which
  adds the key.

Not in a browser: the local MCP server (outside agents use Omegastar's `/mcp` instead; Settings ›
Agents shows how), `mcp.json` servers, local files and the orb CLI, updates, saved passwords.

## Coverage

Everything a person can do in Omega Star, and the tool that does it for an agent. The
machine-readable map is [`mcp-coverage.json`](mcp-coverage.json): the capabilities below, every
Tauri command (a tool, or `internal:` / `person-only:` / `dev-only:` with why), every palette
command, every Settings section and every page kind. CI keeps it honest:

- `crates/omega-mcp/tests/coverage.rs`: every command in `lib.rs`'s `generate_handler!` is in the
  map; every tool any provider defines (omega-mcp, the window's page tools, omega-update,
  omega-account, omega-vault, Jev, `app/src-tauri`) is in the map and in this table; every page
  kind in the catalog has page tools of its own; every key of the settings is in
  `patch_schema()` (so `omega_settings_set` takes it), each section is in `omega_settings_get`'s
  description, each secret in `omega_secret_set`'s, and `passwords.agentAccess` stays refused.
- `app/src/mcpCoverage.test.ts`: every palette command (`App.tsx`, `Palette.tsx`), every
  registered keyboard command and Settings section, every page component kind, every settings
  key in `settings.ts` and every session op the UI calls is mapped to a tool that exists.

Reads and acts stay apart: tools that change something have `acts: true` (`readOnlyHint: false`;
the driver ring shows, Stop refuses them). Secrets are write-only; vault values never reach an
agent.

| Area | Capability | Tools | Status |
|---|---|---|---|
| Session | Read the session (spaces, their nav pages and records, splits) and the catalog (each space's nav, the global pages) | `omega_session`, `omega_catalog` | covered |
| Session | Open a page or internal app by catalog id (the sidebar, ⌘K) | `omega_open_page`, `omega_tab_open` | covered |
| Session | Show, close, reopen, move, rename tabs (sidebar nav and Recent, a Recent row's menu, ⌘W, ⌘⇧T) | `omega_tab_select`, `omega_tab_close`, `omega_tab_reopen`, `omega_tab_move`, `omega_tab_update` | covered |
| Session | Switch and edit spaces (catalog-driven: no create/delete) | `omega_space_select`, `omega_space_update` | covered (space_delete and session_reconcile stay internal: spaces come from catalog/spaces.json) |
| Session | Split two tabs, hide or show the sidebar | `omega_split_set`, `omega_layout_set` | covered |
| Session | Retired with pins and bookmarks (spaces have fixed navigation): answered, change nothing | `omega_tab_pin`, `omega_bookmark_add`, `omega_bookmark_remove`, `omega_bookmark_move`, `omega_bookmark_open` | covered (each answers `{changed: false, note}`) |
| Session | The archive (records age out after 12h/24h/48h/7d/never) | `omega_session_sweep`, `omega_settings_set` | covered |
| Session | Open one of our links (omegastar://open, page, canvas, canvas join; the server's /e/, /app/e/, /app/p/ and /c/ links) | `omega_open_link` | covered |
| Web tabs | Open a website in a web tab (agents only: the UI opens other apps outside Omega Star) | `omega_web_open` | covered |
| Web tabs | Read and drive the site (snapshot, text, click, type, keys, scroll, select, screenshot, wait) and Jev | `page_snapshot`, `page_text`, `page_click`, `page_type`, `page_press_key`, `page_scroll`, `page_select_option`, `page_screenshot`, `page_wait_for` | covered |
| Web tabs | Toolbar: back, forward, reload, stop, go to an address; where the tab is | `web_navigate`, `web_info` | covered |
| Web tabs | Sign in and autofill from saved accounts (gated by passwords.agentAccess) | `omega_sign_in`, `omega_autofill` | covered |
| Canvases | Easels on this machine: new, rename, list, delete | `omega_easel_new`, `omega_easel_rename`, `easel_list`, `easel_delete` | covered |
| Canvases | Draw on a board (read, add/update/move/resize/delete/connect, clear with confirm) | `canvas_read`, `canvas_apply` | covered |
| Canvases | Omegastar canvases: list, open, create, rename, delete | `canvas_list`, `canvas_open`, `canvas_create`, `canvas_rename`, `canvas_delete` | covered |
| Canvases | Share: members, invite (email or person), revoke invites, remove members, share links | `canvas_members`, `canvas_invite`, `canvas_invite_revoke`, `canvas_member_remove`, `canvas_share_link`, `canvas_people` | covered |
| Canvases | Join a share link; accept or decline an invitation; upload a board kept on this device | `canvas_join`, `canvas_invite_respond`, `canvas_upload` | covered |
| Canvases | Mentions (the canvas bell): read, mark read | `canvas_mentions`, `canvas_mentions_read` | covered |
| Pages | Any page: read and act on its DOM; what each page offers | `page_tools` | covered |
| Pages | Overview (space.home): goals | `goals_list`, `goals_add`, `goals_set` | covered |
| Pages | Manufacturing sheet (mfg.sheet): sheets, cells, new sheet | `sheet_list`, `sheet_read`, `sheet_write`, `sheet_add_sheet` | covered |
| Pages | Inventory (inventory.sheet): query, count (adjust moves), reorder points, export | `inventory_query`, `inventory_update`, `inventory_export` | covered |
| Pages | Purchase orders (procurement.orders) | `orders_list`, `orders_get`, `orders_create`, `orders_set_status` | covered |
| Pages | Inbound & receiving (procurement.inbound) | `inbound_list`, `inbound_get`, `inbound_expect`, `inbound_set_status` | covered |
| Pages | My Zip (procurement.zip): my Zip summary, requests, approvals waiting on me, POs with receipts and invoices, matches to an Omegastar PO, refresh, show a record (read-only: actions open in Zip) | `zip_summary`, `zip_requests`, `zip_request`, `zip_approvals`, `zip_purchase_orders`, `zip_purchase_order`, `zip_matches`, `zip_sync`, `zip_open` | covered |
| Pages | Deployment timeline (deploy.timeline) | `timeline_list`, `timeline_add`, `timeline_update`, `timeline_delete` | covered |
| Pages | Commission (deploy.commission): scan a QR, continue, status | `commission_scan_qr`, `commission_continue`, `commission_status` | covered |
| Pages | Sites (deploy.sites): sites, units, commission a unit | `sites_list`, `sites_list_provisionings`, `sites_commission_unit` | covered |
| Pages | O&M board (ops.board) | `ops_list`, `ops_add`, `ops_move`, `ops_update` | covered |
| Pages | EMS (ops.ems): the cloud-EMS fleet (health and why, status, thermal and electrical SOC, last-hour power, fault codes, SLA, heartbeat, freshness), one site's systems, faults, SLA and last 24 hours; show the page on a site (read-only) | `ems_fleet`, `ems_site`, `ems_open` | covered (outside agents read the same gateway with the Omegastar MCP server's `get_ems_*` / `list_ems_*` tools) |
| Pages | CAD viewer (cad.viewer): open a file, model info | `cad_open`, `cad_info` | covered |
| Pages | Orb (orb.studio): plan, apply | `orb_plan`, `orb_apply` | covered |
| Pages | Records (os.entity): find (⌘K Records), read, open | `record_search`, `record_get`, `record_open` | covered |
| Pages | My Tuesday (tuesday.mine) and a record's Tuesday panel: items, inbox, search, links | `tuesday_my_items`, `tuesday_inbox`, `tuesday_search`, `tuesday_item`, `tuesday_links` | covered |
| Pages | Tuesday writes: status/owner/due, comment, mark read, link, create, unlink | `tuesday_update`, `tuesday_comment`, `tuesday_mark_read`, `tuesday_link`, `tuesday_create_item`, `tuesday_unlink` | covered |
| Pages | Embeds (emu.twin, emu.global, app): state, address, reload, home, pop out | `embed_info`, `embed_navigate` | covered (the framed site is another origin; drive it as a web tab (omega_web_open)) |
| Pages | At a glance (exodyne.glance): lifecycle, workstream feeds, what needs someone | `glance_summary` | covered |
| Pages | ChangeWatch (changewatch): every change across Omegastar as a sentence, live, filtered (record kind, who: people vs agents and sims, simulation, hide simulations, search incl. a record id), older history from the server | `changewatch_list` | covered |
| Pages | Docs (docs.page): the doc open in a tab: outline, selection, level, live state; insert at the cursor or the end; the link to the page or a heading/block (copy it) | `docs_view_read`, `docs_view_insert`, `docs_view_link` | covered (reading and writing any page by id is the Omegastar MCP server's docs tools) |
| Pages | Docs (docs.home, docs.space, docs.search, docs.trash, docs.templates): open any Docs view; what it lists (recent, starred, spaces, a space's tree, search hits, trash, templates) | `docs_view_open`, `docs_view_list` | covered |
| Pages | Journey (mfg.journey): one P3 from parts to operating; open it on a serial (the P3 list by stage: omegastar_query /journeys) | `journey_get`, `journey_open` | covered |
| Pages | Unit (deploy.unit): one P3 in Omegastar and on its site EMS controller (read-only page) | `unit_get` | covered |
| Pages | Scene review (exodyne.scenes): the evidence manifest | `scenes_evidence` | covered |
| Pages | Site surveys (os.entity, exodyne.scenes): video/LiDAR metadata and modeled recorded vehicle use at capture-relative seconds; never live fleet status | `survey_evidence` (`site`, optional `seconds`) | covered |
| Pages | Wiring & cables (deploy.connections): a site's cable runs and BOM | `connections_list` | covered |
| Pages | Transit (deploy.transit): P3 shipments on the road, GPS trail, ETA and how it was found | `transit_list`, `transit_get`, `transit_open` | covered |
| Pages | Omegastar reads beyond a page (any /api/v1 GET) | `omegastar_query` | covered |
| Shell | Palette and keyboard commands (Settings, the field, ⌘K, the agent pane, the driver timeline, new chat, Escape) | `omega_commands`, `omega_command_run` | covered |
| Shell | Who is driving: drivers and their steps | `omega_driver_status` | covered |
| Shell | Stop / let back in a driver (the driver card) | — | person-only (Stop is the person taking the app back; an agent can't stop or resume another) |
| Shell | Error toast | — | n/a (it repeats a failed op's error, which the tool call already returns) |
| Settings | Every settings key: appearance (theme, density, motion, sidebar width, tint, tone, grain, glass, text size, corners, chrome, accent), agent, jev, mcp, omegastar, siteEms, commission, updates, tabs, passwords | `omega_settings_get`, `omega_settings_set` | covered (passwords.agentAccess is the person's: omega_settings_set refuses it) |
| Settings | Secrets (write-only): anthropicKey, omegastarKey, siteEmsPassword, siteEmsApiKey, bingoKey | `omega_secret_set`, `omega_secret_status` | covered (omegastarToken only via the Omegastar sign-in) |
| Settings | Connections › Test (Omegastar, the site EMS) | `omega_connection_test` | covered |
| Settings | Intelligence: what Omegastar provides, check now, test the model | `omega_intelligence_status`, `omega_intelligence_refresh`, `omega_agent_test` | covered |
| Settings | Agents: the pane's MCP servers (mcp.json), reload | `omega_agent_servers`, `omega_agent_servers_reload` | covered (Open mcp.json (the editor) stays the person's) |
| Settings | Layout: the layout Omega Star shows (spaces, nav, page sections) and your changes to it | `layout_get`, `layout_apply_ops`, `layout_customize` | covered |
| Settings | Plugins: the plugins shared with you, their status and versions | `plugins_list`, `plugin_install`, `plugin_uninstall` | covered |
| Account | Omegastar: status, sign in (opens the Google sign-in; the person finishes it), cancel, sign out, sync now, clear the local copy | `omegastar_status`, `omegastar_sign_in`, `omegastar_sign_in_cancel`, `omegastar_sign_out`, `omegastar_sync`, `omegastar_clear_cache` | covered |
| Account | Bingo picture: status, connect (opens the window), refresh, disconnect | `omega_account_status`, `omega_account_sign_in`, `omega_account_refresh`, `omega_account_sign_out` | covered |
| Updates | Status, check now (feed or Homebrew; a feed offer then downloads), install/stage | `omega_update_status`, `omega_update_check`, `omega_update_install` | covered |
| Updates | Set up Homebrew updates (macOS), Remind Me Later | `omega_update_setup`, `omega_update_snooze` | covered |
| Updates | Latest release (notes, installer) and Download the installer | `omega_update_latest`, `omega_update_download_installer` | covered |
| Updates | Relaunch to Update | — | person-only (relaunching is the person's click on the pill) |
| Passwords | Vault status and the accounts agents may use | `omega_vault_status`, `omega_vault_list` | covered |
| Passwords | Use Copper's Bitwarden sign-in (Settings › Passwords › Bitwarden › Use Copper's) | `omega_vault_connect_copper` | covered |
| Passwords | Save, delete, share, import passwords; unlock Bitwarden / 1Password; copy a password | — | person-only (secrets never reach agents; agentAccess gates sign-in/autofill only) |
| Agent pane | Ask the pane, read its chat, stop it, new chat | `omega_agent_ask`, `omega_agent_chat`, `omega_agent_stop`, `omega_agent_new_chat` | covered |
| Jev | Hand over a goal; one step; observe; extract (while Settings › Jev is on) | `jev_run`, `jev_step`, `jev_observe`, `jev_extract` | covered |
| Dev | Open the agent pane from a script (OMEGA_STAR_DEV_SEED=1 only) | `agent_pane` | dev-only |

Not offered on purpose: relaunching for an update, stopping or resuming another driver, managing
saved passwords (save, delete, share, import, unlock Bitwarden or 1Password, copy a password),
opening `mcp.json` or `update.log` in an editor, and a generic Omegastar write (writes go through
the page tools that own them). Favicons need nothing: `omega_session` shows each tab's.

## Who works on which files (while this is being built)

| Workstream | Owns |
|---|---|
| MCP coverage | `crates/omega-mcp/**` (keep `provider.rs`'s public API), `crates/omega-core/src/settings.rs`, `app/src-tauri/**` except `agent.rs`, `app/src/omega/bridge/{index,dom}.ts`, `app/src/omega/index.ts` + `settings.ts` + `store.ts`, `app/src/pages/*/tools.ts`, page `.tsx` edits needed for store reloads, `app/src/shell/settings/**` (Look, Keyboard and the dialog frame) |
| Agent and Jev | `crates/omega-agent/**`, `app/src-tauri/src/agent.rs` (+ one line each in `lib.rs` and the handler list), `app/src/omega/bridge/jev.ts`, `app/src/shell/agent/**`, `app/src/shell/settings/{Intelligence,Agents,Jev,Cloud}Section.tsx` |
| Look and speed | `app/src/shell/*.tsx` and `*.css` (not `agent/` or `settings/`), `app/src/styles/**`, page `*.css`, `app/index.html`, `app/vite.config.ts`, `tauri.conf.json` window chrome keys |
