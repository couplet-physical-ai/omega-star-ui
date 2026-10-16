# ExoDyne scenes

Open **ExoDyne scenes** (page kind `exodyne.scenes`) from Deployment or Simulations, or from the
page palette. Everything on the page is read from Omegastar; the client holds no scene list,
clip, pinned id or local adapter.

## Where the data comes from

- **Scenes:** `GET /api/v1/documents?kind=scene-evidence`. One document per scene, schema
  `exowatt.scene-evidence/1`: the scene's id, title and order, its recorded clips (blob id,
  SHA-256, size, content type, label, classification, provenance) and linked records. The page
  lists them in story order; a scene uploaded twice shows its newest document; a document that is
  not a valid scene is counted ("not readable"), never shown.
- **Clips:** the blob of each clip. The hosted `/app/` streams `/api/v1/blobs/{id}/content` with
  the session cookie; `npm run dev:web` streams `/os-api/blobs/{id}/content` through the Vite proxy
  (its `OMEGASTAR_DEV_KEY`). The desktop app calls `os_survey_media({documentId, blobId})`: Rust
  checks the signed-in person (`/auth/me`), that the document lists the blob, the blob's hash, size
  and content address, downloads at most 64 MiB, verifies the bytes, and JavaScript checks size
  and hash again before playing a temporary Blob URL (revoked when the clip changes or unmounts).
- **Classification:** every clip shows its `classification` (e.g. Recorded simulation, Recorded
  screen capture) and its source project, shot, renderer and rendition.
- **Linked records:** each entity opens its record tab. A linked site also lists that site's
  `survey-video` documents (`GET /documents?kind=survey-video&entity_type=site&entity_id=…`):
  each camera's blob must match the hash and size its document declares, or it is skipped and
  counted. The run, capture time and the limitations recorded with the run come from the document.

Nothing loads while the tab is hidden. With no scene documents the page shows "No scenes uploaded
yet" and how they get there; a scene without clips says "No recordings uploaded for this scene."

## Uploading scenes

Scenes are uploaded with `scripts/upload_scene_evidence.py` in the Omegastar server repository
(`main`; guide: Documents and scene evidence). It reads a checked-in manifest, uploads a 60 fps
web rendition of each recorded plate as a blob and creates or updates one document per scene.

## Validation

In `client/app`: `npm run typecheck`, `npx vitest run src/pages/scenes`, `npm run build:web`; in
`client`: `cargo test -p omega-data`. Tests render from mocked Omegastar answers only.
