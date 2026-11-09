#!/usr/bin/env bash
# Roadrunner desktop release of tag vX.Y.Z (.woodpecker/release*.yaml; replaces .github/workflows/release.yml):
#   rr-release.sh mac vX.Y.Z       # macOS agent: signed-for-updates .app/.dmg -> release assets
#   rr-release.sh linux vX.Y.Z     # Linux host: Dagger builds the .deb (+ .sig) -> release assets
#   rr-release.sh publish vX.Y.Z   # Linux host: SHA256SUMS, S3 update feed (latest.json never backwards), cask, undraft
# Secrets (tag events only): GH_TOKEN, TAURI_SIGNING_PRIVATE_KEY(+_PASSWORD), AWS_ACCESS_KEY_ID/SECRET (woodpecker-omegastar-release).
# DRY_RUN=1 (a push to branch rr-release-dry-run): mac/linux build unsigned bundles of v0.0.0 and upload nothing.
set -euo pipefail

REPO=Exowatt-ExoDyne/omega-star
BUCKET=${OMEGASTAR_ARTIFACTS_BUCKET:-omegastar-artifacts-000000000000}
usage='usage: rr-release.sh mac|linux|publish vX.Y.Z'
cmd=${1:?$usage}
tag=${2:?$usage}
version=${tag#v}
[[ "$tag" == v* && "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Release tags look like v0.1.0, got: $tag" >&2; exit 2; }
cd "$(dirname "$0")/../.."
root=$PWD
tools="$root/dist/tools"
mkdir -p "$tools"
stem="omega-star-$version"
b=client/target/release/bundle

# fetch <url> <sha256> <file>: download once into dist/tools and check it.
fetch() {
  [ -f "$3" ] || timeout 600 curl -fsSL --retry 3 -o "$3" "$1"
  echo "$2  $3" | sha256sum -c --quiet -
}

linux_gh() {
  local v=2.103.3 sum=4c806978ffce1cec70853302a56d70ac6da4f19bae7adca4e1a8ab00633dd91d
  [ "$(uname -m)" = x86_64 ] || { echo "linux_gh: x86_64 only" >&2; exit 1; }
  fetch "https://github.com/cli/cli/releases/download/v$v/gh_${v}_linux_amd64.tar.gz" "$sum" "$tools/gh.tar.gz"
  tar -xzf "$tools/gh.tar.gz" -C "$tools"
  export PATH="$tools/gh_${v}_linux_amd64/bin:$PATH"
  export GH_CONFIG_DIR="$tools/gh-config" GH_PROMPT_DISABLED=1 GH_NO_UPDATE_NOTIFIER=1
}

awscli() {
  [ "$(uname -m)" = x86_64 ] || { echo "awscli: x86_64 only" >&2; exit 1; }
  fetch https://awscli.amazonaws.com/awscli-exe-linux-x86_64-2.39.6.zip \
    7a121264f2637a3b90767aaf5bdd43ee88b8c925a931d0479fa2ce22b1a2fa76 "$tools/awscli.zip"
  rm -rf "$tools/aws-src" "$tools/aws-cli"
  unzip -q "$tools/awscli.zip" -d "$tools/aws-src"
  "$tools/aws-src/aws/install" -i "$tools/aws-cli" -b "$tools/bin" >/dev/null
  export PATH="$tools/bin:$PATH" AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=""
}

# one <dest> <files...>: exactly one match, copied to a stable, space-free name.
one() {
  local dest=$1
  shift
  (($# == 1)) || { echo "expected exactly one file for $(basename "$dest"), got $#: $*" >&2; exit 1; }
  cp "$1" "$dest"
}

upload() {
  if [ "${DRY_RUN:-0}" = 1 ]; then
    echo "dry run: would upload $*"
    return 0
  fi
  ensure_release
  gh release upload "$tag" "$@" -R "$REPO" --clobber
}

# The draft release: whichever build finishes first creates it (notes generated); publish undrafts it.
ensure_release() {
  if gh release view "$tag" -R "$REPO" >/dev/null 2>&1; then
    echo "release $tag exists; its assets will be replaced"
  else
    gh release create "$tag" -R "$REPO" --draft --verify-tag --title "Omega Star $version" --generate-notes ||
      gh release view "$tag" -R "$REPO" >/dev/null
  fi
}

# The updater artifacts (.app.tar.gz/.deb + .sig) need the signing key; a dry run builds without them.
config() {
  if [ "${DRY_RUN:-0}" = 1 ]; then
    printf '{"version":"%s","bundle":{"createUpdaterArtifacts":false}}' "$version"
  else
    : "${GH_TOKEN:?}" "${TAURI_SIGNING_PRIVATE_KEY:?TAURI_SIGNING_PRIVATE_KEY is not set: installed apps could not verify this release}"
    printf '{"version":"%s"}' "$version"
  fi
}

mac() {
  local cfg
  cfg=$(config)
  (cd client/app && npm ci && CI=true npx tauri build --bundles app,dmg --config "$cfg")
  if [ "${DRY_RUN:-0}" = 1 ]; then
    ls -l "$b"/dmg "$b"/macos
    return 0
  fi
  shopt -s nullglob
  local out="$root/dist/mac"
  rm -rf "$out" && mkdir -p "$out"
  one "$out/$stem-macos-arm64.dmg" "$b"/dmg/*.dmg
  one "$out/$stem-macos-arm64.app.tar.gz" "$b"/macos/*.app.tar.gz
  one "$out/$stem-macos-arm64.app.tar.gz.sig" "$b"/macos/*.app.tar.gz.sig
  ls -l "$out"
  upload "$out"/*
}

linux() {
  local out="$root/dist/linux" cfg sign=()
  cfg=$(config)
  [ "${DRY_RUN:-0}" = 1 ] || sign=(
    with-secret-variable --name=TAURI_SIGNING_PRIVATE_KEY --secret=env://TAURI_SIGNING_PRIVATE_KEY
    with-secret-variable --name=TAURI_SIGNING_PRIVATE_KEY_PASSWORD --secret=env://TAURI_SIGNING_PRIVATE_KEY_PASSWORD
  )
  rm -rf "$out"
  timeout 5400 dagger --progress=plain core container \
    from --address=public.ecr.aws/docker/library/rust:1-bookworm \
    with-exec --args=sh,-c,"apt-get update -qq && apt-get install -y -qq --no-install-recommends libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libxdo-dev build-essential curl wget file patchelf xz-utils >/dev/null" \
    with-exec --args=sh,-c,"curl -fsSL --retry 3 -o /tmp/node.tar.xz https://nodejs.org/dist/v22.23.4/node-v22.23.4-linux-x64.tar.xz && echo '1805bcd35e6815559bd2eb97db438d3fdb0eb3a5e6a977b7c1badca76337e9ce  /tmp/node.tar.xz' | sha256sum -c - && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 && rm /tmp/node.tar.xz" \
    with-mounted-cache --path=/usr/local/cargo/registry --cache=omega-star-release-registry \
    with-mounted-cache --path=/cargo-target --cache=omega-star-release-target-linux \
    with-env-variable --name=CARGO_TARGET_DIR --value=/cargo-target \
    with-env-variable --name=CI --value=true \
    with-env-variable --name=TAURI_CONFIG_JSON --value="$cfg" \
    "${sign[@]}" \
    with-directory --path=/src --source=. --exclude=dist,.git,client/target,client/app/node_modules \
    with-workdir --path=/src \
    with-exec --args=bash,client/scripts/rr-linux-bundle.sh \
    directory --path=/out -o "$out"
  shopt -s nullglob
  local up="$root/dist/linux-up"
  rm -rf "$up" && mkdir -p "$up"
  local debs=("$out"/*.deb) sigs=("$out"/*.deb.sig)
  one "$up/$stem-linux-amd64.deb" "${debs[@]}"
  [ "${DRY_RUN:-0}" = 1 ] || one "$up/$stem-linux-amd64.deb.sig" "${sigs[@]}"
  ls -l "$up"
  linux_gh
  upload "$up"/*
}

publish() {
  : "${GH_TOKEN:?}" "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}"
  linux_gh
  awscli
  local a="$root/dist/assets"
  rm -rf "$a" && mkdir -p "$a"
  gh release download "$tag" -R "$REPO" -D "$a" -p "$stem-*"
  (cd "$a" && sha256sum -- "$stem-macos-arm64.dmg" "$stem-linux-amd64.deb" >SHA256SUMS && cat SHA256SUMS)
  upload "$a/SHA256SUMS"
  local dmg_sha
  dmg_sha=$(sha256sum "$a/$stem-macos-arm64.dmg" | cut -d' ' -f1)

  # The feed: files to s3://$BUCKET/client/releases/$VERSION/, then client/latest.json last and never backwards.
  gh release view "$tag" -R "$REPO" --json body -q .body >"$root/dist/notes.md" || : >"$root/dist/notes.md"
  local m=client/packaging/update-manifest.sh
  RELEASE_COMMIT="$(git rev-parse HEAD)" RELEASE_COMMIT_TIME="$(git log -1 --format=%ct HEAD)" \
    "$m" build "$version" "$a" "$root/dist/notes.md" >"$root/dist/latest.json"
  jq -e --arg v "$version" '.version == $v
    and (.platforms | has("darwin-aarch64") and has("linux-x86_64"))
    and all(.platforms[]; (.signature | length) > 0)
    and (.commit_time | type) == "number"' "$root/dist/latest.json" >/dev/null
  for f in "$a"/*; do
    [[ "$f" == *.sig || "$f" == */SHA256SUMS ]] && continue
    aws s3 cp "$f" "s3://$BUCKET/client/releases/$version/" --only-show-errors
  done
  local against="" rc=0
  if aws s3api get-object --bucket "$BUCKET" --key client/latest.json "$root/dist/current.json" >/dev/null 2>"$root/dist/err.txt"; then
    against="$(jq -r '.version // empty' "$root/dist/current.json")"
  elif ! grep -q NoSuchKey "$root/dist/err.txt"; then
    against="$(gh api "repos/$REPO/git/matching-refs/tags/v" --paginate -q '.[].ref' |
      sed 's#^refs/tags/##' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | "$m" highest)"
  fi
  "$m" 'publish?' "$version" "$against" || rc=$?
  case "$rc" in
    0)
      aws s3 cp "$root/dist/latest.json" "s3://$BUCKET/client/latest.json" \
        --content-type application/json --cache-control no-cache --only-show-errors
      echo "client/latest.json now offers $version" ;;
    1) echo "$against is newer than $version: uploaded the files, left client/latest.json alone" ;;
    *) exit 1 ;;
  esac

  # The cask in Exowatt-ExoDyne/homebrew-omega-star (the bot pushes as the woodpecker-bot team).
  local tap="$root/dist/homebrew-omega-star"
  rm -rf "$tap"
  local cred=(-c credential.helper= -c "credential.helper=!gh auth git-credential")
  git "${cred[@]}" clone -q https://github.com/Exowatt-ExoDyne/homebrew-omega-star.git "$tap"
  client/packaging/render-cask.sh "$version" "$dmg_sha" "$tap"
  (
    cd "$tap"
    git add Casks/omega-star.rb
    if git diff --cached --quiet; then
      echo "Tap already at $version"
    else
      git -c user.name=omega-star-release-bot -c user.email=omega-star-release-bot@users.noreply.github.com \
        commit -qm "omega-star $version"
      git "${cred[@]}" push -q origin HEAD:main
    fi
  )
  rm -rf "$tap"
  gh release edit "$tag" -R "$REPO" --draft=false
  echo "released: https://github.com/$REPO/releases/tag/$tag"
}

case "$cmd" in
  mac) mac ;;
  linux) linux ;;
  publish) publish ;;
  *) echo "$usage" >&2; exit 1 ;;
esac
