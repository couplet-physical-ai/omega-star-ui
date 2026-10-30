# @exowatt/create-omegastar-plugin

```sh
npm create @exowatt/omegastar-plugin@latest my-plugin -- [--id exowatt.my-plugin] [--name "My plugin"] [--api my-plugin]
```

This scaffolds an Omega Star plugin from `template/`. It contains:

- `omegastar-plugin.json`: one page, a Procurement nav entry, and one config API.
- `src/Page.tsx`: uses `@exowatt/omegastar-sdk` hooks and `@exowatt/omegastar-ui` parts, with scoped CSS.
- `src/Page.test.tsx`: a Vitest test with `renderWithHost`.
- `apis/<slug>.json`.
- `vite.config.ts`, which uses `omegastarPlugin()`.
- `AGENTS.md`, which holds the plugin rules for agents.
- `.npmrc`, which points `@exowatt` at `https://npm.dev.example.internal/`.

`--link-packages <omega-star>/client/packages` points the three `@exowatt` dev dependencies at a local checkout
using `file:` links. Build them first with `node client/scripts/build-packages.mjs`, then install with
`npm install --install-links`. The template uses only the published package names.
