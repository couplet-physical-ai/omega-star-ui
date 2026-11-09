#!/usr/bin/env bash
# Inside the Dagger container of rr-release.sh linux: the .deb (+ updater .sig unless a dry run) into /out.
set -euo pipefail
cd "$(dirname "$0")/../app"
npm ci
npx tauri build --bundles deb --config "$TAURI_CONFIG_JSON"
mkdir -p /out
shopt -s nullglob
cp "${CARGO_TARGET_DIR:-../target}"/release/bundle/deb/*.deb* /out/
