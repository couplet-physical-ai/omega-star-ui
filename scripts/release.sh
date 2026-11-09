#!/usr/bin/env bash
# release.sh vX.Y.Z: cut an Omega Star release from the VM in one command.
#
#   client/scripts/release.sh v0.4.0            # bump, commit, push, tag, push the tag, wait
#   client/scripts/release.sh v0.4.0 --no-bump  # tag HEAD as it is
#   client/scripts/release.sh v0.4.0 --dry-run  # say what it would do
#   client/scripts/release.sh v0.4.0 --no-wait  # don't wait for the release pipeline
#
# Checks: a clean tree, on $OMEGA_RELEASE_BRANCHES (default "mvp main"), level with origin, the tag
# is new and higher than every v* tag. Then it sets the version where the app reads it (the
# workspace version in client/Cargo.toml, so builds between releases report the last release and
# the updater doesn't offer it back; package.json to match), commits "Omega Star X.Y.Z", pushes
# the branch, tags vX.Y.Z and pushes the tag.
#
# The tag starts Roadrunner's .woodpecker/release*.yaml (the version comes from the tag): signed macOS and
# Linux bundles, a private GitHub release, the update feed on S3 (client/latest.json, which
# installed apps read through Omegastar's signed feed) and the Homebrew cask bump (needs the
# Woodpecker bot token). This waits for that pipeline (gh rr watch) and ends with
# the release URL. The last line is `OK ...` or `FAIL ...`.
set -euo pipefail

REPO="${OMEGA_REPO:-Exowatt-ExoDyne/omega-star}"
BRANCHES="${OMEGA_RELEASE_BRANCHES:-mvp main}"
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
POLL=20
WAIT_MIN="${OMEGA_WAIT_MIN:-60}"
START=$SECONDS

log() { printf '%s release: %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
fail() { log "$*"; echo "FAIL $*"; exit 1; }
elapsed() { local s=$((SECONDS - START)); printf '%dm%02ds' $((s / 60)) $((s % 60)); }
usage() { sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

tag="" bump=1 dry=0 wait=1
for a in "$@"; do
  case "$a" in
    --no-bump) bump=0 ;;
    --dry-run) dry=1 ;;
    --no-wait) wait=0 ;;
    -h | --help) usage ;;
    v*) tag="$a" ;;
    *) echo "release: unknown argument: $a" >&2; usage ;;
  esac
done
[ -n "$tag" ] || usage
version="${tag#v}"
# The same rule as release.yml's prepare job.
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "release tags look like v0.4.0, got $tag"

run() {
  if ((dry)); then
    printf '+'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}
g() { git -C "$ROOT" "$@"; }

# ---------------------------------------------------------------- checks
branch=$(g rev-parse --abbrev-ref HEAD)
[[ " $BRANCHES " == *" $branch "* ]] || fail "on $branch; releases come from: $BRANCHES (OMEGA_RELEASE_BRANCHES)"
[ -z "$(g status --porcelain)" ] || fail "the tree isn't clean: commit or stash first ($(g status --porcelain | wc -l) changes)"
g fetch -q --tags origin "$branch" || fail "git fetch origin $branch failed"
[ "$(g rev-parse HEAD)" = "$(g rev-parse "origin/$branch")" ] ||
  fail "$branch isn't level with origin/$branch ($(g rev-list --count "origin/$branch..HEAD") ahead, $(g rev-list --count "HEAD..origin/$branch") behind)"
if g rev-parse -q --verify "refs/tags/$tag" >/dev/null || [ -n "$(g ls-remote --tags origin "refs/tags/$tag")" ]; then
  fail "$tag already exists (re-run its release with: gh workflow run release --ref $tag -f tag=$tag)"
fi
highest=$(g tag -l 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1 || true)
if [ -n "$highest" ] && [ "$(printf '%s\n%s\n' "$highest" "$tag" | sort -V | tail -1)" != "$tag" ]; then
  fail "$tag isn't higher than $highest (the feed never moves backwards)"
fi
log "releasing $tag from $branch @ $(g rev-parse --short HEAD) (last release: ${highest:-none})"

# ---------------------------------------------------------------- bump
if ((bump)); then
  current=$(sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"/\1/p' "$ROOT/client/Cargo.toml" | head -1)
  if [ "$current" = "$version" ]; then
    log "client/Cargo.toml is already at $version"
  else
    log "version $current -> $version (client/Cargo.toml, Cargo.lock, client/app/package.json)"
    if ((dry)); then
      echo "+ set the versions to $version and commit \"Omega Star $version\""
    else
      sed -i "/^\[workspace.package\]/,/^\[/s/^version = \".*\"/version = \"$version\"/" "$ROOT/client/Cargo.toml"
      (cd "$ROOT/client" && cargo update --workspace --offline -q) || fail "couldn't update client/Cargo.lock"
      (cd "$ROOT/client/app" && npm version "$version" --no-git-tag-version --allow-same-version >/dev/null) ||
        fail "couldn't set client/app/package.json's version"
      g add client/Cargo.toml client/Cargo.lock client/app/package.json client/app/package-lock.json
      g commit -q -m "Omega Star $version"
    fi
    run g push -q origin "HEAD:$branch"
  fi
fi

# ---------------------------------------------------------------- tag
run g tag -a "$tag" -m "Omega Star $version"
run g push -q origin "refs/tags/$tag"
if ((dry)); then
  echo "OK dry run: $tag would be released from $branch"
  exit 0
fi
log "pushed $tag; Roadrunner's release pipeline (.woodpecker/release*.yaml) takes it from here"
sha=$(g rev-parse "$tag^{commit}")
if ((!wait)); then
  echo "OK pushed $tag; follow it with: gh rr watch -R $REPO $sha"
  exit 0
fi

# ---------------------------------------------------------------- wait for the Roadrunner release pipeline
sleep 20
gh rr watch -R "$REPO" "$sha" --timeout "${WAIT_MIN}m" || fail "the release pipeline for $tag did not succeed: gh rr status -R $REPO $sha"
url=$(gh release view "$tag" -R "$REPO" --json url -q .url 2>/dev/null || echo "https://github.com/$REPO/releases/tag/$tag")
echo "OK Omega Star $version released: $url · feed + cask updated · $(elapsed)"
