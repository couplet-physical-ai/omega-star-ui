# P3 interactive demo media

The commissioning demo ships its curated media in `app/public/p3-demo/`. It uses
the app's `asset()` helper, including the hosted `/app/` prefix. Playback and the
model need no workstation, external CDN, Isaac process, or local showcase server.

The camera and shared session are interactive. All Isaac pictures are prerecorded
simulation. Selecting a clip illustrates the session milestone; it does not show
that action taking place on physical equipment. Source CAD is a representation,
not an engineering-issued D-class design or evidence of real commissioning.

## Interactive P3 model

`p3-lod0.glb` is copied byte-for-byte from `Exowatt-EMS/project-emu`,
`assets/exowatt-p3-v2/p3-lod0.glb`, last changed in commit
`70f6593bcdeadfb21ca74bde3126e39efe3da6bf`. Its source manifest is
`assets/exowatt-p3-v2/manifest.json` in that repository. The file is 5,227,724 bytes,
with SHA-256 `2df469909d50a51681615cd5774f1d233fbc38e2d4774d08b06080621e2fb4fa`.

The source pack contains 140,209 triangles, 89 named nodes and 18 PBR materials;
it uses metres and +Y up. It is self-contained with no external textures or
required glTF extensions. Supplied simplified STEP assemblies provide the HV05
Hives, receivers and hoods, PCU interface and cabinet, and FTS/skid groups.
Base/TES dimensions and fittings retain the supplied Aperture `nebula.glb`
provenance. The TES shell and presentation indicators are procedural derivatives;
missing pipe spans are reconstructed, and full Stirling internals are absent.
See the source manifest for its part mapping, input hashes and unqualified
optical/joint/piping limits.

The viewer frames the real model bounds, uses a generated studio environment and
supporting lights, and permits orbit and zoom with Reset view. It renders only
when the view changes and is visible, caps device pixel ratio, and releases its
WebGL/model resources on removal. Demo stage colors affect the pack's existing
presentation indicator material. They are not live hardware telemetry. A source
Isaac render replaces the WebGL view if loading or graphics initialization fails.

## Recorded Isaac clips

Sources are `shared/is-film/` in the ExoDyne media archive; its `index.json`
records the source commit, render settings, original duration and limitations.
The curated files are silent, H.264 High/yuv420p, 1920×1080 at 30 fps, with the
MP4 metadata moved ahead of the video bytes for streaming. The source recordings
were 1080p60. They remain recorded simulation throughout.

| Shipped file | Source file | Source commit | Selected source time | Demo use |
|---|---|---|---|---|
| `crane.mp4` | `crane_hive_lift-v4.mp4` | IS-Deployment `6e9b881` | 0–5 s | Set the site scene before scanning |
| `hero.mp4` | `p3_hero_pcu-v4.mp4` | IS-Deployment `6e9b881` | 0–3.25 s | Identified/online unit representation |
| `connect.mp4` | `installer_connect-v2.mp4` | IS-Deployment `ae38bed` | 1–4 s | Enrollment illustration |
| `field.mp4` | `aerial_pullback-v4.mp4` | IS-Deployment `6e9b881` | 0–5 s | Commissioned site reveal |

The installer v2 is deliberately retained: its index/capture QA shows the Hive
and the installer together, while the later v3 framing obscures that context.
The first second with a foreground worker is omitted. Clips have no serial or
acceptance claim burnt into them. The UI always labels them **Recorded Isaac Sim**.
The crane uses simulated load dynamics, not an approved lift analysis. Installation
timing and site layout are illustrative, and cable specifications await electrical
design. Playback does not advance a unit; the shared session's explicit actions do.

Reproduce the encoding for a selected source window with:

```sh
ffmpeg -ss START -i SOURCE.mp4 -t DURATION -an \
  -vf 'fps=30,scale=1920:1080:flags=lanczos,setsar=1' \
  -c:v libx264 -preset slow -crf 25 -maxrate 2800k -bufsize 4000k \
  -pix_fmt yuv420p -profile:v high -level:v 4.1 -movflags +faststart OUTPUT.mp4
```

## Posters

Posters are source renders resized to 1280×720 and encoded as WebP quality 84. The crane poster
and WebGL fallback derive from `shared/hifi-stills/04_crane-pcu-lift_pt.png`; the
field poster derives from `06_whole-field-aerial_pt.png` in that directory. Both
are path-traced 1920×1080 stills from IS-Deployment `b971092`, copied unchanged
into the archive from `review-feedback/share-ready/20261015T1800Z/stills/`.
Path tracing preserves the intended Exowatt orange finish. The hero poster is
`review-feedback/site-6e9b881/png/asset_pcu__hero.png`, rendered from that build's
source CAD. The connection poster is taken at 2 s of the shipped connection clip.
No generated stock imagery or fabricated model replaces source geometry.

`manifest.json` alongside the files records the shipped sizes and SHA-256 pins
plus original source pins, for checking future replacements. Curated binaries are
part of the source-controlled application release; do not replace them with
absolute workstation paths or the development-only `/scene-evidence` proxy.
