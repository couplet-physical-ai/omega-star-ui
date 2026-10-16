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
| Deploy | By hand: `client/scripts/deploy-web.sh` (see [Deploy](#deploy)). CI does not deploy the web app. |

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
  - A path without a file extension falls back to `index.html`. With no build present, the server
    answers 503.
  - `assets/` are cached for a year (`immutable`). HTML is cached `no-cache`.
- The server operations doc covers this in full: `docs/operations/aws.md` → "Web client (`/app/`)" on
  `main`, also at omega-star.docs.exowatt.com.
- The server binary deploys as usual: CI on push to `main`, then `deploy.yml` over SSM. The web
  bundle deploys separately and needs no server restart, because files are read per request.

**Client** (`client/app`, `mvp`):

| File | What it does for the web build |
|---|---|
| `src/omega/platform.ts` | Defines `isWebDeploy` (`import.meta.env.MODE === "web"`), `WEB_HIDDEN_KINDS`, `webCatalog()` and `asset()` (public files under the `/app/` base). **Start here.** |
| `vite.config.ts` | In `--mode web` only: base `/app/`, output `dist-web/`. The desktop build is unchanged (base `/`, `dist/`). |
| `src/omega/data/web.ts`, `client.ts` | In the web build, the data backend uses same-origin `/api/v1`. At boot it reads `GET /api/v1/auth/me`; a 401 means signed out. Sign-in goes to `/auth/login?next=<page>`, sign-out to `POST /auth/logout` then a reload. The `/sync/changes` long-poll loop is the same as on desktop. |
| `src/omega/connect.ts` | `request("omegastar", …)` is a same-origin fetch. `"site-ems"` still answers `needs_desktop`. |
| `src/shell/AppGate.tsx` | The required sign-in. `SSO_VIAS` includes `"session"`, which is what `/auth/me` reports for the web build's cookie. **Removing it locks every web user out.** |
| `src/pages/registry.ts`, `pages/tools.ts`, `pages/home/*` | Hidden page kinds are not registered, so a stored tab of one shows "Can't open". Their page tools and links are gone too. |
| `src/shell/settings/*`, `WebAccountSection.tsx` | Settings sections that only make sense on desktop are hidden. Account shows the Omegastar person. |

`npm run dev:web` is a different thing and still works as before. It is the local UI-only dev
server on :5288, which reaches Omegastar through the Vite proxy `/os-api` with a dev key. It is not
the production web build.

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

## What the web build leaves out (and why)

| Left out | Why |
|---|---|
| EMU twin (`emu.twin`), EMU Global (`emu.global`) | Part of the EMS stack, kept out with it |
| Orb (`orb.studio`) | Runs the local `orb` CLI on folders on disk |
| Agent pane, Jev, MCP server, driver overlay | The agent loop and the MCP server live in Rust on the desktop |
| In-app updates, macOS glass, window controls | Desktop-only by nature |
| Connections, Intelligence and other key/desktop settings | Nothing to configure: the browser uses the SSO session |

To hide another page kind on the web, add it to `WEB_HIDDEN_KINDS` in `src/omega/platform.ts`. To
hide desktop-only UI, gate it on `isWebDeploy`. Both are covered by `platform.test.ts`.

**Known rough edges:**

- The palette's Ctrl/⌘+T and W don't work in the browser, because the browser keeps those keys.
- Opening a local file that refers to other local files (a `.gltf` next to its `.bin`, inventory
  export to a path) needs the desktop app. Use drag-and-drop or the file picker.

## Deploy

Run this from a checkout of the branch you want live (normally `mvp`), with a clean tree:

```sh
AWS_PROFILE=exowatt-sso bash client/scripts/deploy-web.sh            # build, upload, swap
AWS_PROFILE=exowatt-sso bash client/scripts/deploy-web.sh --dry-run  # print what it would do
```

What the script does:

1. Runs `npm ci` if needed, then `npm run build:web`, which writes `client/app/dist-web/`.
2. Uploads `s3://omegastar-artifacts-000000000000/app/<sha12>/app.tar.gz`. A dirty tree gets a
   `-dirty` suffix.
3. Uses SSM `AWS-RunShellScript` on the Omegastar box `i-00000000000000000` (us-east-1) to:
   - unpack into `/opt/omegastar/app/releases/<sha>`;
   - atomically swap `/opt/omegastar/app/current`;
   - keep the newest 5 releases.

Credentials: you need SSO admin on account 000000000000 (`exowatt-sso`). The GitHub deploy role can
only write `releases/*` and `infra/*` in that bucket, not `app/*`. That is why the web deploy is
manual and not a CI job.

**Verify:**

```sh
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -H 'Accept: text/html' https://omegastar.exowatt.com/app/
# expect: 302 https://omegastar.exowatt.com/auth/login?next=%2Fapp%2F   (signed out)
```

Then open the URL signed in. Overview should show "Live from Omegastar". The Deployment space should
pin only Overview and Deployment timeline.

**Roll back:** point `current` at an earlier release. No restart is needed:

```sh
sudo ln -sfn /opt/omegastar/app/releases/<old sha> /opt/omegastar/app/current
```

To do it remotely, send the same `ln` through SSM.

## Before the next deploy: check this

- **Canvas needs the server canvas routes.** After 9da545d, `mvp` moved the Canvas page onto
  Omegastar's `/api/v1/canvases` REST + WebSocket. Those routes live on the server branch
  `wp/canvas` and were **not on `main`** when this was written (2026-10-15). If you deploy a web
  build from a later `mvp` before `wp/canvas` is on `main` and deployed, every Canvas tab will 404.
  Check with `git ls-tree -r --name-only origin/main src | grep -i canvas`.
- **Sign-in must accept the session cookie.** `AppGate.tsx` `SSO_VIAS` must keep `"session"`, and
  its vitest case (web session at `@exowatt.com` is accepted, a gmail session is the wrong account)
  must pass.
- **Run the gates:** `cd client/app && npm run typecheck && npm test && npm run build:web`.

## Ideas, not done

- Deploy the web bundle from CI by giving the deploy role `s3:PutObject` on `app/*` and adding a
  job to the client workflow.
- Offer the agent pane on the web by running `omega-agent` on the server and streaming it to the tab.
- For outside agents driving the web UI, route the server's MCP to the open tab.
- A direct route from the web to the site EMS (CORS plus real certs on site-controller, or a cloud-EMS
  tunnel) would let the web run the enroll step itself instead of waiting for the site relay.
