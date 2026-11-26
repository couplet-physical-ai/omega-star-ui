#!/usr/bin/env bash
# release.sh vX.Y.Z: cut an Omega Star desktop release from a laptop (https://omega-star.docs.exowatt.com/desktop/releases/). Runs on macOS bash 3.2.
# Linux is built by Roadrunner on the tag (.woodpecker/release.yaml); macOS (Developer ID signed, notarized, stapled:
# packaging/macos/README.md), the feed and the tap are done here.
set -euo pipefail

usage() {
  cat >&2 <<'EOF'
scripts/release.sh vX.Y.Z [--no-bump] [--dry-run] [--resume] [--notes FILE]
scripts/release.sh --mac-only-build <ref|WORKTREE> <X.Y.Z> <outdir>

  vX.Y.Z            bump (Cargo.toml, Cargo.lock, app/package.json + lock), commit "Omega Star X.Y.Z",
                    push, tag, push the tag. Roadrunner builds the signed .deb and creates the GitHub release; this
                    builds the macOS bundle (on $OMEGA_MAC_BUILD_HOST over ssh, or here on an arm64 Mac), Developer ID
                    signs, notarizes and staples the app and the DMG (exo-macsign), adds the DMG + SHA256SUMS to the release, publishes the update feed on S3 (client/latest.json
                    last, never backwards) and bumps the Homebrew tap. The last line is `OK ...` or `FAIL ...`.
  --no-bump         tag HEAD as it is (the version came with the PR)
  --dry-run         run the checks and print the plan; changes nothing
  --resume          the tag is already pushed: redo the build and publish steps (a release that failed half-way)
  --notes FILE      the release notes (GitHub release body and latest.json) instead of GitHub's generated ones
  --mac-only-build  build, sign and notarize the macOS bundle of a ref (or WORKTREE: the working tree's tracked + new
                    files) into <outdir> and verify its signatures; publishes nothing (Apple keeps the notarization)

Env: OMEGA_MAC_BUILD_HOST (ssh target; it needs Developer ID credentials: exo-macsign doctor, packaging/macos/README.md),
OMEGA_MAC_BUILD_BASE (dir for the build on that Mac, default /Volumes/Farm/farm-exowatt, else its TMPDIR),
OMEGA_MAC_BUILD_LOCK (a lock file on that Mac: npm ci and tauri build run niced under lockf), OMEGA_RELEASE_BRANCHES (default main), OMEGA_UPDATER_KEY (default
~/.config/exowatt/omega-star/tauri-updater.key, password in <key>.password), OMEGA_WAIT_MIN (default 90),
OMEGA_RELEASE_WORK (default ~/.cache/omega-star-release), AWS_PROFILE (account 000000000000), OMEGA_REPO.
EOF
  exit 2
}

REPO="${OMEGA_REPO:-Exowatt-PhysicalAI/omega-star-ui}"
TAP_REPO="${OMEGA_TAP_REPO:-Exowatt-PhysicalAI/homebrew-omega-star}"
BUCKET="${OMEGA_ARTIFACTS_BUCKET:-omegastar-artifacts-000000000000}"
AWS_ACCOUNT=000000000000
BRANCHES="${OMEGA_RELEASE_BRANCHES:-main}"
MAC_HOST="${OMEGA_MAC_BUILD_HOST:-}"
KEY="${OMEGA_UPDATER_KEY:-$HOME/.config/exowatt/omega-star/tauri-updater.key}"
WORK_ROOT="${OMEGA_RELEASE_WORK:-$HOME/.cache/omega-star-release}"
WAIT_MIN="${OMEGA_WAIT_MIN:-90}"
NODE_VERSION=22.23.5
NODE_SHA_DARWIN_ARM64=e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d
# packaging/macos/exo-macsign, vendored from Exowatt-Labs/exo-macsign@093d334 (the build Mac refuses any other copy).
EXO_MACSIGN_SHA256=6c3d14b888b81cfa3334fcec132cfacf9e5dc7754e81e499968d15b384d1b38b
MAC_BASE="${OMEGA_MAC_BUILD_BASE:-/Volumes/Farm/farm-exowatt}"
MAC_LOCK="${OMEGA_MAC_BUILD_LOCK:-}"
POLL=30
ROOT=$(cd "$(dirname "$0")/.." && pwd)
START=$SECONDS
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-us-east-1}" AWS_PAGER=""

