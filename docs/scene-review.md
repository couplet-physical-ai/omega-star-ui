# ExoDyne scene review

Open **ExoDyne scenes** from Deployment or Simulations, or choose it in the page
palette. This is page kind `exodyne.scenes`, registered in the existing catalog
and lazy page registry. App, Sidebar, TopBar, Stage, tab trails, appearance and
person SSO remain owned by the existing shell. The page uses its toolbar/cards,
`Section`, `Fields`, `StatusPill`, `SignInGate` and `os.entity` timeline child tabs.
Only `scene` and `serial` are stored as page params. Review never updates acceptance.

Scenes follow the cached Oct 14 Copper story / Oct 15 checklist: Orb source →
manufacturing → transit → arrival → DEXI-5/Go2 survey → grading/trench/cables/power →
assembly → native lifecycle → QR/enrollment → EMS/EMU operations → main event →
Orb/twin refresh. Fresh Mac canvas readback and persisted-state acceptance remain
separate. Each scene has Previous/Next, delivered video choices, source/evidence,
the scoped record or missing proof, owner/status and next acceptance. Refresh
updates acceptance without replacing the playing video. Polling stops when hidden.

## Evidence sources

The existing review adapter on devbox `127.0.0.1:8300` owns the evidence manifest
at `/api/story`. It consumes the live tracker; it owns reconciliation. Its dated
main receipt, main → Orb lock and film artifacts remain labelled separately from
native reads through the signed-in client. Current acceptance is 5 done / 6 in
progress for Puranjay; SIM3 is accepted `recorded_simulation`, not field autonomy.
Failed/stale adapter refresh removes the current claim and retains source clocks.
No bundled sample or old audit is presented as a live tracker result.

Native reads use the existing `omega/data` transport and person session, only for
exact X04R1 root-P3 UUIDs from the evidence lock. Actual main is labelled only when
the configured host is exactly `omegastar.exowatt.com`; a loopback or unrelated
connection stays distinct. Opening a serial uses the shell's native record page
and its lifecycle rail / who-what-when timeline. This page performs no write calls.

During Vite development, `/scene-evidence/manifest`, `/scene-evidence/media/<key>`
and `/scene-evidence/evidence/<key>` forward only GET/HEAD to fixed existing
`127.0.0.1:8300` allowlisted story routes. Media retains Range support. No browser
cookies, Authorization, new keys, arbitrary host/path/query, redirects or producer
controls are forwarded. Missing files return pending/unavailable. JSON content
type/schema is checked so a hosted SPA fallback cannot become fabricated data.

The evidence middleware accepts only a loopback socket peer (IPv4, IPv6 or mapped
IPv4), ignoring forwarded headers. Remote requests are refused even when another
launch mode exposes Vite on all interfaces or Tailscale. The existing SSH relay
uses a loopback peer. Authenticated remote evidence transport remains follow-up work.

That middleware is **development only**. Other scene media in packaged desktop
and hosted `/app/` stays explicitly pending. The survey scene independently reads
native evidence through the existing person connection, even without a local
manifest. It discovers bounded site-document pages, GETs both full camera bodies
and their blob metadata with cache age zero, and binds the exact accepted X04R1
source, scenario, receipt, logical identity, body SHA and content address.

Hosted survey media uses same-origin `/api/v1/blobs/{validated-id}/content` with
the existing session cookie. Desktop requests `os_survey_media({documentId})`;
Rust validates the person, accepted document, blob metadata, bounded bytes and
content hash before returning binary IPC. JavaScript verifies size/hash again
and owns a temporary Blob URL. Replacement, hiding, sign-out, expiry, errors and
unmount revoke it; a late canceled result is also released. Native metadata
refreshes every 60 seconds and expires after 120 seconds. A failed refresh or
60-second read deadline removes playable content. Successful refresh preserves
the active player. No key or bearer token enters this media adapter.

The survey remains `recorded_simulation`: kinematic replay, simulated controls,
placeholder anchor and no field transform. Publishing evidence does not establish
native vehicle In use, measured survey accuracy or OS3 completion. Actual hosted
and packaged playback/seek require a person-session smoke after publication and
deployment; fixture acceptance does not establish that result. No server route,
production deployment, connection config or SSO exception is introduced here.
The interim review remains
<http://127.0.0.1:18300/story?review=sensor#orb> on the existing Mac tunnel.

## Reuse and owner coordination

Based on Collin's `mvp` `69270483`, not backend main. The scene route adapts Orb's
FrameGallery previous/next/media behavior to React; it imports no Svelte code.
The existing shell and entity components supply the UI. Anthony's open journey
PR23 and Puranjay's liveviews PR19 remain separate owner work; no branch is copied
or merged to obtain their UI. Coordinate Collin (`crijock`) on placement and
authenticated packaged/hosted transport; Anthony on journey payload; Felipe on
native lifecycle / hosted EMS acceptance. This PR targets `mvp` only.

Six historical main installs differ from the paused construction follower's zero
new installs. Twenty-five root P3s differ from 200 serial records including
components. Site connections are zero in the 23:07 main readback. SIM-EMU links,
derived commissioned/Operating and delivered films do not complete native
`in_deployment`, hosted online/operating, field controls or full-site engineering.
Current six-Hive scenes differ from draft future two-Hive concepts. No old forecast
figures or historical prototype BOMs are promoted to current issued design.

## Validation

Run `npm run typecheck`, `npm test`, `npm run build`, `npm run build:web` in
`client/app`, and `cargo test --workspace` in `client`. Focused tests cover signed
out gating, current status scope, page params/native child tabs, zero writes,
retained playback, hidden abort, HTML/schema failure and the proxy boundary.
The root `scripts/check.sh` remains required; use a dedicated `_test` database.
