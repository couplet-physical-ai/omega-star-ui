#!/usr/bin/env bash
set -euo pipefail
# deploy-web.sh [--dry-run]: out-of-band /app/ deploy of this checkout's HEAD (clean, on origin/main) with your own
# credentials (AWS SSO admin on 000000000000, gh): Roadrunner's build (web-build.sh, Node 22) and ship (rr-deploy-web.sh).
# Same S3 key, same box script and the same forward-only guard, so it can't undo a newer Roadrunner deploy.

log() { echo "deploy-web: $*"; }

case "${1:-}" in
  "") dry=0 ;;
  --dry-run) dry=1 ;;
  *) echo "usage: $0 [--dry-run]" >&2; exit 2 ;;
esac
cd "$(dirname "${BASH_SOURCE[0]}")/.."
for c in git jq aws gh npm curl; do command -v "$c" >/dev/null || { log "needs $c"; exit 1; }; done
[ -z "$(git status --porcelain)" ] || { log "the tree isn't clean: deploy a commit, not a working tree"; exit 1; }
sha=$(git rev-parse HEAD)
GIT_TERMINAL_PROMPT=0 timeout 120 git fetch -q origin main
git merge-base --is-ancestor "$sha" origin/main || { log "$sha isn't on origin/main: push it (and let CI pass) first"; exit 1; }
tree=$(git rev-parse "$sha^{tree}")
export OUT=dist/web OMEGA_RELEASE_ID=${tree:0:12} OMEGA_RELEASE_SHA=$sha NPM_REGISTRY=https://npm.dev.example.internal/
OMEGA_RELEASE_TIME=$(git log -1 --format=%cI "$sha")
export OMEGA_RELEASE_TIME CI_COMMIT_SHA=$sha OMEGA_WEB_OPERATOR=1
export OMEGASTAR_ARTIFACTS_BUCKET=${OMEGASTAR_ARTIFACTS_BUCKET:-omegastar-artifacts-000000000000}
export OMEGASTAR_INSTANCE_ID=${OMEGASTAR_INSTANCE_ID:-i-00000000000000000}
log "web client $sha (release id $OMEGA_RELEASE_ID) -> s3://$OMEGASTAR_ARTIFACTS_BUCKET/releases/$sha/ -> $OMEGASTAR_INSTANCE_ID"
if ((dry)); then
  echo "+ OUT=dist/web OMEGA_RELEASE_ID=$OMEGA_RELEASE_ID OMEGA_RELEASE_SHA=$sha bash scripts/web-build.sh"
  echo "+ OMEGA_WEB_OPERATOR=1 CI_COMMIT_SHA=$sha bash scripts/rr-deploy-web.sh ship"
  echo "    guard: readlink /opt/omegastar/app/current over SSM, GitHub compare (never backwards)"
  echo "    aws s3 cp dist/web/app.tar.gz{,.sha256} s3://$OMEGASTAR_ARTIFACTS_BUCKET/releases/$sha/"
  echo "    SSM: OMEGASTAR_EXPECT_WEB_CURRENT=<current|none> /opt/omegastar/bin/deploy-web.sh $sha"
  exit 0
fi
rm -rf dist/web
bash scripts/web-build.sh
bash scripts/rr-deploy-web.sh ship
log "done: https://omegastar.exowatt.com/app/ serves $sha"