log() { printf '%s release: %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
elapsed() { local s=$((SECONDS - START)); printf '%dm%02ds' $((s / 60)) $((s % 60)); }
g() { git -C "$ROOT" "$@"; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
size_of() { wc -c <"$1" | tr -d ' '; }
tmo() {
  if command -v timeout >/dev/null; then timeout "$@"; elif command -v gtimeout >/dev/null; then gtimeout "$@"; else shift; "$@"; fi
}

# ---------------------------------------------------------------- cleanup and failure
MAC_DIR="" MAC_ON="" HINT=""
cleanup() {
  [ -n "$MAC_DIR" ] || return 0
  on_mac 120 "rm -rf '$MAC_DIR'" </dev/null >/dev/null 2>&1 || log "couldn't delete $MAC_DIR on ${MAC_ON:-this Mac}: remove it by hand"
  MAC_DIR=""
}
trap cleanup EXIT
fail() {
  local m="$*${HINT:+; $HINT}"
  log "$m"
  cleanup
  echo "FAIL $m"
  exit 1
}

# ---------------------------------------------------------------- the macOS build
# on_mac <seconds> <shell command>: run it on the build Mac (ssh) or here, killed after <seconds>; stdin passes through.
on_mac() {
  if [ -n "$MAC_ON" ]; then
    tmo "$1" ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30 "$MAC_ON" "$2"
  else
    tmo "$1" /bin/bash -c "$2"
  fi
}

pick_mac() {
  MAC_ON="$MAC_HOST"
  [ -n "$MAC_ON" ] && return 0
  [ "$(uname -s)/$(uname -m)" = Darwin/arm64 ] && return 0
  fail "no Mac to build on: set OMEGA_MAC_BUILD_HOST=user@host (an Apple silicon Mac with Xcode tools, rustup, Homebrew)"
}

# The script that runs in the fresh dir on the Mac (bash 3.2): build.sh <dir> fetch|delete|overlay|build <args>.
# Secrets come on stdin, never in argv: fetch reads the GitHub token, build the two base64 key lines.
IFS= read -r -d '' MAC_BUILD <<'MAC' || true
set -euo pipefail
d=$1 step=$2
shift 2
case "$step" in
  fetch)
    IFS= read -r t || true
    exec </dev/null
    mkdir -p "$d/src"
    printf 'Authorization: Bearer %s\n' "$t" | curl -fsSL --retry 3 --connect-timeout 20 --max-time 900 -H @- \
      -o "$d/src.tar.gz" "https://api.github.com/repos/$1/tarball/$2"
    tar -xzf "$d/src.tar.gz" -C "$d/src" --strip-components=1
    rm -f "$d/src.tar.gz"
    exit 0
    ;;
  delete)
    while IFS= read -r f; do [ -z "$f" ] || rm -f "$d/src/$f"; done
    exit 0
    ;;
  overlay)
    tar -xf - -C "$d/src"
    exit 0
    ;;
  build) ;;
  *) echo "build.sh: unknown step $step" >&2; exit 2 ;;
esac
version=$1 node_version=$2 node_sha=$3 macsign_sha=$4 lock=${5:-}
IFS= read -r kb || true
IFS= read -r pb || true
TAURI_SIGNING_PRIVATE_KEY=$(printf '%s' "$kb" | base64 -d)
TAURI_SIGNING_PRIVATE_KEY_PASSWORD=$(printf '%s' "$pb" | base64 -d)
unset kb pb
exec </dev/null
export TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
# A release builds with plain rustc/cc: the build Mac's cargo config routes them through kache, whose daemon hung 0.8.1.
export RUSTC_WRAPPER= CARGO_BUILD_RUSTC_WRAPPER= HOST_CC=cc HOST_CXX=c++ CC_KNOWN_WRAPPER_CUSTOM=
[ -n "$TAURI_SIGNING_PRIVATE_KEY" ] || { echo "mac build: no signing key on stdin" >&2; exit 1; }
# Developer ID signing (packaging/macos/README.md): the vendored, pinned exo-macsign with this Mac's credentials
# (EXO_MACSIGN_* in its environment or ~/.config/exowatt-apple-signing). Checked before the long build.
ms="$d/src/packaging/macos/exo-macsign"
echo "$macsign_sha  $ms" | shasum -a 256 -c --quiet - || { echo "mac build: packaging/macos/exo-macsign isn't the pinned one" >&2; exit 1; }
bash "$ms" doctor >/dev/null 2>&1 || bash "$ms" install-rcodesign >&2 || true
bash "$ms" doctor >&2 || { echo "mac build: this Mac can't sign for Developer ID (exo-macsign doctor above)" >&2; exit 1; }
# heavy <cmd...>: on a Mac shared with other builds (OMEGA_MAC_BUILD_LOCK names a lock file), niced and one at a time.
heavy() { if [ -n "$lock" ]; then nice -n 10 /usr/bin/lockf -t 10800 "$lock" "$@"; else "$@"; fi; }
node="node-v$node_version-darwin-arm64"
curl -fsSL --retry 3 --connect-timeout 20 -o "$d/$node.tar.gz" "https://nodejs.org/dist/v$node_version/$node.tar.gz"
echo "$node_sha  $d/$node.tar.gz" | shasum -a 256 -c --quiet -
tar -xzf "$d/$node.tar.gz" -C "$d"
export PATH="$d/$node/bin:/opt/homebrew/bin:$HOME/.cargo/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
echo "mac build: $(uname -n), node $(node --version), $(cargo --version), channel $OMEGA_STAR_CHANNEL"
cd "$d/src/app"
heavy npm ci --no-audit --no-fund
# Only the .app: Tauri's DMG and updater tarball would hold the app before Developer ID signing (signingIdentity "-").
heavy env CI=true npx tauri build --bundles app --config "{\"version\":\"$version\",\"bundle\":{\"createUpdaterArtifacts\":false}}"
b="$d/src/target/release/bundle" out="$d/out" stem="omega-star-$version-macos-arm64"
app="$b/macos/Omega Star.app"
[ -x "$app/Contents/MacOS/omega-star" ] || { echo "mac build: no $app" >&2; exit 1; }
mkdir -p "$out" "$d/sign"
# Sign (hardened runtime, packaging/macos/entitlements.plist), notarize and staple the app; then the DMG holding the
# stapled app, itself signed, notarized and stapled. Fails on any rejection.
bash "$ms" release "$app" --entitlements "$d/src/packaging/macos/entitlements.plist" \
  --zip "$d/sign/app.zip" --dmg "$out/$stem.dmg" --volname "Omega Star" --timeout 7200
