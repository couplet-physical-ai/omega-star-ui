# ExoDyne scenes

Open **ExoDyne scenes** (page kind `exodyne.scenes`) from Deployment or Simulations, or from the
page palette. Everything on the page is read from Omegastar; the client holds no scene list,
clip, pinned id or local adapter.

Use **Story** to choose a sequence. Its scene list, position count and Previous/Next buttons stay within that
story, even when other stories have the same scene numbers. Switching stories opens its first available scene
and unmounts the previous scene's media. The tab remembers both the story and scene.

A scene-only deep link selects that scene's story; an explicit `story` parameter takes priority. With neither,
the first available story is selected. An unavailable story is stated explicitly and offers the available
stories, without playing another sequence. An unavailable scene within a known story opens its first scene.

## Where the data comes from

- **Scenes:** `GET /api/v1/documents?kind=scene-evidence`. One document per scene, schema
  `exowatt.scene-evidence/1`: the scene's id, title and order, its recorded clips (blob id,
  SHA-256, size, content type, label, classification, provenance) and linked records. The page
  lists each selected story's scenes in order; a scene uploaded twice shows its newest document; a document that is
  not a valid scene is counted ("not readable"), never shown.
- **Clips:** the blob of each clip. The hosted `/app/` streams `/api/v1/blobs/{id}/content` with
  the session cookie; `npm run dev:web` streams `/os-api/blobs/{id}/content` through the Vite proxy
  (its `OMEGASTAR_DEV_KEY`). The desktop app calls `os_survey_media({documentId, blobId})`: Rust
  checks the signed-in person (`/auth/me`), that the document lists the blob, the blob's hash, size
  and content address, downloads at most 64 MiB, verifies the bytes, and JavaScript checks size
  and hash again before playing a temporary Blob URL (revoked when the clip changes or unmounts).
- **Classification:** every clip shows its `classification` (e.g. Recorded simulation, Recorded
  screen capture) and its source project, shot, renderer and rendition.
- **Linked records:** each entity opens its record tab. Site records and scene-linked sites both
  show the site's **Vehicles & survey data** panel. No scene document is needed to find a survey
  on a site. It lists the site's documents (no server-side `kind` filter, up to ten pages) and
  keeps video/LiDAR documents whose JSON body has schema `exowatt.survey-native-document/1`.
  Published documents carry their type in that body; envelope `kind`/`schema`, when present, must
  agree (Omegastar indexes video as `survey-video` and LiDAR/poses as `survey-artifact`). Unrelated site notes and pose/support artifacts are ignored. No backfill or producer
  change is required. Malformed survey documents or mismatched blob metadata are counted; a
  safety limit or repeated cursor is explicitly partial.
  Network/authentication failures are errors, never empty-success lists.

Nothing loads while the tab is hidden. With no scene documents the page shows "No scenes uploaded
yet" and how they get there; a scene without clips says "No recordings uploaded for this scene."

## Vehicles and survey data

Select a vehicle/capture to play its video and inspect the associated LiDAR. Artifacts are paired
only when robot, source run, source site, capture interval and receipt hash match. LiDAR-only
captures remain selectable, and missing video or LiDAR is stated rather than borrowed from a
different vehicle or run.

**Vehicle state is recorded, not operational.** The source currently supplies modeled simulation
usage events, not a live fleet receiver or a vehicle-status write endpoint. The panel shows
Available → In use → Released from those events, with timestamps and the last recorded state.
The badge follows video playback relative to the declared capture start; without a video it shows
capture-start state. A matching resource/run/site, valid timestamp and monotonic sequence are
required; missing or corrupt usage is Unknown. Opening or playing a survey never dispatches a
vehicle, changes inventory serial status, or claims that a physical aircraft is in use. This is
why the panel is not a second editable fleet ledger.

**Omegastar vehicle status, when the server has it.** Above the recordings, the panel lists the
site's vehicles from Omegastar's own records (`GET /vehicles?site_id=` and `/vehicle-events`,
omega-star proposal 0007): current status (Available / In use / Retired), since when, and recent
events. The panel only reads these; the reviewed `orb-omegastar vehicle-usage` producer writes them.
Simulated vehicles (`attrs.simulated`) are labelled as replayed from the recorded survey, not a
physical fleet. A server without the routes (404) shows "no vehicle records yet" and keeps the
recorded timeline below; other failures are shown as errors, never as an empty fleet.

**LiDAR is loaded on request.** Load LiDAR preview reads at most 64 MiB, verifies declared size and
SHA-256, and shows a bounded representative XY point sample with height colors, point/invalid-row
counts, time range and coordinate extents. The parser yields while reading large CSVs. Its CSV
columns are `t_s,x_m,y_m,z_m` and optional `ground`; coordinates are metres in the declared sensor
frame. The point view covers the full capture, not a synchronized video frame, SLAM output,
georeferenced map or an accuracy-qualified engineering survey. Source frame, anchor caveats and
capture limitations remain available alongside the evidence. Download verified CSV provides the
complete verified file, not the point sample.

Browser CSV reads use the same-origin blob endpoint and session cookie (or the loopback dev
proxy), checking MIME, stream size and SHA-256 before publishing a temporary Blob URL. Native
CSV reads reuse `os_survey_media`, restricted to a survey document's own `lidar`/`text/csv`
artifact. The body schema is mandatory; absent top-level kind/schema is accepted for the
published legacy envelope, but conflicting explicit fields are never ignored. The existing
person/origin, content-address, signed-storage redirect and byte-integrity checks remain; no token
is passed to the page or storage server. Hidden tabs stop downloads and playback. Changes of site, capture, account or server unmount the old evidence and revoke owned
Blob URLs. A failed read offers Retry without substituting a local sample.

Agents use `survey_evidence {site, seconds?}` for the same metadata and validated recorded usage
(default capture-relative seconds: 0). It is read-only, reports `live: false`, includes refused
and partial counts, and neither downloads sensor files nor returns unvalidated raw usage events.

## Uploading scenes

Scenes are uploaded with `omegastar-web scene-evidence` in the Omegastar server repository
(`cargo run --release --bin omegastar-web -- scene-evidence`; `main`; guide: Documents and scene evidence). It reads a checked-in manifest, uploads a 60 fps
web rendition of each recorded plate as a blob and creates or updates one document per scene.

## Validation

In `client/app`: `npm run typecheck`, `npm test -- --maxWorkers=2`, `npm run build:web`; in
`client`: `CARGO_BUILD_JOBS=2 cargo test -p omega-data -p omega-mcp`. Tests render from mocked
Omegastar answers, including video state transitions and LiDAR previews; native transport tests
use a loopback fake HTTP server. No test changes a live fleet or publishes survey data.
