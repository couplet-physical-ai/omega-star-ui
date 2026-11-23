# Omega Star on the web (`/app/`)

The same Omega Star client also runs as a web app. The Omegastar server hosts it at
**<https://omegastar.exowatt.com/app/>**. It is the same React code as the desktop app, built in a
different mode. It is not a fork or a rewrite, so every page change ships to both.

| | |
|---|---|
| URL | <https://omegastar.exowatt.com/app/> |
| Who can open it | Office network only (the security group's `omegastar-office` prefix list), then Google SSO with an `@exowatt.com` account |
| Backend | The Omegastar server on the same origin: `/api/v1/*` with the SSO session cookie (`os_session`). No API keys in the browser, no CORS. |
| First shipped | 2026-10-15. Server `main` f136ecd; client `mvp` 9da545d; first bundle `9da545df737f` |
| Deploy | With the server: every Roadrunner deploy of `main` builds and installs the web app of the same commit (see [Deploy](#deploy)). |

## How it works

```
browser ──► omegastar.exowatt.com (Caddy) ──► omegastar (axum)
              /app/*     static files from OMEGASTAR_APP_DIR, behind require_session (SSO)
              /api/v1/*  the API, signed in by the same os_session cookie
              /auth/*    Google SSO login/logout; /auth/login?next=/app/... comes back to the page
```

**Server** (repo root, `main`):

- `src/web_app.rs` serves the build from `OMEGASTAR_APP_DIR`, default `/opt/omegastar/app/current`.
  - It sits behind the same `require_session` gate as `/`, so a signed-out browser is sent to
    Google and back to the page it asked for.
  - A path without a file extension falls back to `index.html`, and so does a page link
    `/app/p/{kind}` (kinds have dots). With no build present, the server answers 503.
  - `assets/` are cached for a year (`immutable`). HTML is cached `no-cache`.
- The server operations doc covers this in full:
  [AWS › Web client](https://omega-star.docs.exowatt.com/operations/aws/) on omega-star.docs.exowatt.com.
- The server binary deploys from omega-star-core (Roadrunner, over SSM). The web bundle deploys from this repo
  (see [Deploy](#deploy)) and needs no server restart, because files are read per request.

**Client** (`app/`):

| File | What it does for the web build |
|---|---|
| `src/omega/platform.ts` | Defines `isWebDeploy` (`import.meta.env.MODE === "web"`), `WEB_HIDDEN_KINDS` (Orb only), `webCatalog()` and `asset()` (public files under the `/app/` base). **Start here.** |
| `vite.config.ts`, `webBuild.ts` | In `--mode web` only: base `/app/`, output `dist-web/`, plus `release.json`, `manifest.webmanifest` and `sw.js` (see [Offline and the installed window](#offline-and-the-installed-window)). The desktop build is unchanged (base `/`, `dist/`). |
| `src/omega/data/web.ts`, `client.ts` | In the web build, the data backend uses same-origin `/api/v1`. At boot it reads `GET /api/v1/auth/me`; a 401 means signed out. Sign-in goes to `/auth/login?next=<page>`, sign-out to `POST /auth/logout` then a reload. The `/sync/changes` long-poll loop is the same as on desktop. |
| `src/omega/connect.ts` | `request("omegastar", …)` is a same-origin fetch. `"site-ems"` still answers `needs_desktop`. |
| `src/shell/AppGate.tsx` | The required sign-in. `SSO_VIAS` includes `"session"`, which is what `/auth/me` reports for the web build's cookie. **Removing it locks every web user out.** |
| `src/pages/registry.ts`, `pages/tools.ts`, `pages/home/*` | Hidden page kinds are not registered, so a stored tab of one shows "Can't open". Their page tools and links are gone too. |
| `src/shell/settings/*` | Settings sections that only make sense on desktop are hidden. Account shows the Omegastar person and their photo (`GET /api/v1/me/photo`); Connections shows this server, the site relay and Scans. |
| `src/shell/browserKeys.ts` | The ⌥ (Alt) twins of the shortcuts browsers keep (see [Keys](#keys)). |

## Offline and the installed window

The web build works offline the way the desktop app does, within what a browser allows.

| | Desktop app | Web build |
|---|---|---|
| Data mirror | `omega-data` `mirror.bin.zst`, per server + person | IndexedDB `omega-star-mirror`, per origin + person (`src/omega/data/webDisk.ts`) |
| At start | The person's copy, then the sync feed | The same: the last verified account (`omega-star.os-web.account.v1`, who it is, never a credential) opens its copy before `/auth/me` answers, so pages render at once and offline |
| Writes | Debounced (2 s), atomic | Debounced (2 s), one IndexedDB transaction, one writing tab (Web Locks), flushed on `pagehide`; over 500k rows the copy is dropped, not written |
| Sign-out, another person, Clear cache | The copy is wiped | The same, plus the offline plugin files |
| Session refused (401) | Signed out, copy kept | The same |
| GET cache (`os_query`) | Memory, the last body offline | Memory, the last body offline |
| App shell | On disk | Service worker `/app/sw.js` (`src/shell/offline/`): `/app/assets/*` cache first, page loads network first with the cached `index.html` offline (or when the gateway answers 502/503/504), one cache per build id. `/api/*`, `/auth/*`, `/app/release.json` and writes are never cached, and the SSO redirect passes through untouched. |
| Plugins | Verified bundle cache | Cache first for `/api/v1/platform/plugins/{id}/files/{sha256}/{path}` only (digest-addressed, immutable) |
| Window and Dock icon | The app | Install from the browser (Chrome/Edge: the install icon in the address bar; Safari: File › Add to Dock). `manifest.webmanifest`: "Omega Star", standalone, scope `/app/`, the app icon. |

The offline banner ("Offline — showing data from 10:42") and the account's "synced" time come from the copy's last
sync. A reload after a deploy still loads the new `index.html` (network first), so "New version · Reload" works as
before. To check it: load `/app/`, wait for "Live", go offline in DevTools, reload; the shell and the mirrored pages
render with the offline banner.

`npm run dev:web` is a different thing and still works as before. It is the local UI-only dev
server on :5288, which reaches Omegastar through the Vite proxy `/os-api` with a dev key. It is not
the production web build.

## Links

Every view has one link, and **⌘⇧C** (Ctrl+Shift+C off the Mac) copies the link to the focused
tab with a quiet "Link copied" toast. In a split, that is the focused pane. ⌘C itself is never
touched. The same command is in ⌘K, in the tab's right-click menu ("Copy link", or "Copy address" for a
site), in Settings › About › This browser, and on the Mac in Edit › Copy Link to This View. Pages call
`copyViewLink(tab)` from `src/shell/share` for their own Copy link buttons.

| What the tab shows | Link (`https://omegastar.exowatt.com…`) | Desktop link |
|---|---|---|
| A record (`os.entity`) | `/e/{type}/{id}[?space={space}&{view params}]` (also `/app/e/…`) | `omegastar://open/{type}/{id}[?space=…]` |
| A shipment | `/app/p/deploy.transit?space=deployment&shipment={id}` | `omegastar://page/deploy.transit?…` |
| Any other page | `/app/p/{kind}?space={space}&{view params}` (the old `/app/?open={kind}&…` still opens; `/app/?space={space}` alone opens that space's Overview, a plugin space's `home`) | `omegastar://page/{kind}?space=…&…` |
| A server canvas | `/c/{id}` | `omegastar://canvas/{id}` |
| A website or app tab | that site's own address | none |
| A local board or file | no link ("This view has no link") | none |

- **One builder.** `linkFor(tab)` (`src/shell/share/linkFor.ts`) on the grammar in
  `src/shell/deepLink.ts`, which also parses every form. The server is Settings › Omegastar's URL
  (production by default), or the web app's own origin.
- **Params are generic but safe.** A key is `[A-Za-z][A-Za-z0-9_]{0,31}`. Keys that name a site or a
  file (`url`, `path`, `dir`, `file(s)`, `doc`, `join`, `local`, `cwd`, `favicon`, `utm_*`) never go
  in or come out. A value with `://`, a `javascript:`/`data:`/`file:`/`blob:`/`omegastar:` prefix or a
  control character is dropped. At most 16 params of 1024 characters each; the whole link fits in 2048
  (the last params go first). A link can never open a `web` or `app` tab.
- **The space comes along.** A page link names the space its tab is in (`space=`, first, so trimming
  never drops it): a space's Overview (`space.home`) is that space's, and any page opens in the
  recipient's space of that id (spaces come from `catalog/spaces.json`). A space they don't have:
  their current one. Records and canvases keep their canonical addresses, with no space.
- **Address bar.** In a browser, the address follows the focused tab through `history.replaceState`
  (no reload, no history entries): `/app/e/…`, `/app/p/{kind}?…`, `/app/c/{id}`. A reload or a pasted
  address opens the same view. A website tab shows `/app/`.
- **Inside Omega Star.** An Omega Star address typed into ⌘T, opened by a page as a site, or clicked in
  the shell opens its own tab instead of a web tab. In a browser, ⌘-click, middle-click,
  `target=_blank` and `omegastar://` links stay the browser's.

### Opening a link in the desktop app first

The server sends a person's browser from `/e/{type}/{id}` to `/app/e/{type}/{id}` (same query). Bots,
non-HTML clients and `?card=1` still get the card. The web app then decides, once per page load
(`decideHandoff` in `src/shell/share/handoff.ts`):

| Situation | Result |
|---|---|
| Desktop app, phone or iPad, bot or headless browser, background tab | Opens here |
| A reload or back/forward, or the same link handed off in the last minute | Opens here (never loops) |
| Settings › About › This browser (or the handoff screen) says "This browser" | Opens here |
| Settings › About › This browser says "The app" | Tries the app |
| Automatic, and this browser has seen the app answer one of its links in the last 45 days | Tries the app |
| Automatic, and the desktop app reported itself from this OS in the last 45 days, but never answered here | Opens here, with a quiet "Open in the desktop app" offer |
| Automatic, no desktop app (or no answer within 1.5 s) | Opens here |

Trying the app shows "Opening in Omega Star…" with the record's headline and kind (from `/api/v1/unfurl`)
and goes to the `omegastar://` link with a one-time `handoff` nonce. The desktop app echoes the nonce
(`POST /api/v1/me/desktop-apps` `{…, handoff}`), and the page polls `GET /api/v1/me/desktop-apps` for
`last_handoff` for up to 8 s. Only that answer shows "Opened in the Omega Star app" (with **Open here
instead** and **Always open links in the browser**) and marks this browser as one the app answers
(`omega-star.links.app-answered.v1`). A window blur or hidden tab is never taken as "opened": the file
picker, a password manager or the OS prompt blur the page too. No answer from an offer says "The desktop
app didn't answer"; no answer from an automatic try opens here without a word. The choice is stored per
browser (`localStorage`), never synced; ⌘K and `omega_command_run` set it too (`links.open-in.auto`,
`links.open-in.app`, `links.open-in.browser`).

The signed-in desktop app reports itself with `POST /api/v1/me/desktop-apps` `{platform, version}` on
sign-in and every 12 hours, using its SSO key (a self-asserted key gets 403 `desktop_sso_required`). The
web app reads `GET /api/v1/me/desktop-apps` and keeps the answer for 6 hours. QA on a dev build only
(`import.meta.env.DEV`): `localStorage["omega-star.links.debug-has-app"] = "1" | "0"` stands in for the
server, and `localStorage["omega-star.links.debug-launch"] = "opened" | "none"` acts out the app.

A record link names the space it was copied in (`?space=`, first), so it reopens there for anyone who
has that space. A link can arrive before the layout that adds what it names: a cold start, or a plugin installed a
moment ago. If it names a plugin page or a space this window's catalog doesn't have yet, it waits for one layout
fetch, at most 10 s; built-in pages and spaces open at once (`settleLink` in `src/shell/deepLink.ts`). A space
still missing (its plugin isn't installed or doesn't reach you) or hidden opens the link in the space you're in,
and a page still missing opens its space's Overview. A toast says which. A shipment (no record page) links to the Transit page on it. A copied link that had to
leave something out says so in the toast: "Link copied, without the file (it's on this computer)" or
"without some details (too long for a link)". Shared canvases (`/c/{id}`) are desktop-only: the server
page has no browser button and no auto-jump.

## Commissioning on the web (iPad)

Commission and Sites are in the web build. A browser reaches Omegastar but never a site EMS
(self-signed certs, site network, no CORS), so a run splits at the scan:

1. The page parses the label, resolves it and records the scan (`POST /provisionings/{id}/scan`,
   `device.kind` `phone` on a touch screen), signed in as the person holding the device.
2. The **site relay** (orb-seam-omegastar `ems-bridge --loops enroll --await-scan`, next to the site
   controller) picks up scanned units, enrolls them and posts `/provisionings/{id}/enrolled`.
3. The page waits on `GET /provisionings/{id}` for that result (`RELAY_WAIT`, up to 3 min) and reads
   the checklist back. Retry from Enroll keeps waiting; it never calls the site.

The desktop app does the same when Settings › Connections has Omegastar but no site EMS; with a site
EMS set up it enrolls the unit itself, as before.

The Commission page's **iPad** button shows a code for `/app/?open=deploy.commission&camera=1`, which
survives the sign-in redirect and opens the page with the camera on. At a glance, Sites and Unit
follow `/sync/changes` while on screen, so every scan and enrollment shows up without Refresh.

## Keys

Browsers keep some chords for themselves and never hand them to a page: ⌘/Ctrl+T, ⌘/Ctrl+⇧T, ⌘/Ctrl+W,
Ctrl+Tab and Ctrl+⇧Tab (also ⌘N, ⌘⇧N, ⌘⇧W and ⌘Q, which Omega Star doesn't use). In a browser each
Omega Star shortcut on one of them has a twin that gets through, `src/shell/browserKeys.ts`:

| Desktop app | In a browser (also) | What |
|---|---|---|
| ⌘T (and ⌘L) | ⌥T | Search to open a page, record or app |
| ⌘⇧T | ⌥⇧T | Reopen what you just closed |
| ⌘W | ⌥W | Close the page in front |
| Ctrl+Tab / Ctrl+⇧Tab | ⌥↓ / ⌥↑ | Next / previous open page |
| View › Enter Full Screen (⌃⌘F) | ⌃⌘F, or "Enter full screen" in ⌘K (off the Mac: F11) | The Fullscreen API on the page |

- Twins are read by `e.code` (⌥T types "†" on a Mac) and only outside text fields and editors, where ⌥
  types characters and ⌥↑/↓ move the caret. ⌃⌥ (spaces), Docs' ⌥←/→ (off the Mac) and the Docs tree's
  ⌥⇧↑/↓ are untouched. The original chords still work wherever the browser passes them on.
- The build shows its own keys: Settings › Keyboard, ⌘K hints, menus and tooltips use `shownKeys()`.
- Mac or not is one answer for the whole window (`isMac` in `ui/human`: `userAgentData.platform`, then
  `navigator.platform`, then the user agent), so the keys acted on and the labels shown agree.

## What the web build leaves out (and why)

| Left out | Why |
|---|---|
| Orb (`orb.studio`) | Edits local OrbLang folders and runs the local `orb` CLI; a stored tab says "opens in the desktop app" |
| The local MCP server, `mcp.json` servers | They run on the desktop; outside agents use Omegastar's `/mcp` (Settings › Agents) |
| Your own Anthropic key | It would have to live in the page's storage; the pane uses Exowatt's access |
| In-app updates, macOS glass, window controls | Desktop-only by nature |
| A direct site EMS connection (Settings › Connections › Site EMS) | Needs the site network and its own certificate; the site relay does it (Commission on the web) |

The agent pane (⌘E / Ctrl+E), Ask about this page (⌘⇧E), the driver pill and Jev work on the web:
see [agents.md › In the web app](agents.md#in-the-web-app). ⌥⌘J opens Chrome's DevTools console
instead, so Agent activity is in the ⌘K palette.

The EMU pages are in the web build. **Site in 3D** (`emu.twin`) frames the person's own twin at
`http://127.0.0.1:8810/` exactly as the desktop app does: 127.0.0.1 is a trustworthy origin, so an https page
may frame and probe it. Chrome's Local Network Access asks the person once to let Omega Star reach apps on this
device (the page says to choose Allow); refused, the page says how to allow it. A browser that blocks the
request without asking reads "isn't running, or this browser didn't let Omega Star reach it".
**Fleet in 3D** (`emu.global`) shows the same card as the desktop app (EMU desktop, or the fleet overview).

To hide another page kind on the web, add it to `WEB_HIDDEN_KINDS` in `src/omega/platform.ts`. To
hide desktop-only UI, gate it on `isWebDeploy`. Both are covered by `platform.test.ts`.

**Known rough edges:**

- ⌘T, ⌘W, ⌘⇧T and Ctrl+Tab are the browser's: use their ⌥ twins ([Keys](#keys)).
- Local files go through the browser's pickers. CAD viewer: pick a `.gltf` together with its `.bin`
  and textures (or drop them, or a folder); a `.gltf` opened alone asks for its folder
  (`showDirectoryPicker()`, else `<input webkitdirectory>`). Workbooks open and save with
  `showOpenFilePicker`/`showSaveFilePicker` in Chromium, else a file input and a download.
- `inventory_export` can't write to a path: agents get CSV text; a person's click downloads the file.
- A record's file opens in a new tab when the browser can show it (PDF, image, video, text, all from
  the same-origin bytes); anything else downloads.
- Settings › Passwords says where logins are filled (the browser's own manager or its extensions);
  Omega Star's vault (keychain, `bw`, `op`, imports) is in the desktop app only.
- Links to other apps open in a new tab through a real link click inside the click; outside a click,
  a blocked tab says so in a toast.

## Deploy

From cutover, every green push to `main` of this repo deploys the web app on its own: Roadrunner's deploy
pipeline (`.woodpecker/deploy.yaml`, waiting in `scripts/cutover/deploy.yaml` until then; `scripts/rr-deploy-web.sh`)
builds `app/` with `scripts/web-build.sh` (`npm ci`, `npm run build:web`, Node 22), uploads
`releases/<sha>/app.tar.gz` (+ `.sha256`) to the artifacts bucket, and runs the box's
`/opt/omegastar/bin/deploy-web.sh <sha>` (installed by omega-star-core) over SSM, which installs it into
`/opt/omegastar/app/releases/<sha>` and swaps `current`. `/app/` never moves backwards: the pipeline compares the
box's web commit with this one on GitHub (a box still on a pre-split omega-star commit counts as older), and the
box swaps only if it still serves what the pipeline saw. Commit status `ci/failsafe-deploy` records each deploy.
There is no GitHub Actions deploy. The build's Reload id is the commit's tree hash (12 hex), so a redeploy of the
same tree asks no open tab to reload. Until cutover the monorepo's deploy ships `/app/`.

`scripts/deploy-web.sh [--dry-run]` is the out-of-band path: the same build and guarded ship from a clean
checkout of a commit on `origin/main`, with your own AWS (SSO admin on 000000000000) and `gh` credentials.

**Verify:**

```sh
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -H 'Accept: text/html' https://omegastar.exowatt.com/app/
# expect: 302 https://omegastar.exowatt.com/auth/login?next=%2Fapp%2F   (signed out)
```

Then open the URL signed in. Overview should show "Live from Omegastar". The Deployment space should
pin only Overview and Deployment timeline.

**Roll back:** revert on `main` (the next deploy is newer). By hand, on the box (or through SSM), with a
release still in S3: `/opt/omegastar/bin/deploy-web.sh <old sha>`, or point `/opt/omegastar/app/current` at an
earlier `releases/<sha>` (`ln -sfn` beside it, then `mv -T`). No restart is needed.

## Before the next deploy: check this

- **Canvas needs the server canvas routes.** After 9da545d, `mvp` moved the Canvas page onto
  Omegastar's `/api/v1/canvases` REST + WebSocket. Those routes live on the server branch
  `wp/canvas` and were **not on `main`** when this was written (2026-10-15). If you deploy a web
  build from a later `mvp` before `wp/canvas` is on `main` and deployed, every Canvas tab will 404.
  Check with `git ls-tree -r --name-only origin/main src | grep -i canvas`.
- **Sign-in must accept the session cookie.** `AppGate.tsx` `SSO_VIAS` must keep `"session"`, and
  its vitest case (web session at `@exowatt.com` is accepted, a gmail session is the wrong account)
  must pass.
- **Run the gates:** `cd app && npm run typecheck && npm test && npm run build:web`.

## Ideas, not done

- For outside agents driving the web UI, route the server's MCP to the open tab.
- A direct route from the web to the site EMS (CORS plus real certs on site-controller, or a cloud-EMS
  tunnel) would let the web run the enroll step itself instead of waiting for the site relay.