bash "$ms" verify "$app" --notarized >&2
# The updater tarball FROM the stapled app (Tauri's layout: one top-level "Omega Star.app"; no AppleDouble or xattrs,
# which would break the seal), then its updater signature with the Tauri key.
(cd "$b/macos" && COPYFILE_DISABLE=1 tar --no-mac-metadata -czf "$out/$stem.app.tar.gz" "Omega Star.app")
npx tauri signer sign "$out/$stem.app.tar.gz" >&2
[ -s "$out/$stem.app.tar.gz.sig" ] || { echo "mac build: tauri signer made no $stem.app.tar.gz.sig" >&2; exit 1; }
# What an update installs: unpack the tarball and check it like a user's Mac would.
rm -rf "$d/check" && mkdir -p "$d/check" && tar -xzf "$out/$stem.app.tar.gz" -C "$d/check"
bash "$ms" verify "$d/check/Omega Star.app" --notarized >&2
rm -rf "$d/check"
(cd "$out" && shasum -a 256 *) >"$d/out.sha256"
ls -l "$out" >&2
MAC

# The key id (hex, as minisign prints it) of a base64 minisign public key or signature.
key_id() {
  printf '%s' "$1" | base64 -d | sed -n 2p | base64 -d | od -An -tx1 -j2 -N8 |
    awk '{ for (i = 1; i <= NF; i++) b[n++] = $i } END { for (i = n - 1; i >= 0; i--) printf "%s", toupper(b[i]) }'
}

# check_sig <file.sig> <tauri.conf.json text>: the .sig was made by the key whose public half the app trusts.
check_sig() {
  local pub want got
  pub=$(printf '%s' "$2" | jq -r .plugins.updater.pubkey)
  want=$(key_id "$pub")
  got=$(key_id "$(cat "$1")")
  [ -n "$want" ] && [ "$want" = "$got" ] ||
    fail "$(basename "$1") is signed by key ${got:-?}, the app trusts ${want:-?} (wrong OMEGA_UPDATER_KEY?)"
  log "$(basename "$1"): signed by $got, the key in tauri.conf.json"
}

# check_notarized <dir> <stem>: the copies here pass Gatekeeper as Developer ID, notarized and stapled (macOS only).
check_notarized() {
  local out=$1 stem=$2 x
  if [ "$(uname -s)" != Darwin ]; then
    log "not a Mac: Gatekeeper checks of $stem skipped here (the build Mac ran them)"
    return 0
  fi
  x=$(mktemp -d "${TMPDIR:-/tmp}/omega-star-check.XXXXXX")
  tar -xzf "$out/$stem.app.tar.gz" -C "$x" || fail "couldn't unpack $stem.app.tar.gz"
  codesign --verify --deep --strict "$x/Omega Star.app" 2>&1 >&2 || fail "$stem.app.tar.gz: codesign --verify failed"
  spctl -a -vv -t exec "$x/Omega Star.app" 2>&1 | grep -q 'source=Notarized Developer ID' || fail "$stem.app.tar.gz: Gatekeeper doesn't see a notarized Developer ID app"
  xcrun stapler validate -q "$x/Omega Star.app" >&2 || fail "$stem.app.tar.gz: no stapled ticket"
  spctl -a -vv -t open --context context:primary-signature "$out/$stem.dmg" 2>&1 | grep -q 'source=Notarized Developer ID' ||
    fail "$stem.dmg: Gatekeeper doesn't see a notarized Developer ID disk image"
  xcrun stapler validate -q "$out/$stem.dmg" >&2 || fail "$stem.dmg: no stapled ticket"
  rm -rf "$x"
  log "$stem: app (updater tarball) and DMG are Developer ID signed, notarized and stapled"
}

