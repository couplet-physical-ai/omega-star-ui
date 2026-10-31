# @exowatt/omegastar-plugin

The dev dependency of every Omega Star plugin project. It provides the Vite preset and the
`omegastar-plugin` CLI (CONTRACT §7.3). Start a project with `npm create @exowatt/omegastar-plugin@latest <dir>`.

```ts
// vite.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { omegastarPlugin } from "@exowatt/omegastar-plugin";

export default defineConfig({ plugins: [react(), omegastarPlugin()] });
```

`omegastarPlugin()` reads `omegastar-plugin.json` and sets up the following:

- A Module Federation remote. The remote's name and entry come from `remote`, and each expose `./X` comes from
  `src/X.tsx`.
- The host's shared singletons (`react`, `react-dom`, `@exowatt/omegastar-sdk`, `@exowatt/omegastar-ui`), with
  `import: false`, so they are never bundled.
- `base: "./"`, `dist/` output with `mf-manifest.json`, and the manifest copied into `dist/`.
- CSS-module class names prefixed with the remote name.
- A CORS-enabled dev server that serves `/omegastar-plugin.json`.

Options are `{ root, port, manifest, exposes }`.

| Command | What it does |
|---|---|
| `dev [--port N]` | Port: `--port`, else `OMEGASTAR_PLUGIN_PORT`, else 5173. Serves the plugin and prints the "Load from URL" link, plus the `omegastar://plugin-dev` and web links |
| `build` | Runs `vite build`, then `validate` |
| `validate [--host-shared react=19.3.1,…] [--remote]` | Applies the server's manifest rules (§5.1, including `contributes.spaces`), checks `apis/*.json`, `dist/` against the source manifest, shared ranges against the host versions, bundle limits, and CSS scoping. `--remote` (needs a key) also runs each `apis/*.json` through `POST /platform/apis/validate` and checks space icons against the server's `$defs.SpaceIcon`; nothing is saved |
| `pack [--json]` | Writes `dist/<id>-<version>.zip` and prints the §5.2 digest that Omegastar computes on upload |
| `publish [--current] [--flight a@…,b@…] [--no-apis] [--note …]` | Upserts the plugin, PUTs each `apis/*.json`, uploads the zip, checks that the digest matches, and flights to the listed people |
| `types [slug…]` | Writes `src/generated/<slug>.ts` from `GET /platform/apis/<slug>/types.ts` |
| `status` | Shows the published versions, the current version and the audience, and whether the local build is published |

The server is set by `--server`, then `OMEGASTAR_URL`, then `https://omegastar.exowatt.com`. The key is a Bearer
key from `OMEGASTAR_KEY` or `~/.config/omegastar/key`, and it must be SSO-minted.

The library also exports `buildIndex` and `canonicalJson`, which are the canonical bundle index and digest.
`test/` checks them against the shared server fixture `test/fixtures/plugin-digest-fixture.json`.
Run the tests with `npm install && npm test` in this directory.
