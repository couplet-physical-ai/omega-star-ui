# Mobile app icons

Same art as the desktop icon (design-system/brand/logo-tile.svg), adapted for phones:

- `ios-fullbleed.svg`: the tile without the macOS squircle, rim or margin (iOS applies its own mask). Rendered at
  1024 px, flattened to opaque RGB, and resized into `app/src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/`.
- `android-fg.svg`: the same art zoomed out 1.5x so the mark sits inside the adaptive-icon safe zone; rendered into
  `res/mipmap-*/ic_launcher_foreground.png` (108 dp canvas). Legacy `ic_launcher.png`/`ic_launcher_round.png` come
  from `tauri icon` on the full-bleed 1024 render. Adaptive XML: `res/mipmap-anydpi-v26/`.

Regenerate: `rsvg-convert -w 1024 -h 1024 ios-fullbleed.svg -o icon-1024.png`, flatten alpha, then
`npx tauri icon icon-1024.png -o /tmp/out` and copy `ios/` + `android/mipmap-*/ic_launcher{,_round}.png`.
