#!/usr/bin/env bash
# Roadrunner half of a desktop release (.woodpecker/release.yaml): the signed Linux x64 .deb and the GitHub release.
# The macOS half, the update feed and the Homebrew tap are client/scripts/release.sh (docs/desktop/releases.md).
set -euo pipefail

NODE_VERSION=22.23.5
GH_VERSION=2.103.3
RUST_IMAGE=public.ecr.aws/docker/library/rust:1-bookworm
REPO=Exowatt-PhysicalAI/omega-star
TAURI_APT="libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libxdo-dev build-essential curl wget file patchelf"

usage() {
  cat >&2 <<'EOF'
usage: rr-release.sh build | publish | dist <version>
  build    host (engine VM): the signed .deb in a Dagger rust container -> dist/release/
           version: the tag (CI_COMMIT_TAG=vX.Y.Z), else $VERSION, else client/Cargo.toml's workspace version
  publish  host, tag pipelines only: GitHub release "Omega Star X.Y.Z" with the .deb and its .sig (GH_TOKEN)
  dist     inside the container: Node, npm ci, tauri build --bundles deb, rename into /out
EOF
  exit 2
}

cmd=${1:-}
cd "$(dirname "$0")/../.."
tools=${RELEASE_TOOLS:-$PWD/dist/tools}

die() { echo "rr-release: $*" >&2; exit 1; }

is_tag() { [ -n "${CI_COMMIT_TAG:-}" ]; }

workspace_version() {
  sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"/\1/p' client/Cargo.toml | head -1
}

# The version to build; a tag must be a plain vX.Y.Z (the same rule as release.sh).
resolve_version() {
  local v
  if is_tag; then
    [[ "$CI_COMMIT_TAG" == v* ]] || die "release tags look like v0.8.0, got $CI_COMMIT_TAG"
    v=${CI_COMMIT_TAG#v}
  else
    v=${VERSION:-$(workspace_version)}
  fi
  [[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "the version must be plain X.Y.Z, got '$v'"
  printf '%s\n' "$v"
}

case "$(uname -m)" in
  x86_64) node_arch=x64 gh_arch=amd64 node_sha=c54118104acc524633b5abe106bbf44a53126ec8b4e5fa105cb92b5d7de8a1a1 gh_sha=4c806978ffce1cec70853302a56d70ac6da4f19bae7adca4e1a8ab00633dd91d ;;
  aarch64) node_arch=arm64 gh_arch=arm64 node_sha=8bd3dc69eee8f3f226315a80d7d1d4faccf217a4c8fae500168ac2e38f3bdba3 gh_sha=ee32df2323c8847f5fac6cb6b4b69ca75828e9329a8f22f677021f7b3306ce63 ;;
  *) die "unsupported machine $(uname -m)" ;;
esac

# unpack <url> <sha256> <dir>: download into $tools, check the sha256, extract into $tools/<dir>.
unpack() {
  local file="$tools/${1##*/}"
  mkdir -p "$tools"
  [ -f "$file" ] || curl -fsSL --retry 3 --connect-timeout 20 --max-time 600 -o "$file" "$1"
  echo "$2  $file" | sha256sum -c --quiet -
  rm -rf "${tools:?}/$3" && mkdir -p "$tools/$3"
  tar -xzf "$file" -C "$tools/$3" --strip-components=1
}

# The minisign key id bytes of a public key or a .sig (both base64 of a two-line minisign text).
key_bytes() {
  printf '%s' "$1" | base64 -d | sed -n 2p | base64 -d | od -An -tx1 -j2 -N8 | tr -d ' \n'
}