# ship_source <sha> [WORKTREE]: the Mac downloads <sha> from GitHub (big transfers from a laptop over Tailscale stall);
# for WORKTREE only the files that differ from <sha> (a merge-base with origin/main) go over ssh.
ship_source() {
  local sha=$1 tmp
  gh auth token 2>/dev/null | on_mac 900 "bash '$MAC_DIR/build.sh' '$MAC_DIR' fetch '$REPO' '$sha'" ||
    fail "the Mac couldn't download $REPO@$sha from GitHub (is it pushed?)"
  [ "${2:-}" = WORKTREE ] || return 0
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/omega-star-overlay.XXXXXX")
  (cd "$ROOT" && git diff --no-renames --name-only --diff-filter=D "$sha") >"$tmp/deleted"
  (cd "$ROOT" && { git diff --no-renames --name-only -z --diff-filter=d "$sha"; git ls-files -z --others --exclude-standard; }) |
    while IFS= read -r -d '' f; do if [ -e "$ROOT/$f" ] || [ -L "$ROOT/$f" ]; then printf '%s\0' "$f"; fi; done >"$tmp/changed"
  (cd "$ROOT" && COPYFILE_DISABLE=1 tar --null -T "$tmp/changed" -cf "$tmp/overlay.tar")
  log "overlay: $(tr '\0' '\n' <"$tmp/changed" | grep -c .) changed/new and $(grep -c . "$tmp/deleted" || true) deleted files ($(size_of "$tmp/overlay.tar") bytes)"
  on_mac 120 "bash '$MAC_DIR/build.sh' '$MAC_DIR' delete" <"$tmp/deleted" || fail "couldn't delete files on the Mac"
  on_mac 300 "bash '$MAC_DIR/build.sh' '$MAC_DIR' overlay" <"$tmp/overlay.tar" || fail "couldn't copy the working-tree changes"
  rm -rf "$tmp"
}

# fetch_back <file> <outdir> <sha256>: copy one build output back; scp, then rsync --partial resumes a stalled copy.
fetch_back() {
  local f=$1 out=$2 want=$3 i
  for i in 1 2 3 4; do
    if [ -z "$MAC_ON" ]; then
      cp "$MAC_DIR/out/$f" "$out/$f"
    elif ((i % 2)); then
      tmo 300 scp -q -C -o BatchMode=yes -o ConnectTimeout=15 "$MAC_ON:$MAC_DIR/out/$f" "$out/$f" || true
    else
      tmo 300 rsync -q --partial --timeout=30 -e "ssh -o BatchMode=yes -o ConnectTimeout=15" \
        "$MAC_ON:$MAC_DIR/out/$f" "$out/$f" || true
    fi
    [ -f "$out/$f" ] && [ "$(sha256 "$out/$f" | cut -d' ' -f1)" = "$want" ] && return 0
    log "copying $f back failed (try $i)"
  done
  fail "couldn't copy $f back from the Mac"
}

# mac_build <ref|WORKTREE> <version> <outdir> <channel> <branch>: the three macOS files, renamed, into <outdir>.
mac_build() {
  local ref=$1 version=$2 out=$3 channel=$4 branch=$5 sha ct t0=$SECONDS stem f env sums
  [ -r "$KEY" ] && [ -r "$KEY.password" ] || fail "the updater key isn't readable at $KEY (+ .password)"
  if [ "$ref" = WORKTREE ]; then sha=$(g merge-base HEAD origin/main); else sha=$(g rev-parse "$ref^{commit}"); fi
  ct=$(g log -1 --format=%ct "$sha")
  pick_mac
  # shellcheck disable=SC2016 # expanded on the Mac
  # The farm volume is an external disk: a probe that isn't back in 8 s (0.8.2: every read of it hung) means the temp dir.
  MAC_DIR=$(on_mac 60 "b='$MAC_BASE'"'; ( [ -d "$b" ] && [ -w "$b" ] && ls "$b" >/dev/null 2>&1 ) & p=$!; ( sleep 8; kill -9 $p 2>/dev/null ) >/dev/null 2>&1 & k=$!; if wait $p 2>/dev/null; then kill $k 2>/dev/null; else b=${TMPDIR:-/tmp}; fi; mktemp -d "${b%/}/omega-star-release.XXXXXX"' </dev/null) ||
    fail "couldn't make a build dir on ${MAC_ON:-this Mac}"
  case "$MAC_DIR" in */omega-star-release.*) ;; *) fail "unexpected build dir '$MAC_DIR'" ;; esac
  log "macOS build of $ref ($version, $channel, ${sha:0:7}) in ${MAC_ON:+$MAC_ON:}$MAC_DIR"
  printf '%s\n' "$MAC_BUILD" | on_mac 60 "cat > '$MAC_DIR/build.sh'" || fail "couldn't copy the build script to the Mac"
  ship_source "$sha" "$ref"
  env="OMEGA_STAR_CHANNEL=$channel OMEGA_STAR_BUILD_SHA=$sha OMEGA_STAR_BUILD_BRANCH=$branch"
  env="$env OMEGA_STAR_BUILD_RUN=release.sh OMEGA_BUILD_COMMIT_TIME=$ct"
  {
    base64 <"$KEY" | tr -d '\n'
    echo
    base64 <"$KEY.password" | tr -d '\n'
    echo
  } | on_mac 21600 "env $env bash '$MAC_DIR/build.sh' '$MAC_DIR' build '$version' '$NODE_VERSION' '$NODE_SHA_DARWIN_ARM64' '$EXO_MACSIGN_SHA256' '$MAC_LOCK'" >&2 ||
    fail "the macOS build of $ref failed (log above)"
  log "built in $(((SECONDS - t0) / 60))m$(((SECONDS - t0) % 60))s; copying back"
  mkdir -p "$out"
  stem="omega-star-$version-macos-arm64"
  sums=$(on_mac 60 "cat '$MAC_DIR/out.sha256'" </dev/null) || fail "couldn't read the build's checksums"
  for f in "$stem.dmg" "$stem.app.tar.gz" "$stem.app.tar.gz.sig"; do
    rm -f "$out/$f"
    fetch_back "$f" "$out" "$(awk -v f="$f" '$2 == f { print $1 }' <<<"$sums")"
  done
  cleanup
  if [ "$ref" = WORKTREE ]; then
    check_sig "$out/$stem.app.tar.gz.sig" "$(cat "$ROOT/app/src-tauri/tauri.conf.json")"
  else
    check_sig "$out/$stem.app.tar.gz.sig" "$(g show "$ref:app/src-tauri/tauri.conf.json")"
  fi
  check_notarized "$out" "$stem"
  log "macOS build done in $(((SECONDS - t0) / 60))m$(((SECONDS - t0) % 60))s"
}

