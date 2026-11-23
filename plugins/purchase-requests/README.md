# Purchase requests

The reference Omega Star plugin (`exowatt.purchase-requests`), built the way an outside author builds one: scaffolded
with `create-omegastar-plugin`, using only `@exowatt/omegastar-sdk` and `@exowatt/omegastar-ui`.

- **Page** *Purchase requests* in Procurement, after Purchase orders: status strip (draft → submitted → approved →
  ordered, rejected), search and "Requested by" filter, the request table, a **New request** drawer (part from the
  core mirror, quantity, need-by, notes) and a request drawer with **Submit**, **Approve** / **Reject**, **Create PO**
  and **Open part**.
- **Section** *Purchase requests* on part records (`os.entity`, `when.entity = part`) with **Request this part**.
- **Widget** *Open requests* and the Cmd-K command **New purchase request** (opens the page with `new=1`).

Data lives in the config API `purchase-requests` (`apis/purchase-requests.json`): collection `requests`, query
`status-counts` (strip and widget), tool endpoint `create-po` (`create_purchase_order`). Approvers are the plugin
setting `approverEmails` (set with `PATCH /api/v1/platform/plugins/exowatt.purchase-requests {"settings":…}`) plus
platform admins.

```sh
# from the repo root: build the packages the file: links point at, then the plugin
(cd app && node ../scripts/build-packages.mjs)
cd plugins/purchase-requests
npm install                # .npmrc sets install-links: the packages are copied, not symlinked
npm test && npm run typecheck
npm run build              # dist/, then validate
npx omegastar-plugin pack  # dist/exowatt.purchase-requests-<version>.zip + digest
npm run release            # build + publish --current (SSO-minted key; see AGENTS.md)
```
