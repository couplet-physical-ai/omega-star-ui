#!/usr/bin/env bash
# Roadrunner deploy of the /app/ web client from a green main commit (scripts/cutover/deploy.yaml, .woodpecker/ at cutover):
# build = Dagger node:22 web build into dist/web; ship = S3 + SSM, then the box's /opt/omegastar/bin/deploy-web.sh.
# ci/failsafe-deploy records it. OMEGA_WEB_OPERATOR=1 (scripts/deploy-web.sh): your aws and gh, no commit status.
set -euo pipefail
shopt -s inherit_errexit
cd "$(dirname "$0")/.."
cmd=${1:-}
case "$cmd" in
  build | ship) ;;
  *) echo "usage: rr-deploy-web.sh build|ship   (CI_COMMIT_SHA = the 40-hex main commit to deploy)" >&2; exit 2 ;;
esac
sha=${CI_COMMIT_SHA:?CI_COMMIT_SHA must be set}
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "rr-deploy-web: bad sha $sha" >&2; exit 1; }
repo=Exowatt-PhysicalAI/omega-star-ui
monorepo=Exowatt-PhysicalAI/omega-star
operator=${OMEGA_WEB_OPERATOR:-0}
tools="$PWD/dist/tools"
phase=deploy
mkdir -p "$tools"

# An exowatt-ci-failsafe App installation token (statuses: write, contents: read), JWT signed with openssl.
app_token() {
  local now h p sig
  b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
  now=$(date +%s)
  h=$(printf '{"alg":"RS256","typ":"JWT"}' | b64)
  p=$(printf '{"iat":%d,"exp":%d,"iss":"5212390"}' $((now - 60)) $((now + 540)) | b64)
  sig=$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -sign <(printf '%s\n' "$GH_FAILSAFE_APP_KEY") | b64)
  curl -fsS -m 30 -X POST -H "Authorization: Bearer $h.$p.$sig" -H 'Accept: application/vnd.github+json' \
    https://api.github.com/app/installations/171467725/access_tokens \
    -d '{"repositories":["omega-star-ui","omega-star"],"permissions":{"statuses":"write","contents":"read"}}' | jq -er .token
}

gh_token() { if [ "$operator" = 1 ]; then gh auth token; else app_token; fi; }

gh_api() {
  local token
  token=$(gh_token)
  curl -fsS -m 30 -H "Authorization: Bearer $token" -H 'Accept: application/vnd.github+json' "https://api.github.com/$1" "${@:2}"
}

# gh_code <path> <file>: GET into <file>, print the HTTP status (404 is an answer here, not an error).
gh_code() {
  local token
  token=$(gh_token)
  curl -sS -m 30 -o "$2" -w '%{http_code}' -H "Authorization: Bearer $token" -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/$1"
}

# The commit status cicd's primary-mode watcher reads (pending, success, failure) for this sha.
status() {
  echo "ci/failsafe-deploy: $1 — $2"
  [ "$operator" != 1 ] || return 0
  jq -cn --arg s "$1" --arg d "$2" --arg u "${CI_PIPELINE_URL:-}" \
    '{state: $s, context: "ci/failsafe-deploy", description: $d} + (if ($u | startswith("https://")) then {target_url: $u} else {} end)' |
    gh_api "repos/$repo/statuses/$sha" -o /dev/null -X POST --data-binary @-
}

# Any exit after the pending status that is not a recorded success or skip records a failure (the pipeline fails too).
finish() {
  local rc=$?
  [ "$rc" -eq 0 ] || status failure "Roadrunner web $phase of ${sha:0:7} failed" || true
  exit "$rc"
}

build() {
  phase=build
  [ "$operator" = 1 ] || : "${GH_FAILSAFE_APP_KEY:?GH_FAILSAFE_APP_KEY (gh_failsafe_app_key) must be set}"
  status pending "Roadrunner building web client ${sha:0:7}"
  trap finish EXIT
  web_build
}

# scripts/web-build.sh on node 22. The Reload id is the tree's hash: a commit that leaves the tree alone asks no tab to reload.
web_build() {
  local tree when
  tree=$(git rev-parse "$sha^{tree}" 2>/dev/null || echo "$sha")
  when=$(git log -1 --format=%cI "$sha" 2>/dev/null || true)
  rm -rf dist/web
  timeout 1800 dagger --progress=plain core container \
    from --address=public.ecr.aws/docker/library/node:22-bookworm \
    with-mounted-cache --path=/root/.npm --cache=omega-star-deploy-npm \
    with-env-variable --name=OUT --value=/out \
    with-env-variable --name=OMEGA_RELEASE_ID --value="${tree:0:12}" \
    with-env-variable --name=OMEGA_RELEASE_SHA --value="$sha" \
    with-env-variable --name=OMEGA_RELEASE_TIME --value="$when" \
    with-env-variable --name=NPM_REGISTRY --value=https://npm.dev.example.internal/ \
    with-directory --path=/src --source=. --exclude=dist,target,.git,app/node_modules,app/dist,app/dist-web \
    with-workdir --path=/src \
    with-exec --args=bash,scripts/web-build.sh \
    directory --path=/out -o dist/web
  (cd dist/web && sha256sum -c app.tar.gz.sha256)
}