if [ "${1:-}" = --mac-only-build ]; then
  [ "$#" = 4 ] || usage
  [[ "$3" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "the version must be plain X.Y.Z, got $3"
  channel=dev
  [[ "$2" == v* ]] && channel=release
  mac_build "$2" "$3" "$4" "${OMEGA_STAR_CHANNEL:-$channel}" "$2"
  (cd "$4" && ls -l omega-star-"$3"-macos-arm64.* >&2)
  echo "OK macOS $3 built from $2 into $4 · $(elapsed)"
  exit 0
fi

# ---------------------------------------------------------------- arguments
tag="" bump=1 dry=0 resume=0 notes_file="" HINT=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --no-bump) bump=0 ;;
    --dry-run) dry=1 ;;
    --resume) resume=1 bump=0 ;;
    --notes)
      [ "$#" -ge 2 ] || usage
      notes_file=$2
      shift
      ;;
    -h | --help) usage ;;
    v*) tag=$1 ;;
    *) echo "release: unknown argument: $1" >&2; usage ;;
  esac
  shift
done
[ -n "$tag" ] || usage
version=${tag#v}
# Plain X.Y.Z only, like .woodpecker/release.yaml, so the Windows MSI bundler can take the same tags once it is back.
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "release tags look like v0.8.0, got $tag"
if [ -n "$notes_file" ]; then
  [ -s "$notes_file" ] || fail "--notes $notes_file: no such file, or empty"
  notes_file="$(cd "$(dirname "$notes_file")" && pwd)/$(basename "$notes_file")"
fi
WORK="$WORK_ROOT/$version"
deb="omega-star-$version-linux-amd64.deb"
dmg="omega-star-$version-macos-arm64.dmg"
app="omega-star-$version-macos-arm64.app.tar.gz"
problems=0

# stop <message>: a failed check stops a release; a dry run lists it and carries on.
stop() { if ((dry)); then log "would stop: $*"; problems=$((problems + 1)); else fail "$*"; fi; }
run() { if ((dry)); then printf '+'; printf ' %q' "$@"; printf '\n'; else "$@"; fi; }
plan() { echo "+ $*"; }

# ---------------------------------------------------------------- checks
preflight() {
  local c acct
  for c in git gh jq aws ssh tar base64 od curl cargo npm; do
    command -v "$c" >/dev/null || stop "$c is not installed"
  done
  gh auth status -h github.com >/dev/null 2>&1 || stop "gh isn't signed in (gh auth login)"
  gh roadrunner --help >/dev/null 2>&1 ||
    log "gh roadrunner isn't installed: waiting on the GitHub release alone (gh extension install Exowatt-Labs/gh-roadrunner)"
  acct=$(aws sts get-caller-identity --query Account --output text 2>/dev/null || true)
  [ "$acct" = "$AWS_ACCOUNT" ] ||
    stop "AWS credentials are for account '${acct:-none}', not $AWS_ACCOUNT (AWS_PROFILE=${AWS_PROFILE:-unset}; aws sso login?)"
  [ -r "$KEY" ] && [ -r "$KEY.password" ] || stop "the updater key isn't readable at $KEY (+ .password)"
  [ "$(sha256 "$ROOT/packaging/macos/exo-macsign" | cut -d' ' -f1)" = "$EXO_MACSIGN_SHA256" ] ||
    stop "packaging/macos/exo-macsign isn't the pinned copy (EXO_MACSIGN_SHA256 in this script)"
  if [ -r "$KEY.pub" ] && [ "$(key_id "$(cat "$KEY.pub")")" != "$(key_id "$(jq -r .plugins.updater.pubkey "$ROOT/app/src-tauri/tauri.conf.json")")" ]; then
    stop "$KEY.pub isn't the updater pubkey in app/src-tauri/tauri.conf.json"
  fi
  if [ -n "$MAC_HOST" ]; then
    ssh -o BatchMode=yes -o ConnectTimeout=15 "$MAC_HOST" true 2>/dev/null || stop "can't ssh to OMEGA_MAC_BUILD_HOST=$MAC_HOST"
  elif [ "$(uname -s)/$(uname -m)" != Darwin/arm64 ]; then
    stop "no Mac to build on: set OMEGA_MAC_BUILD_HOST=user@host"
  fi
}

git_checks() {
  local highest
  branch=$(g rev-parse --abbrev-ref HEAD)
  if [[ " $BRANCHES " != *" $branch "* ]]; then
    stop "on $branch; releases come from: $BRANCHES (OMEGA_RELEASE_BRANCHES)"
  elif ! g fetch -q --tags origin "$branch"; then
    stop "git fetch origin $branch failed"
  elif [ "$(g rev-parse HEAD)" != "$(g rev-parse "origin/$branch")" ]; then
    stop "$branch isn't level with origin/$branch ($(g rev-list --count "origin/$branch..HEAD") ahead, $(g rev-list --count "HEAD..origin/$branch") behind)"
  fi
  [ -z "$(g status --porcelain)" ] || stop "the tree isn't clean: commit or stash first ($(g status --porcelain | wc -l | tr -d ' ') changes)"
  if g rev-parse -q --verify "refs/tags/$tag" >/dev/null || [ -n "$(g ls-remote --tags origin "refs/tags/$tag")" ]; then
    stop "$tag already exists (finish a half-done release with: scripts/release.sh $tag --resume)"
  fi
  highest=$(g tag -l 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1 || true)
  if [ -n "$highest" ] && [ "$(printf '%s\n%s\n' "$highest" "$tag" | sort -V | tail -1)" != "$tag" ]; then
    stop "$tag isn't higher than $highest (the feed never moves backwards)"
  fi
  log "releasing $tag from $branch @ $(g rev-parse --short HEAD) (last release: ${highest:-none})"
}

resume_checks() {
  branch=$(g rev-parse --abbrev-ref HEAD)
  [ -n "$(g ls-remote --tags origin "refs/tags/$tag")" ] || { stop "$tag isn't on origin: --resume finishes a pushed tag"; return 0; }
  ((dry)) || g fetch -q origin "+refs/tags/$tag:refs/tags/$tag" || fail "git fetch of $tag failed"
  log "resuming $tag @ $(g rev-parse --short "$tag^{commit}" 2>/dev/null || echo '?')"
}

# ---------------------------------------------------------------- bump and tag
bump_version() {
  local current toml="$ROOT/Cargo.toml"
  current=$(sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"/\1/p' "$toml" | head -1)
  if [ "$current" = "$version" ]; then
    log "Cargo.toml is already at $version"
    return 0
  fi
  log "version $current -> $version (Cargo.toml, Cargo.lock, app/package.json)"
  if ((dry)); then
    plan "set the versions to $version and commit \"Omega Star $version\""
    run g push -q origin "HEAD:$branch"
    return 0
  fi
  awk -v v="$version" '/^\[/ { s = ($0 == "[workspace.package]") } s && /^version = / { $0 = "version = \"" v "\"" } { print }' \
    "$toml" >"$toml.new" && mv "$toml.new" "$toml"
  (cd "$ROOT" && cargo update --workspace --offline -q) || fail "couldn't update Cargo.lock"
  (cd "$ROOT/app" && npm version "$version" --no-git-tag-version --allow-same-version >/dev/null) ||
    fail "couldn't set app/package.json's version"
  # catalog/layout.json carries the app version; the app's prebuild refuses a stale one.
  node "$ROOT/scripts/build-layout.mjs" >/dev/null || fail "couldn't rebuild catalog/layout.json"
  g add Cargo.toml Cargo.lock app/package.json app/package-lock.json catalog/layout.json
  g commit -q -m "Omega Star $version"
  g push -q origin "HEAD:$branch" || fail "git push origin HEAD:$branch failed"
}

# ---------------------------------------------------------------- Roadrunner's half
has_linux() {
  local names
  names=$(gh release view "$tag" -R "$REPO" --json assets -q '.assets[].name' 2>/dev/null) || return 1
  grep -qx "$deb" <<<"$names" && grep -qx "$deb.sig" <<<"$names"
}

# "<number> <status> <url>" of the newest tag pipeline of $tag, or nothing.
rr_pipeline() {
  gh roadrunner status "$tag_sha" -R "$REPO" --all --json 2>/dev/null |
    jq -r --arg ref "refs/tags/$tag" \
      '[.pipelines[]? | select(.event == "tag" and .ref == $ref)] | first // empty | "\(.number) \(.status) \(.cicd_url)"' \
      2>/dev/null || true
}

wait_linux() {
  local deadline=$((SECONDS + WAIT_MIN * 60)) p="" last="" n="" st="" url="" reran=""
  log "waiting for Roadrunner's $deb on the $tag release (up to ${WAIT_MIN}m)"
  while ! has_linux; do
    p=$(rr_pipeline)
    n="" st="" url=""
    [ -z "$p" ] || read -r n st url <<<"$p"
    [ -z "$p" ] || [ "$p" = "$last" ] || log "Roadrunner pipeline $n: $st ($url)"
    last=$p
    [ "$n" = "$reran" ] && st=pending
    case "$st" in
      failure | error | killed | declined)
        if ((resume)) && [ -z "$reran" ]; then
          log "rerunning Roadrunner pipeline $n"
          gh roadrunner rerun "$n" -R "$REPO" >&2 || fail "gh rr rerun $n failed: $url"
          reran=$n
        else
          fail "Roadrunner's release pipeline $n for $tag ended $st: $url (gh rr logs -R $REPO -p $n)"
        fi
        ;;
      success) sleep 5; has_linux || fail "pipeline $n succeeded but the $tag release has no $deb: $url" ;;
    esac
    ((SECONDS < deadline)) || fail "no $deb on the $tag release after ${WAIT_MIN}m${url:+ ($url)}"
    sleep "$POLL"
  done
  log "the $tag release has $deb and its .sig ($(elapsed))"
}