# In the container: everything the GitHub Actions linux-x64 leg did, renamed into /out.
dist() {
  local version=${1:?version} b stem pub sig
  [ "$(uname -m)" = x86_64 ] || die "the Linux release is x86_64 only, this is $(uname -m)"
  [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ] || die "TAURI_SIGNING_PRIVATE_KEY is not set: installed apps could not verify this release"
  unpack "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$node_arch.tar.gz" "$node_sha" node
  export PATH="$tools/node/bin:$PATH"
  node --version
  b="${CARGO_TARGET_DIR:-$PWD/client/target}/release/bundle"
  rm -rf "$b" /out
  # Dagger copies keep old mtimes and the target dir is a warm cache: stamp the sources or cargo ships stale code.
  find . -xdev \( -name .git -o -name node_modules -o -name target -o -name dist \) -prune -o -exec touch -h -c -- {} +
  (cd client/app && npm ci --no-audit --no-fund && npx tauri build --bundles deb --config "{\"version\":\"$version\"}")
  stem="omega-star-$version"
  mkdir -p /out
  shopt -s nullglob
  one /out/"$stem-linux-amd64.deb" "$b"/deb/*.deb
  one /out/"$stem-linux-amd64.deb.sig" "$b"/deb/*.deb.sig
  pub=$(node -p 'require("./client/app/src-tauri/tauri.conf.json").plugins.updater.pubkey')
  sig=$(cat /out/"$stem-linux-amd64.deb.sig")
  [ "$(key_bytes "$pub")" = "$(key_bytes "$sig")" ] ||
    die "the .deb was signed with another key than tauri.conf.json's updater pubkey (wrong TAURI_SIGNING_PRIVATE_KEY?)"
  ls -l /out
  (cd /out && sha256sum -- *)
}

# one <dest> <matches...>: exactly one build output, copied to its stable, space-free name.
one() {
  local dest=$1
  shift
  [ "$#" = 1 ] || die "expected exactly one file for $(basename "$dest"), got $#: $*"
  cp "$1" "$dest"
}

# The build's provenance (app/src-tauri/build.rs): only a tag build is the `release` channel, which auto-updates.
stamp_env() {
  local sha=${CI_COMMIT_SHA:-$(git rev-parse HEAD)} ct channel=dev branch=${CI_COMMIT_BRANCH:-manual}
  ct=$(git log -1 --format=%ct "$sha" 2>/dev/null || true)
  if is_tag; then
    [ -n "$ct" ] || die "no commit time for $sha (git log failed in the checkout)"
    channel=release branch=$CI_COMMIT_TAG
  fi
  STAMP="OMEGA_STAR_CHANNEL=$channel OMEGA_STAR_BUILD_BRANCH=$branch OMEGA_STAR_BUILD_SHA=$sha"
  STAMP="$STAMP OMEGA_STAR_BUILD_RUN=roadrunner-${CI_PIPELINE_NUMBER:-local} OMEGA_BUILD_COMMIT_TIME=$ct"
  echo "rr-release: $STAMP"
}

# Host: dist() in a rust container on the engine; the signing key goes in as Dagger secrets, never as text.
build() {
  local version args=() kv
  version=$(resolve_version)
  is_tag || echo "rr-release: manual run: build $version only, nothing is published"
  [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ] || die "the tauri_signing_private_key secret is not set for this event"
  export TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
  export DO_NOT_TRACK=1 DAGGER_NO_NAG=1 DAGGER_NO_UPDATE_CHECK=1
  export _EXPERIMENTAL_DAGGER_RUNNER_HOST=${_EXPERIMENTAL_DAGGER_RUNNER_HOST:-unix:///run/dagger-engine/engine.sock}
  stamp_env
  for kv in $STAMP; do args+=(with-env-variable --name="${kv%%=*}" --value="${kv#*=}"); done
  rm -rf dist/release
  timeout 4800 dagger --progress=plain core container from --address="$RUST_IMAGE" \
    with-exec --args=sh,-c,"apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $TAURI_APT >/dev/null" \
    with-mounted-cache --path=/usr/local/cargo/registry --cache=omega-star-release-registry \
    with-mounted-cache --path=/cargo-target --cache=omega-star-release-target \
    with-mounted-cache --path=/root/.npm --cache=omega-star-release-npm \
    with-env-variable --name=CARGO_TARGET_DIR --value=/cargo-target \
    with-env-variable --name=CARGO_TERM_COLOR --value=never \
    with-env-variable --name=RELEASE_TOOLS --value=/tmp/release-tools \
    "${args[@]}" \
    with-secret-variable --name=TAURI_SIGNING_PRIVATE_KEY --secret=env://TAURI_SIGNING_PRIVATE_KEY \
    with-secret-variable --name=TAURI_SIGNING_PRIVATE_KEY_PASSWORD --secret=env://TAURI_SIGNING_PRIVATE_KEY_PASSWORD \
    with-directory --path=/src --source=. --exclude=.git,dist,target,client/target,client/app/node_modules \
    with-workdir --path=/src \
    with-exec --args=bash,client/scripts/rr-release.sh,dist,"$version" \
    directory --path=/out export --path=./dist/release
  ls -l dist/release
}

publish() {
  local version deb gh
  is_tag || { echo "rr-release: not a tag pipeline: nothing to publish"; return 0; }
  : "${GH_TOKEN:?GH_TOKEN (github_release_token) must be set}"
  version=$(resolve_version)
  deb="dist/release/omega-star-$version-linux-amd64.deb"
  [ -s "$deb" ] && [ -s "$deb.sig" ] || die "$deb or its .sig is missing: did build run?"
  unpack "https://github.com/cli/cli/releases/download/v$GH_VERSION/gh_${GH_VERSION}_linux_$gh_arch.tar.gz" "$gh_sha" gh
  export GH_CONFIG_DIR="$tools/gh-config" GH_PROMPT_DISABLED=1 GH_NO_UPDATE_NOTIFIER=1
  gh="$tools/gh/bin/gh"
  # release.sh (the Mac half) adds the DMG and SHA256SUMS to this release later; a re-run replaces the .deb.
  if timeout 60 "$gh" release view "$CI_COMMIT_TAG" --repo "$REPO" >/dev/null 2>&1; then
    timeout 900 "$gh" release upload "$CI_COMMIT_TAG" "$deb" "$deb.sig" --repo "$REPO" --clobber
  else
    timeout 900 "$gh" release create "$CI_COMMIT_TAG" "$deb" "$deb.sig" --repo "$REPO" \
      --title "Omega Star $version" --generate-notes --verify-tag
  fi
  echo "rr-release: $CI_COMMIT_TAG has $(basename "$deb") and its .sig"
}

case "$cmd" in
  build) build ;;
  publish) publish ;;
  dist) dist "${2:-}" ;;
  *) usage ;;
esac