awscli() {
  local zip="$tools/awscli-2.39.6.zip"
  case "$(uname -m)" in
    x86_64) url=https://awscli.amazonaws.com/awscli-exe-linux-x86_64-2.39.6.zip sum=7a121264f2637a3b90767aaf5bdd43ee88b8c925a931d0479fa2ce22b1a2fa76 ;;
    aarch64) url=https://awscli.amazonaws.com/awscli-exe-linux-aarch64-2.39.6.zip sum=5763332bdcb432c19ee122545856fd350c3bb306753212deedcfccc76f4d20c3 ;;
    *) echo "rr-deploy-web: unsupported machine $(uname -m)" >&2; exit 1 ;;
  esac
  [ -f "$zip" ] || timeout 300 curl -fsSL --retry 3 -o "$zip" "$url"
  echo "$sum  $zip" | sha256sum -c --quiet -
  rm -rf "$tools/aws-src" "$tools/aws-cli"
  unzip -q "$zip" -d "$tools/aws-src"
  "$tools/aws-src/aws/install" -i "$tools/aws-cli" -b "$tools/bin" >/dev/null
  export PATH="$tools/bin:$PATH"
  aws --version
}

# ssm <polls of 5 s> <comment> <commands as a JSON array>: run on the box; sets ssm_status, ssm_out and ssm_err.
ssm() {
  local params id
  params=$(jq -cn --argjson c "$3" '{commands: $c, executionTimeout: ["600"]}')
  id=$(aws ssm send-command --instance-ids "$instance" --document-name AWS-RunShellScript \
    --comment "$2" --parameters "$params" --query Command.CommandId --output text)
  echo "SSM command $id ($2)"
  ssm_status=Pending
  for _ in $(seq "$1"); do
    sleep 5
    ssm_status=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" \
      --query Status --output text 2>/dev/null || echo Pending)
    case "$ssm_status" in Pending | InProgress | Delayed) continue ;; *) break ;; esac
  done
  ssm_out=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" \
    --query StandardOutputContent --output text 2>/dev/null || true)
  ssm_err=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" \
    --query StandardErrorContent --output text 2>/dev/null || true)
}

# relation <current>: GitHub's compare of the box's web sha with $sha in this repo; "unknown" when the repo lacks it.
relation() {
  local body code
  body=$(mktemp)
  code=$(gh_code "repos/$repo/compare/$1...$sha?per_page=1" "$body")
  case "$code" in
    200) jq -er .status "$body" ;;
    404 | 422) echo unknown ;;
    *) echo "rr-deploy-web: GitHub compare answered HTTP $code" >&2; rm -f "$body"; return 1 ;;
  esac
  rm -f "$body"
}

# A sha this repo doesn't know is fine only as a pre-split monorepo commit: older than every commit here.
monorepo_commit() {
  local body code
  body=$(mktemp)
  code=$(gh_code "repos/$monorepo/commits/$1" "$body")
  rm -f "$body"
  [ "$code" = 200 ]
}

# Production must never move backwards: sets current (the box's live web sha, or none) and verdict go | skip | refuse.
forward() {
  local rel
  ssm 24 "omegastar web deploy guard ${sha:0:12}" \
    '["if [ -L /opt/omegastar/app/current ]; then readlink /opt/omegastar/app/current; elif [ -e /opt/omegastar/app/current ]; then exit 3; else echo none; fi"]'
  [ "$ssm_status" = Success ] || { echo "rr-deploy-web: cannot read the box's web release ($ssm_status): refusing" >&2; exit 1; }
  current=$(tr -d '[:space:]' <<<"$ssm_out")
  current=${current##*/}
  if [ "$current" = none ]; then
    echo "the box has no web release: first deploy"; verdict=go; return
  fi
  [[ "$current" =~ ^[0-9a-f]{7,40}$ ]] || { echo "rr-deploy-web: unexpected web release '$ssm_out': refusing" >&2; exit 1; }
  rel=$(relation "$current")
  if [ "$rel" = unknown ] && monorepo_commit "$current"; then
    rel="ahead (production's ${current:0:7} is a pre-split $monorepo commit)"
  fi
  echo "${sha:0:7} vs production's web client ${current:0:7}: $rel"
  case "$rel" in
    ahead* | identical) verdict=go ;;
    behind) verdict=skip ;;
    *) verdict=refuse ;;
  esac
}

