#!/usr/bin/env bash
set -euo pipefail
# deploy-web.sh [--dry-run]: build the web app (client/app, vite --mode web), upload it, and swap
# /opt/omegastar/app/current on the Omegastar box over SSM (the server serves it at /app/).

BUCKET="${OMEGASTAR_ARTIFACTS_BUCKET:-omegastar-artifacts-000000000000}"
INSTANCE_ID="${OMEGASTAR_INSTANCE_ID:-i-00000000000000000}"
REGION="${OMEGASTAR_REGION:-us-east-1}"
ROOT=/opt/omegastar/app
KEEP_RELEASES=5
POLL_SECONDS=5
POLL_TRIES=60
DRY=0
TMP_DIR=""

usage() { echo "usage: $0 [--dry-run]" >&2; exit 2; }
log() { echo "deploy-web: $*"; }

run() {
  if [ "$DRY" = 1 ]; then
    printf '+'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}

release_sha() {
  local sha
  sha=$(git rev-parse --short=12 HEAD)
  [ -z "$(git status --porcelain)" ] || sha="$sha-dirty"
  echo "$sha"
}

# The box's side: unpack into releases/<sha>, swap current atomically, keep the newest releases.
remote_commands() {
  local sha=$1 key=$2 d="$ROOT/releases/$1"
  printf '%s\n' \
    "set -eu" \
    "d=$d" \
    "install -d -m 0755 \"\$d\"" \
    "aws s3 cp --quiet --region $REGION s3://$BUCKET/$key /tmp/omegastar-app.tgz" \
    "tar -xzf /tmp/omegastar-app.tgz --no-same-owner --no-same-permissions -C \"\$d\"" \
    "chmod -R a+rX \"\$d\"" \
    "touch \"\$d\"" \
    "ln -sfn releases/$sha $ROOT/current.new && mv -T $ROOT/current.new $ROOT/current" \
    "cur=\$(readlink -f $ROOT/current)" \
    "find $ROOT/releases -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\\n' | sort -rn | tail -n +$((KEEP_RELEASES + 1)) | cut -d' ' -f2- | while read -r old; do [ \"\$old\" = \"\$cur\" ] || rm -rf -- \"\$old\"; done" \
    "rm -f /tmp/omegastar-app.tgz" \
    "echo \"omegastar web app: current -> \$(readlink $ROOT/current)\""
}

ssm_params() {
  jq -cn --arg cmds "$1" '{commands: ($cmds | split("\n") | map(select(length > 0))), executionTimeout: ["300"]}'
}

invocation() {
  aws ssm get-command-invocation --region "$REGION" --command-id "$1" --instance-id "$INSTANCE_ID" --query "$2" --output text
}

# Waits for the SSM command (up to POLL_TRIES x POLL_SECONDS), prints its output, fails unless Success.
wait_for() {
  local cmd=$1 status=Pending out
  for _ in $(seq "$POLL_TRIES"); do
    sleep "$POLL_SECONDS"
    status=$(invocation "$cmd" Status 2>/dev/null || echo Pending)
    case "$status" in Pending | InProgress | Delayed) continue ;; *) break ;; esac
  done
  for out in StandardOutputContent StandardErrorContent; do
    echo "--- $out"
    invocation "$cmd" "$out" || true
  done
  log "SSM status: $status"
  [ "$status" = Success ]
}

# The id open tabs compare against /app/release.json to offer Reload (vite.config.ts).
build() {
  [ -d node_modules ] || run npm ci
  run env OMEGA_RELEASE_ID="$1-$(date -u +%Y%m%dT%H%M%S)" npm run build:web
}

send() {
  local sha=$1 key=$2 params
  params=$(ssm_params "$(remote_commands "$sha" "$key")")
  if [ "$DRY" = 1 ]; then
    run aws ssm send-command --region "$REGION" --instance-ids "$INSTANCE_ID" --document-name AWS-RunShellScript \
      --comment "omegastar web app $sha" --parameters "$params"
    log "remote commands:"
    remote_commands "$sha" "$key" | sed 's/^/    /'
    return 0
  fi
  local cmd
  cmd=$(aws ssm send-command --region "$REGION" --instance-ids "$INSTANCE_ID" --document-name AWS-RunShellScript \
    --comment "omegastar web app $sha" --parameters "$params" --query Command.CommandId --output text)
  log "SSM command $cmd"
  wait_for "$cmd"
}

main() {
  case "${1:-}" in
    "") ;;
    --dry-run) DRY=1 ;;
    *) usage ;;
  esac
  [ $# -le 1 ] || usage
  cd "$(dirname "${BASH_SOURCE[0]}")/../app"
  [ "$DRY" = 1 ] || command -v aws >/dev/null || { log "needs the aws CLI"; exit 1; }
  command -v jq >/dev/null || { log "needs jq"; exit 1; }
  local sha key
  sha=$(release_sha)
  key="app/$sha/app.tar.gz"
  log "release $sha → s3://$BUCKET/$key → $INSTANCE_ID ($REGION)"
  build "$sha"
  TMP_DIR=$(mktemp -d)
  trap 'rm -rf -- "$TMP_DIR"' EXIT
  run tar -czf "$TMP_DIR/app.tar.gz" -C dist-web .
  run aws s3 cp --region "$REGION" "$TMP_DIR/app.tar.gz" "s3://$BUCKET/$key"
  send "$sha" "$key"
  [ "$DRY" = 1 ] || log "done: https://omegastar.exowatt.com/app/ serves $sha"
}

main "$@"
