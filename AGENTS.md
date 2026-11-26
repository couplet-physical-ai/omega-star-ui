# Omega Star UI — rules for agents and humans changing this repo

`omega-star-ui` is the Omega Star app: the Tauri desktop app (`app/src-tauri`, `crates/`), the web build served at
`/app/`, the layout catalogue (`catalog/`), the design system, the `@exowatt/omegastar-*` packages (`packages/`) and
the example plugin (`plugins/`). The server is [omega-star-core](https://github.com/Exowatt-PhysicalAI/omega-star-core);
docs, skills and the module catalogue are in [omega-star](https://github.com/Exowatt-PhysicalAI/omega-star)
(<https://omega-star.docs.exowatt.com>). Start with [`README.md`](README.md) and [`docs/architecture.md`](docs/architecture.md).

## The checks

```sh
cd app && npm ci && npm run typecheck && npm run lint && npm test   # npm registry: https://npm.dev.example.internal/
cargo test --workspace                                                 # from the repo root
```

Roadrunner runs the same on every PR and `main` push (`.woodpecker/ci.yaml`): **check-web** (typecheck, lint,
`npm run test:ci`, the package tests and builds, the purchase-requests plugin) and **check-rust**
(`cargo test --workspace`). A green local run is not a green build: check the remote one (below).

## CI/CD

Builds run on **Roadrunner** (Exowatt's Woodpecker + Dagger CI, `.woodpecker/`; console https://cicd.apps.exowatt.com,
Woodpecker repo 441). Check them with `gh rr status`, `gh rr watch`, `gh rr logs`, `gh rr rerun`
(`-R Exowatt-PhysicalAI/omega-star-ui`; install: `gh extension install Exowatt-Labs/gh-roadrunner && gh alias set rr
roadrunner --clobber`) — never `gh run`, which cannot see them. The exceptions are the two macOS workflows on
GitHub Actions, checked with `gh run`: the per-push build `.github/workflows/client.yml` (artifact
`omega-star-macos-aarch64`, installed by `scripts/mac-ship.sh`) and `.github/workflows/brew-proof.yml`, a manual
(`workflow_dispatch`) check of the Homebrew channel that builds and publishes nothing. Never add a GitHub Actions
deploy or release job.

| Workflow | When | What |
|---|---|---|
| `.woodpecker/ci.yaml` | PRs, `main` pushes, manual on `main` | check-web, check-rust |
| `.woodpecker/release.yaml` | tag `v*`; manual with `RELEASE_BUILD=1` (build only) | signed Linux `.deb` + the GitHub release (`scripts/rr-release.sh`) |
| `.woodpecker/deploy.yaml` | `main` pushes after green `ci`; manual on `main` | the `/app/` web deploy (`scripts/rr-deploy-web.sh`) |
| `.github/workflows/client.yml` | every push (installers on `main` / on demand) | the macOS app; Windows and Linux installers |
| `.github/workflows/brew-proof.yml` | manual only | tap, install an older cask, `brew upgrade --cask omega-star` on a clean Mac |

**Desktop releases** are `scripts/release.sh vX.Y.Z` from a laptop (`--dry-run` first): it bumps `Cargo.toml` and
`app/package.json`, tags and pushes; Roadrunner (`release.yaml`) builds the `.deb` and creates the GitHub release of
this repo; the script builds the macOS bundle on `$OMEGA_MAC_BUILD_HOST` over ssh, Developer ID signs, notarizes and
staples the app and the DMG with the vendored `packaging/macos/exo-macsign` (no keychain; [`packaging/macos/README.md`](packaging/macos/README.md)), adds the DMG, publishes the update
feed to S3 (`client/releases/<version>/`, then `client/latest.json`, never backwards) and bumps the cask in
`Exowatt-PhysicalAI/homebrew-omega-star` (`packaging/render-cask.sh`). Never tag by hand. Details:
<https://omega-star.docs.exowatt.com/desktop/releases/>.

**Web deploy**: every green `main` push builds `app/` (`scripts/web-build.sh`, Node 22, Dagger),
uploads `releases/<sha>/app.tar.gz` and runs `/opt/omegastar/bin/deploy-web.sh <sha>` on the box over SSM
(`scripts/rr-deploy-web.sh`, commit status `ci/failsafe-deploy`). `/app/` never moves backwards. Redeploy =
`gh rr rerun` or a manual Roadrunner pipeline on `main`; out of band = `scripts/deploy-web.sh` (your own AWS and
`gh`). Ship the server first when the UI needs new routes. See [`docs/web.md`](docs/web.md) › Deploy.

Fixed names other systems depend on, never renamed: the S3 keys `client/latest.json` and `client/releases/…` in
`omegastar-artifacts-000000000000`, the routes `/api/v1/client/*`, the updater pubkey in `tauri.conf.json`, the
bundle id `com.exowatt.omegastar`, the artifact `omega-star-macos-aarch64`.

## Contracts with omega-star-core

omega-star-core compiles in or tests against a pinned copy of these UI-owned files (`contracts/ui/` there, listed
in its `contracts/ui.paths`):

- `catalog/*.json` (layout, icons, spaces, pages) and `catalog/fixtures/layout/`
- `app/src/ui/human/glossary.json`
- `app/src/docs/schema/**` (schema, URL and attribute cases, fixtures)
- `app/src/docs/editor/static/CANONICAL.md`
- `plugins/purchase-requests/apis/*.json`
- `packages/omegastar-sdk/src/types*`

Changing one is a two-step change: land it here first, then bump core with `scripts/contracts.sh sync <ui ref>`
(its CI checks the copy offline). Say so in the commit or PR. A new page kind, space or icon needs that bump before
the server accepts it. The HTTP API is core's: the app talks to `/api/v1` only, and generated API types come from
the server (`omegastar-plugin types`).

## Client test flake guard (landmines)

`npm run lint` in `app/` (Roadrunner `ci` › check-web) runs oxlint with the
[landmines](https://github.com/interfere-inc/landmines) test rules over the app's, packages' and plugins' TypeScript
(`scripts/lint.sh`):

- no test retries and no raised per-test timeouts: fix the cause instead;
- no fixed real-time sleeps in tests: await the operation or the event it emits, or move time with
  `vi.useFakeTimers()`;
- no `vi.waitFor` / `expect.poll` on spy or request-recorder state: await a promise the handler resolves;
- MSW must use `onUnhandledRequest: "error"`; tests are named `*.test.ts(x)`, sit beside their subject, and
  fixtures are `<subject>.fixture.ts` (no `__tests__/`).

Old violations are frozen in `app/.oxlintrc.json`: `allow` holds each file's exact count (keys are repo-root paths,
`app/src/…`) and `overrides` lists old file layouts. Counts only go down. When you fix one, lint names the new count
to write, or tells you to delete the entry at 0. Never raise a count, add a file, or disable a landmines rule inline
(`scripts/lint.sh` fails on that). Mocks and comments are not checked.

## Gotchas

- `catalog/layout.json` is generated from `catalog/layout/*.json` and carries the app version: run
  `npm run build:layout` in `app/` and commit it (`npm run pretest` fails on a stale one).
- `docs/agent-tools.json` is generated: `OMEGA_WRITE_AGENT_TOOLS=1 cargo test -p omega-agent --test tool_defs`.
- Big build output goes off the root disk on shared machines (`CARGO_TARGET_DIR`); the release build of the
  desktop app uses fat LTO, so iterate with the CI build (`scripts/mac-ship.sh`) or `scripts/mac-dev.sh`.
- Never Docker for PostgreSQL; this repo needs none (the server's tests live in omega-star-core).