# ---------------------------------------------------------------- publish
mac_half() {
  local f ok=1
  for f in "$dmg" "$app" "$app.sig"; do [ -s "$WORK/mac/$f" ] || ok=0; done
  if ((ok)) && [ "$(cat "$WORK/mac/.built" 2>/dev/null)" = "$tag_sha" ]; then
    log "reusing the macOS build of $tag in $WORK/mac"
    check_sig "$WORK/mac/$app.sig" "$conf"
    check_notarized "$WORK/mac" "${app%.app.tar.gz}"
    return 0
  fi
  rm -f "$WORK/mac/.built"
  mac_build "$tag" "$version" "$WORK/mac" release "$tag"
  echo "$tag_sha" >"$WORK/mac/.built"
}

release_assets() {
  local rel="$WORK/release"
  rm -rf "$WORK/linux" "$rel" && mkdir -p "$WORK/linux" "$rel"
  gh release download "$tag" -R "$REPO" -p "$deb" -p "$deb.sig" -D "$WORK/linux" --clobber || fail "couldn't download $deb"
  check_sig "$WORK/linux/$deb.sig" "$conf"
  if [ -n "$notes_file" ]; then
    gh release edit "$tag" -R "$REPO" --notes-file "$notes_file" >/dev/null || fail "couldn't set the $tag release notes"
  fi
  cp "$WORK/mac/$dmg" "$WORK/linux/$deb" "$rel/"
  (cd "$rel" && sha256 "$deb" "$dmg" >SHA256SUMS && cat SHA256SUMS >&2)
  gh release upload "$tag" "$rel/$dmg" "$rel/SHA256SUMS" -R "$REPO" --clobber || fail "couldn't upload $dmg to the $tag release"
  dmg_sha=$(sha256 "$rel/$dmg" | cut -d' ' -f1)
  log "the $tag release has $dmg and SHA256SUMS"
}

