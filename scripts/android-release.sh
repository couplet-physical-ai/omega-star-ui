#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
ANDROID_ENV_FILE=${ANDROID_ENV_FILE:-/data/android/env.sh}
if [[ ! -r "$ANDROID_ENV_FILE" ]]; then
  printf 'Android environment file is not readable: %s\n' "$ANDROID_ENV_FILE" >&2
  exit 1
fi
# shellcheck disable=SC1090
source "$ANDROID_ENV_FILE"

: "${ANDROID_HOME:?ANDROID_HOME is required (source the Android environment file)}"
: "${NDK_HOME:?NDK_HOME is required (source the Android environment file)}"
: "${ANDROID_KEYSTORE_PROPERTIES:=$HOME/.config/exowatt-mobile/android/omega-star-upload.properties}"
export ANDROID_KEYSTORE_PROPERTIES
if [[ ! -r "$ANDROID_KEYSTORE_PROPERTIES" ]]; then
  printf 'Android signing properties are not readable: %s\n' "$ANDROID_KEYSTORE_PROPERTIES" >&2
  exit 1
fi

# Keep Rust's release objects and all large intermediates on the data disk.
export CARGO_TARGET_DIR=/data/omega-star-mobile/target-android
cd "$ROOT/app"

# The generated Gradle BuildTask executes `node tauri` from app/src-tauri. Create the
# local command shim for that generated task; it is transient and never committed.
tauri_shim="$ROOT/app/src-tauri/tauri"
created_tauri_shim=0
if [[ ! -e "$tauri_shim" ]]; then
  ln -s "$ROOT/app/node_modules/@tauri-apps/cli/tauri.js" "$tauri_shim"
  created_tauri_shim=1
fi
cleanup() {
  if [[ "$created_tauri_shim" == 1 ]]; then
    rm -f -- "$tauri_shim"
  fi
}
trap cleanup EXIT

echo 'Building signed Android release AAB for arm64-v8a.'
timeout 7200 npx tauri android build --aab --target aarch64 --ci

bundle_dir="$ROOT/app/src-tauri/gen/android/app/build/outputs/bundle"
if [[ ! -d "$bundle_dir" ]]; then
  printf 'Gradle bundle output directory not found: %s\n' "$bundle_dir" >&2
  exit 1
fi
mapfile -t aabs < <(timeout 30 find "$bundle_dir" -type f -name '*.aab' -print | sort)
if [[ ${#aabs[@]} -ne 1 ]]; then
  printf 'Expected one AAB under %s; found %s\n' "$bundle_dir" "${#aabs[@]}" >&2
  printf '  %s\n' "${aabs[@]}" >&2
  exit 1
fi
printf 'AAB: %s\n' "${aabs[0]}"
stat --printf='Size: %s bytes (%n)\n' "${aabs[0]}"
sha256sum "${aabs[0]}"
