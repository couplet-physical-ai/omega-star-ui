#!/usr/bin/env bash
# ci-signing-keychain.sh: on a macOS runner, put Omega Star's signing certificate in a keychain of
# this run only, so `tauri build` signs with it (client/packaging/macos/README.md).
#
#   ci-signing-keychain.sh setup     # P12_BASE64 + P12_PASSWORD in the environment
#   ci-signing-keychain.sh check APP # the built .app carries the designated requirement
#   ci-signing-keychain.sh cleanup   # remove the keychain again
#
# setup appends APPLE_SIGNING_IDENTITY (the certificate's SHA-1, which Tauri hands to codesign)
# and OMEGA_SIGNING_KEYCHAIN to $GITHUB_ENV. Without the secret it warns and leaves the build ad
# hoc (as before), unless OMEGA_SIGNING_REQUIRED=1 (releases), which fails instead. Never prints
# the key or the password.
set -euo pipefail

here=$(cd "$(dirname "$0")/../packaging/macos" && pwd)
req_file="$here/designated-requirement.txt"
cer="$here/omega-star-signing.cer"
env_out="${GITHUB_ENV:-/dev/null}"

want_sha1() { shasum -a 1 "$cer" | cut -d' ' -f1; }

setup() {
  if [[ -z "${P12_BASE64:-}" || -z "${P12_PASSWORD:-}" ]]; then
    if [[ "${OMEGA_SIGNING_REQUIRED:-0}" == 1 ]]; then
      echo "::error::OMEGA_SIGNING_P12_BASE64 / OMEGA_SIGNING_P12_PASSWORD are not set; a release is never signed ad hoc (client/packaging/macos/README.md)"
      exit 1
    fi
    echo "::warning::OMEGA_SIGNING_P12_BASE64 / OMEGA_SIGNING_P12_PASSWORD are not set: this build is signed ad hoc, so macOS treats it as a new app (keychain prompts after installing it)"
    return 0
  fi
  local want kc pw p12
  want=$(want_sha1)
  grep -qi "H\"${want}\"" "$req_file" || { echo "::error::designated-requirement.txt does not name omega-star-signing.cer (${want})"; exit 1; }
  kc="${RUNNER_TEMP:-/tmp}/omega-signing.keychain-db"
  p12="${RUNNER_TEMP:-/tmp}/omega-signing.p12"
  pw=$(openssl rand -hex 24)
  printf '%s' "$P12_BASE64" | base64 --decode > "$p12"
  security create-keychain -p "$pw" "$kc"
  security set-keychain-settings -t 3600 -u "$kc"
  security unlock-keychain -p "$pw" "$kc"
  security import "$p12" -k "$kc" -f pkcs12 -P "$P12_PASSWORD" -T /usr/bin/codesign >/dev/null
  rm -f "$p12"
  # codesign may use the key without a prompt nobody could answer.
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pw" "$kc" >/dev/null
  # On the search list (first, then the runner's own), or codesign finds no identity.
  local list=()
  while IFS= read -r line; do
    line="${line#"${line%%[![:space:]]*}"}"; line="${line%\"}"; line="${line#\"}"
    [[ -n "$line" ]] && list+=("$line")
  done < <(security list-keychains -d user)
  security list-keychains -d user -s "$kc" "${list[@]}"
  if ! security find-identity -p codesigning "$kc" | grep -qi "$want"; then
    echo "::error::the signing secret does not hold the certificate client/packaging/macos pins (${want}). Rotating? See client/packaging/macos/README.md."
    exit 1
  fi
  echo "APPLE_SIGNING_IDENTITY=${want}" >> "$env_out"
  echo "OMEGA_SIGNING_KEYCHAIN=${kc}" >> "$env_out"
  echo "signing identity ${want} (Omega Star Signing), in a keychain of this run only"
}

check() {
  local app="$1" req dr
  if [[ -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then
    echo "ad hoc (no signing secret): $(codesign -d -r- "$app" 2>&1 | tail -1)"
    return 0
  fi
  req=$(tr -d '\n' < "$req_file")
  dr=$(codesign -d -r- "$app" 2>/dev/null | sed -n 's/^designated => //p')
  echo "designated => ${dr}"
  [[ "$dr" == "$req" ]] || { echo "::error::designated requirement is '${dr}', expected '${req}'"; exit 1; }
  codesign --verify --deep --strict "$app"
  codesign --verify --deep --strict -R="$req" "$app"
  echo "signature OK: every build with this certificate is the same app to macOS (keychain, permissions)"
}

cleanup() {
  local kc="${OMEGA_SIGNING_KEYCHAIN:-${RUNNER_TEMP:-/tmp}/omega-signing.keychain-db}"
  [[ -f "$kc" ]] && security delete-keychain "$kc" || true
  rm -f "${RUNNER_TEMP:-/tmp}/omega-signing.p12"
}

case "${1:-}" in
  setup) setup ;;
  check) check "${2:?the .app to check}" ;;
  cleanup) cleanup ;;
  *) sed -n '2,13p' "$0" >&2; exit 2 ;;
esac
