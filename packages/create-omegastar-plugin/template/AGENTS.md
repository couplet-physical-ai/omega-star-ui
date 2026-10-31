# __OSP_NAME__ — notes for agents (and people) changing this plugin

This is an **Omega Star plugin**. It is a Module Federation remote that Omegastar stores and Omega Star renders
**natively**, inside its own React tree, on desktop and on the web. Plugin id `__OSP_ID__`, remote name
`__OSP_REMOTE__`. Platform docs: https://omega-star.docs.exowatt.com/platform/plugins/ (also `/api/v1/platform/llms.txt`).

## Files

| Path | What |
|---|---|
| `omegastar-plugin.json` | The manifest (`omegastar-plugin/1`): id, version, `host` ranges, `exposes`, `contributes`, `apis`, `settings` |
| `src/Page.tsx` | The default export of the `./Page` expose. Each expose `./X` is `src/X.tsx` by default |
| `src/page.css` | Styles. Every selector starts with `.__OSP_REMOTE__-` |
| `apis/__OSP_SLUG__.json` | The config API this plugin uses (`omegastar-api/1`). `publish` saves it on the server |
| `src/Page.test.tsx` | Vitest against a fake host (`@exowatt/omegastar-sdk/testing`) |
| `src/generated/<slug>.ts` | Typed `Api` interfaces from `npm run types` (generated; do not edit) |

## Commands

```sh
npm install                # @exowatt packages come from https://npm.dev.example.internal/ (.npmrc)
npm run dev                # serve on :5173; prints the "Load from URL" link for Settings › Plugins › Developer
npm test                   # vitest: renders pages with renderWithHost
npm run typecheck
npm run build              # dist/ (remoteEntry.js, mf-manifest.json, omegastar-plugin.json), then validate
npx omegastar-plugin validate --remote  # the server checks apis/*.json and space icons too (saves nothing)
npx omegastar-plugin pack  # dist/<id>-<version>.zip + the digest Omegastar will compute
npm run release            # build + publish --current (needs a key, see below)
npx omegastar-plugin publish --current --flight ana@exowatt.com,bo@exowatt.com
npx omegastar-plugin status
npm run types              # src/generated/<slug>.ts from the server's /platform/apis/<slug>/types.ts
```

Server: `--server <url>`, else `OMEGASTAR_URL`, else `https://omegastar.exowatt.com`. The key comes from
`OMEGASTAR_KEY`, else `~/.config/omegastar/key`. It must be an **SSO-minted** key, because self-minted keys get
`403 not_verified` on platform writes. Never commit a key.

## Rules

1. **Bump `version`** in `omegastar-plugin.json` before every publish. If a version is re-uploaded with different
   bytes, the server answers `409 conflict`. Identical bytes are a no-op.
2. **Only the SDK talks to Omegastar.** Use `useCollection`, `useRecord`, `useEndpoint`, `useApi` (with
   `.batch(ops)` for several writes that must land together), `useMutation`,
   `coreRequest`, `coreUpload`/`coreBlob`/`useBlobUrl` (files: upload, then show or download), `useTable`/`useRow`
   (the read-only core mirror) and `useNavigate`. Never call `fetch` with a token, and never point an `<img>` at
   `/api/v1/blobs/…` (it fails on desktop): the plugin never sees a token. Everything runs as the signed-in person, with their permissions.
3. **React, react-dom, `@exowatt/omegastar-sdk` and `@exowatt/omegastar-ui` come from the host.** They are shared
   singletons with `import: false`, so they are never bundled. Keep them in `peerDependencies` and
   `devDependencies`. Do not add another copy, another React renderer, or a global state library that patches React.
4. **CSS is global and never unloaded.** Prefix every selector with `.__OSP_REMOTE__-`. CSS modules get that prefix
   automatically. Use Omega Star's tokens (`var(--ink)`, `var(--ink-2)`, `var(--line)`, `var(--panel)`, …) so that
   light and dark both work. Do not import `@exowatt/omegastar-ui/styles.css`, because the host already has it.
   `validate` warns about unscoped selectors.
5. **Every `component` in `contributes` names a key of `exposes`.** Exposes have a kind: `page`, `section`, `widget`
   or `command`. Pages get the id `plugin:__OSP_ID__/<page id>`. Nav entries go into a space (`procurement`,
   `manufacturing`, …) with `before`/`after`/`index`. Sections go onto layout-aware pages, for example
   `"parent": "page:os.entity"` with `"when": {"entity": "part"}`.
   **A big plugin gets its own space** in the sidebar and space switcher: `contributes.spaces` =
   `[{"id": "my-space", "name": "…", "purpose": "…", "icon": "git-fork", "color": "green", "home": "<page id>",
   "after": "operations"}]`. Its id is new (not `procurement`, `manufacturing`, … — `validate` refuses those), its
   `icon` is one the app draws (`validate` lists the problem; `validate --remote` asks the server), `color` is one of
   orange, amber, green, blue, purple, pink, slate, red, and the space lands on `home`. Nav entries with
   `"space": "my-space"` fill it (≤ 9 is a good limit; put secondary views in tabs inside a page). Another
   installed plugin that already claims the id wins, and yours is skipped with a warning.
6. **Config API first.** Store data in a config API: a collection, or a query/connector/tool/proxy endpoint in
   `apis/<slug>.json`. Do not run your own backend unless you must, and then use a `proxy` endpoint. A new API starts
   as `"status": "draft"`, which only you and admins can call. Set it to `"live"` before you flight the plugin to
   anyone.
7. **Accessible UI.** Use native elements (`button`, `label` + `input`, `ul`), keep everything keyboard operable, and
   use `@exowatt/omegastar-ui` parts (`FlowPage`, `PageHeader`, `Panel`, `FlowEmpty`, `ErrorLine`, `DataTable`, `Drawer`,
   `Field`, …) instead of hand-made look-alikes.
8. **Allowed bundle files:** `.js .mjs .css .json .map .svg .png .woff2 .wasm .txt`. The limits are ≤ 1 000 files
   and ≤ 20 MiB. `pack` leaves out anything else (such as `index.html`) and warns.

## Shipping to people

`publish` uploads the version. `--current` makes it the version people get. `--flight a@…,b@…` turns the plugin on
for those people, who then see "Plugin available → Install" in Omega Star. Admins can flight to everyone or to
departments. Nobody's layout changes until they install or accept an update.
