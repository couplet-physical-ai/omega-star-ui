#!/usr/bin/env bash
# Regenerates every Omega Star app icon from the SVG sources in this folder:
#   src-tauri/icons/* (icns, ico, pngs, Square*Logo), public/favicon*.png, public/brand/mark-192.png,
#   and the in-app SVG marks in public/brand (logo-tile.svg cropped, plus the design system's logo-mark*/lockup*).
# Edit geometry/colours in gen-svg.mjs (then `node gen-svg.mjs`), or edit omega-star*.svg directly, then run:
#   client/packaging/icon/build.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="$here/../../app"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
mkdir -p "$work/deps" "$work/stage"
npm install --prefix "$work/deps" --no-audit --no-fund --silent @resvg/resvg-js@2.6.2 >/dev/null
node "$here/build.mjs" "$work/deps" "$work/stage"
(cd "$app" && npx tauri icon "$work/stage/icon-1024.png")
rm -rf "$app/src-tauri/icons/android" "$app/src-tauri/icons/ios"   # desktop-only app
node "$here/build.mjs" "$work/deps" "$work/stage" post
echo "icons regenerated"
