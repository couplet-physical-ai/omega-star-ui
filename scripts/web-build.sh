#!/usr/bin/env bash
# The web app served at /app/ (app/, vite --mode web) -> $OUT/app.tar.gz + .sha256.
# Run by rr-deploy-web.sh (Dagger, node:22) on every main deploy; the box installs it with /opt/omegastar/bin/deploy-web.sh.
set -euo pipefail
: "${OUT:?OUT must name the output dir}" "${OMEGA_RELEASE_ID:?}" "${OMEGA_RELEASE_SHA:?}"
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
cd "$(dirname "$0")/../app"
export npm_config_registry="${NPM_REGISTRY:-https://registry.npmjs.org/}"
timeout 900 npm ci --no-audit --no-fund --loglevel=error
timeout 900 npm run build:web
grep -q "\"sha\":\"$OMEGA_RELEASE_SHA\"" dist-web/release.json || { echo "web-build: release.json lacks $OMEGA_RELEASE_SHA" >&2; exit 1; }
tar -czf "$OUT/app.tar.gz" -C dist-web .
(cd "$OUT" && sha256sum app.tar.gz >app.tar.gz.sha256)
cat dist-web/release.json
ls -l "$OUT/app.tar.gz"