upload() {
  aws s3 cp --only-show-errors dist/web/app.tar.gz "s3://$bucket/releases/$sha/app.tar.gz"
  aws s3 cp --only-show-errors dist/web/app.tar.gz.sha256 "s3://$bucket/releases/$sha/app.tar.gz.sha256"
}

# deploy-web.sh swaps only if the box still serves $current (OMEGASTAR_EXPECT_WEB_CURRENT): a parallel deploy can't be undone.
on_box() {
  local cmds
  cmds=$(jq -cn --arg s "$sha" --arg c "$current" '[
    "set -eu",
    "OMEGASTAR_EXPECT_WEB_CURRENT=\($c) /opt/omegastar/bin/deploy-web.sh \($s)"
  ]')
  ssm 120 "omegastar web deploy $sha (Roadrunner)" "$cmds"
  printf -- '--- stdout\n%s\n--- stderr\n%s\nSSM status: %s\n' "$ssm_out" "$ssm_err" "$ssm_status"
}

# deploy-web.sh's contract: exit 0 and the last line says $sha is live; exit 3 and "deploy-web: production moved" lost the race.
live() {
  [ "$ssm_status" = Success ] && [ "$(grep . <<<"$ssm_out" | tail -1)" = "deploy-web: web client $sha is live at /app/" ]
}

moved() { grep -q '^deploy-web: production moved' <<<"$ssm_out"$'\n'"$ssm_err"; }

# What production serves, read without signing in: omega-star-core's /readyz names the active web build in the
# x-omegastar-web-release header. Another commit there fails the deploy. A server that predates that header (or
# /app/release.json behind the sign-in redirect) proves nothing, so that case is only logged.
served() {
  local got body
  got=$(curl -fsS -m 15 -o /dev/null -D - https://omegastar.exowatt.com/readyz 2>/dev/null |
    tr -d '\r' | sed -n 's/^[Xx]-[Oo]megastar-[Ww]eb-[Rr]elease: *\([0-9a-f]*\)$/\1/p' | tail -1)
  if [ -n "$got" ]; then
    echo "https://omegastar.exowatt.com/readyz: web release $got"
  else
    body=$(curl -fsS -m 15 https://omegastar.exowatt.com/app/release.json 2>&1 || true)
    echo "https://omegastar.exowatt.com/app/release.json: ${body:-(no body: behind sign-in; /readyz names no web release)}"
    got=$(sed -n 's/.*"sha":"\([0-9a-f]*\)".*/\1/p' <<<"$body")
  fi
  [ -z "$got" ] || [ "$got" = "$sha" ] || { echo "rr-deploy-web: /app/ serves $got, not $sha" >&2; exit 1; }
}

credentials() {
  if [ "$operator" = 1 ]; then
    aws --version && aws sts get-caller-identity --query Arn --output text
  else
    awscli
  fi
}

ship() {
  : "${OMEGASTAR_ARTIFACTS_BUCKET:?}" "${OMEGASTAR_INSTANCE_ID:?}"
  [ "$operator" = 1 ] || : "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}" "${GH_FAILSAFE_APP_KEY:?}"
  export AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=""
  bucket=$OMEGASTAR_ARTIFACTS_BUCKET instance=$OMEGASTAR_INSTANCE_ID
  [ -f dist/web/app.tar.gz ] || { echo "rr-deploy-web: no build (dist/web/app.tar.gz missing)" >&2; exit 1; }
  status pending "Roadrunner deploying web client ${sha:0:7}"
  trap finish EXIT
  credentials
  (cd dist/web && sha256sum -c app.tar.gz.sha256)
  for _ in 1 2 3; do
    forward
    case "$verdict" in
      skip) status success "Superseded: production already serves newer web client ${current:0:7}"; return ;;
      refuse) echo "rr-deploy-web: production serves ${current:0:7}, not an ancestor of ${sha:0:7}: refusing" >&2; exit 1 ;;
    esac
    upload
    on_box
    live && break
    moved || exit 1
  done
  live || exit 1
  served
  status success "Roadrunner deployed web client ${sha:0:7}"
}

case "$cmd" in
  build) build ;;
  ship) ship ;;
esac