build_manifest() {
  local feed="$WORK/feed" f
  rm -rf "$feed" && mkdir -p "$feed"
  for f in "$WORK/mac/$dmg" "$WORK/mac/$app" "$WORK/mac/$app.sig" "$WORK/linux/$deb" "$WORK/linux/$deb.sig"; do
    cp "$f" "$feed/"
  done
  gh release view "$tag" -R "$REPO" --json body -q .body >"$WORK/notes.md" 2>/dev/null || : >"$WORK/notes.md"
  RELEASE_COMMIT=$tag_sha RELEASE_COMMIT_TIME=$tag_time \
    "$ROOT/packaging/update-manifest.sh" build "$version" "$feed" "$WORK/notes.md" >"$WORK/latest.json" ||
    fail "update-manifest.sh build failed"
  jq -e --arg v "$version" '.version == $v
    and (.platforms | has("darwin-aarch64") and has("linux-x86_64"))
    and all(.platforms[]; (.signature | length) > 0)
    and (.commit_time | type) == "number"' "$WORK/latest.json" >/dev/null || fail "$WORK/latest.json failed validation"
  jq '.platforms, .installers' "$WORK/latest.json" >&2
}

# The feed: files to client/releases/X.Y.Z/, then client/latest.json LAST and never backwards.
publish_feed() {
  local f m="$ROOT/packaging/update-manifest.sh" against rc=0 err="$WORK/s3-err.txt"
  for f in "$WORK/feed"/*; do
    case "$f" in *.sig) continue ;; esac
    aws s3 cp "$f" "s3://$BUCKET/client/releases/$version/" --only-show-errors || fail "couldn't upload $(basename "$f") to S3"
  done
  log "uploaded the release files to s3://$BUCKET/client/releases/$version/"
  if aws s3api get-object --bucket "$BUCKET" --key client/latest.json "$WORK/current.json" >/dev/null 2>"$err"; then
    against=$(jq -r '.version // empty' "$WORK/current.json")
    log "client/latest.json is at ${against:-nothing}"
  elif grep -q NoSuchKey "$err"; then
    against=""
    log "no client/latest.json yet"
  else
    log "couldn't read client/latest.json ($(tr -d '\n' <"$err")); comparing with the highest release tag"
    against=$(gh api "repos/$REPO/git/matching-refs/tags/v" --paginate -q '.[].ref' | sed 's#^refs/tags/##' |
      grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | "$m" highest || true)
  fi
  "$m" 'publish?' "$version" "$against" || rc=$?
  case "$rc" in
    0)
      aws s3 cp "$WORK/latest.json" "s3://$BUCKET/client/latest.json" \
        --content-type application/json --cache-control no-cache --only-show-errors || fail "couldn't upload client/latest.json"
      feed_state="feed offers $version"
      ;;
    1) feed_state="feed left at $against (newer than $version); files uploaded" ;;
    *) fail "update-manifest.sh 'publish?' $version $against failed ($rc)" ;;
  esac
  log "$feed_state"
}

bump_tap() {
  local tap="$WORK/tap"
  rm -rf "$tap"
  gh repo clone "$TAP_REPO" "$tap" -- -q || fail "couldn't clone $TAP_REPO"
  "$ROOT/packaging/render-cask.sh" "$version" "$dmg_sha" "$tap" >&2
  git -C "$tap" add Casks/omega-star.rb
  if git -C "$tap" diff --cached --quiet; then
    tap_state="tap already at $version"
  else
    git -C "$tap" commit -q -m "omega-star $version"
    git -C "$tap" push -q origin HEAD:main || fail "couldn't push the cask to $TAP_REPO"
    tap_state="tap bumped"
  fi
  rm -rf "$tap"
  log "$tap_state"
}

# ---------------------------------------------------------------- main
preflight
if ((resume)); then resume_checks; else git_checks; fi
if ((bump)); then bump_version; fi
if ((!resume)); then
  run g tag -a "$tag" -m "Omega Star $version"
  run g push -q origin "refs/tags/$tag"
fi
if ((dry)); then
  plan "Roadrunner (.woodpecker/release.yaml) on $tag: signed $deb + .sig -> GitHub release \"Omega Star $version\""
  plan "macOS on ${MAC_HOST:-this Mac}: downloads $tag from GitHub into a fresh dir, npm ci, tauri build --bundles app"
  plan "  exo-macsign release: Developer ID sign + notarize + staple the app, then the DMG; updater .app.tar.gz from the stapled app + tauri signer sign -> $WORK/mac"
  plan "  check here: codesign --verify, spctl (Notarized Developer ID), stapler validate on the app and the DMG"
  plan "wait for $deb on the release (up to ${WAIT_MIN}m), download it and its .sig, check both signatures' key id"
  [ -z "$notes_file" ] || plan "gh release edit $tag --notes-file $notes_file"
  plan "gh release upload $tag $dmg SHA256SUMS --clobber"
  plan "update-manifest.sh build $version (commit of $tag) -> $WORK/latest.json"
  plan "aws s3 cp $dmg $app $deb -> s3://$BUCKET/client/releases/$version/"
  plan "aws s3 cp latest.json -> s3://$BUCKET/client/latest.json (unless the feed is at a newer version)"
  plan "render-cask.sh $version <dmg sha256> in a clone of $TAP_REPO, commit \"omega-star $version\", push main"
  if ((problems)); then
    echo "FAIL dry run: $problems check(s) would stop the release of $tag"
    exit 1
  fi
  echo "OK dry run: $tag would be released${branch:+ from $branch}"
  exit 0
fi
HINT="finish with: scripts/release.sh $tag --resume"
((resume)) || log "pushed $tag; Roadrunner builds Linux while this builds macOS"
tag_sha=$(g rev-parse "$tag^{commit}")
tag_time=$(g log -1 --format=%ct "$tag_sha")
conf=$(g show "$tag:app/src-tauri/tauri.conf.json")
mkdir -p "$WORK/mac"
mac_half
wait_linux
release_assets
build_manifest
publish_feed
bump_tap
url=$(gh release view "$tag" -R "$REPO" --json url -q .url 2>/dev/null || echo "https://github.com/$REPO/releases/tag/$tag")
echo "OK Omega Star $version released: $url · $feed_state · $tap_state · $(elapsed)"
