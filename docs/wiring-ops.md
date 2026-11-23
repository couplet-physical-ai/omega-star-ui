# Network cable operations, power and BoM

Open **Deployment → Wiring & cables** (`deploy.connections`). Select a site to see its
recorded cable lifecycle and materials next to evidence from
[the wiring repository](https://github.com/Exowatt-PhysicalAI/wiring).

## One page, two sources of truth

- **Recorded operations:** OmegaStar's connections, functional locations and computed site BOM.
  Pull, termination and test status come from those records—not a model, animation or copied schedule.
  Select a run to see its ports, source status, scenario, cable lot and test-evidence id; open
  its canonical record for the complete recorded details. Removed runs remain visible but leave the
  active BOM.
- **Design evidence:** the wiring producer's versioned power budget, network counts and equipment/cable
  design BoM, stored as a site document with contract `exowatt-wiring-evidence@1`. The page does not
  fetch a devbox file or embed another application. Desktop credentials, web sessions and the existing
  loopback development proxy use the same authenticated OmegaStar reads.

Design evidence is deliberately **not** another inventory ledger or live EMS telemetry feed. Its
quantities must not be added to the recorded site BOM: the scopes overlap. It is **not a released
procurement BOM**, and cannot certify electrical design, protection, network policy or commissioning.
Unknown losses stay unknown rather than turning into zero. Cable lengths retain their own weakest
source status, separate from specification status and any known part number. Connections missing
a specification are counted explicitly as excluded from the design cable quantities.
Every model remains labelled simulated,
even if a source value carries a measured or engineering status.

## Release target and live connection

The client is now on OmegaStar **`main`**: the former `mvp` branch was promoted by PR #1
(`931fca8`, 2026-10-16). Wiring changes target `main` directly and preserve its vehicle/survey,
transit and commissioning features. No second client branch or iframe is required.

A source merge is not a web deployment. Release the web bundle through the approved
[hosted web delivery process](https://omega-star.docs.exowatt.com/operations/web-delivery/), using an eligible merged
source and its protected smoke/rollback receipts; the browser reads the main instance's same-origin
`/api/v1` with its existing SSO session. Backend deployment alone does not install a web bundle.
The evidence document must also exist in that instance: neither a browser test fixture nor a
loopback publication populates main OmegaStar. Missing evidence is shown honestly without
hiding recorded cables or inventing design values.

## Publish from wiring

Use the wiring repository's `omegastar-evidence` command:

```sh
bin/wiring omegastar-evidence /path/to/wiring.json --out /tmp/wiring-evidence.json
bin/wiring omegastar-evidence /path/to/wiring.json --apply
```

The first command is offline and dry-run. The second is explicitly opt-in and restricted to the
existing `X04R1` wiring scenario/site at `http://127.0.0.1:8080`; the site must already exist. It uses
the local simulated deploy producer key without exposing it in the page. Neither command operates
hardware or changes cable lifecycle, inventory, commissioning or EMS state. This integration does
not authorize production publishing.

From the wiring repository, check main readiness without writes:

```sh
bin/wiring omegastar-evidence-preflight /path/to/wiring.json \
  --base-url https://omegastar.exowatt.com:18444 \
  --env-file ~/.config/exodyne/omegastar-main.env \
  --out /tmp/wiring-main-readiness.json
```

It checks the existing simulator identity, site, and exact document content, reports absent
sites/documents, and never creates them. A successful local apply is not main publication.

The producer recomputes the summary from the validated wiring graph, not potentially stale sibling
`power.json` or `bom.json` files. Identical evidence is idempotent; changed content creates another
document rather than overwriting history. See the producer's integration guide for validation and
transport guards.

## Reading evidence safely

The client validates the document's site binding, contract, scenario, variant, source hash, nested
fields, finite nonnegative quantities, array limits and UTF-8 size before displaying it. The newest
valid evidence is selected by **publication timestamp**, not content-derived UUID order. History is
bounded to ten pages; any truncation or rejected wiring evidence is disclosed. Unavailable or older
servers do not hide the site's cable records.

The reader also recomputes the document's deterministic UUID from the exact stored body bytes,
using WebCrypto SHA-256. A patched body—even whitespace-only—fails identity validation rather
than appearing aligned merely because its graph hash was retained. Publish a new canonical
snapshot instead of editing a document in place. The producer enforces the same bytes on replay.

The evidence hash is compared to recorded runs from the same scenario:

- **Aligned:** all relevant active runs carry that hash.
- **Mismatch:** at least one carries another hash; do not treat the model as the current installed design.
- **Unverified:** no comparable runs or incomplete hash metadata.

This is a revision comparison, not field verification. Snapshot publication time is distinct from the
live cable-read timestamp. No automatic republishing occurs. Refresh the evidence explicitly after
a design change.

## Network and refresh behaviour

Copper Ethernet is recorded as `control` in the existing backend cable-class enum. When a producer
sets `route.plane = network`, it appears alongside fibre in the **Network** tab; ordinary control
runs remain in Control. No catalog migration or remapping of historical records is required.

While visible, the page refreshes cable records and evidence ten seconds after each completed read.
It does not stack timer-driven requests, stops polling while hidden and ignores results from an old
site or connection. If a connection or location read fails, the refresh waits for all sibling reads
to settle before reporting the failure and scheduling the next attempt; a slow evidence/BOM request
cannot be left running behind a new timed poll. Failed refreshes disclose that retained records may be stale. Connection and
functional-location lists follow up to 100 pages of 200 rows (enough for the current 7,573-run model);
a larger result is labelled partial. The site BOM remains the backend-computed roll-up.

The `connections_list` page tool has the same evidence and alignment, includes lot/test ids, and
accepts a `plane` filter. Its summary covers loaded records; its returned list limit never changes
the server-computed BOM.

## Validation

```sh
cd app
npm run typecheck
npm test -- --maxWorkers=4
npm run build
npm run build:web
```

Fixtures are test-only. In ordinary use there is no bundled-data fallback when OmegaStar is unavailable.
