#!/usr/bin/env bash
# Build, sign, upload and prepare internal TestFlight distribution on the HOME mini.
# Run from a clean, pushed mobile/release-ios checkout on the devbox.
set -euo pipefail

HOST="felipe-exowatt@100.64.0.11"
VERSION=""
BUILD_NUMBER=""
BACKGROUND=0
STATUS_JOB=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --host) HOST="$2"; shift 2 ;;
    --version) VERSION="$2"; shift 2 ;;
    --build-number) BUILD_NUMBER="$2"; shift 2 ;;
    --background) BACKGROUND=1; shift ;;
    --status) STATUS_JOB="$2"; shift 2 ;;
    -h|--help)
      printf 'Usage: scripts/ios-release.sh [--host user@host] [--version X.Y.Z] [--build-number N] [--background]\n'
      printf '       scripts/ios-release.sh [--host user@host] --status JOB_ID\n'
      exit 0
      ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; exit 2 ;;
  esac
done

if [[ -n "$STATUS_JOB" ]]; then
  [[ "$BACKGROUND" == 0 && -z "$VERSION" && -z "$BUILD_NUMBER" && "$STATUS_JOB" =~ ^[a-f0-9]{32}$ ]] || { echo 'Use --status with only a 32-character release job id.' >&2; exit 2; }
  MINI_HOME="$(timeout 30 ssh -n -o BatchMode=yes -o ConnectTimeout=10 "$HOST" 'echo "$HOME"')"
  [[ "$MINI_HOME" == /* && "$MINI_HOME" != *' '* ]] || { echo 'Could not resolve the HOME mini account directory.' >&2; exit 1; }
  REMOTE_PARENT="$MINI_HOME/farm/omega-star-mobile/release"
  REMOTE_OUT="$REMOTE_PARENT/out"
  timeout 30 ssh -T -o BatchMode=yes -o ConnectTimeout=10 "$HOST" /bin/bash -s -- "$REMOTE_PARENT" "$REMOTE_OUT" "$STATUS_JOB" <<'REMOTE_STATUS'
set -euo pipefail
PARENT="$1"; OUT="$2"; JOB="$3"
LOG="$OUT/build-$JOB.log"
STATUS="$OUT/build-$JOB.status"
PIDFILE="$OUT/build-$JOB.pid"
RUNNER="$PARENT/runner-$JOB.sh"
if [[ -f "$STATUS" ]]; then
  RC="$(cat "$STATUS")"
  [[ "$RC" =~ ^[0-9]+$ ]] || { echo 'Invalid release status file.' >&2; exit 1; }
  echo "state=EXITED exit=$RC"
  rm -f "$RUNNER"
elif [[ -f "$PIDFILE" ]] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  echo 'state=RUNNING'
else
  echo 'state=UNKNOWN (no completion marker or live process)' >&2
  [[ -f "$LOG" ]] && tail -n 60 "$LOG" >&2
  exit 1
fi
if [[ -f "$LOG" ]]; then tail -n 60 "$LOG"; else echo 'Release log not present yet.'; fi
if [[ -f "$STATUS" && "$RC" != 0 ]]; then exit "$RC"; fi
REMOTE_STATUS
  exit $?
fi

REPO_ROOT="$(git rev-parse --show-toplevel)"
BRANCH="$(git -C "$REPO_ROOT" branch --show-current)"
[[ "$BRANCH" == "mobile/release-ios" ]] || { echo 'Run only from mobile/release-ios.' >&2; exit 1; }
[[ -z "$(git -C "$REPO_ROOT" status --porcelain)" ]] || { echo 'Release checkout must be clean.' >&2; exit 1; }
LOCAL_SHA="$(git -C "$REPO_ROOT" rev-parse HEAD)"
REMOTE_SHA="$(timeout 60 env GIT_TERMINAL_PROMPT=0 git -C "$REPO_ROOT" ls-remote origin "refs/heads/$BRANCH" | awk 'NR==1 {print $1}')"
[[ -n "$REMOTE_SHA" && "$REMOTE_SHA" == "$LOCAL_SHA" ]] || { echo 'Push the exact clean release branch before building.' >&2; exit 1; }

if [[ -z "$VERSION" ]]; then
  VERSION="$(node -p "require('$REPO_ROOT/app/src-tauri/tauri.conf.json').version")"
fi
BASELINE="$(node -p "require('$REPO_ROOT/app/src-tauri/tauri.conf.json').bundle.iOS.bundleVersion")"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid version: $VERSION" >&2; exit 2; }
[[ "$BASELINE" =~ ^[0-9]+$ ]] || { echo 'bundle.iOS.bundleVersion must be a numeric build-number baseline.' >&2; exit 2; }
if [[ -n "$BUILD_NUMBER" && ! "$BUILD_NUMBER" =~ ^[0-9]+$ ]]; then echo 'Build number must be an integer.' >&2; exit 2; fi

LOCAL_CONTACT="${OMEGA_IOS_REVIEW_CONTACT_FILE:-$HOME/.config/exowatt-mobile/review-contact.json}"
[[ -f "$LOCAL_CONTACT" ]] || { echo 'Missing the private TestFlight review-contact file.' >&2; exit 1; }
[[ ! -L "$LOCAL_CONTACT" ]] || { echo 'Refusing a symlink as the review-contact file.' >&2; exit 1; }
CONTACT_MODE="$(stat -c '%a' "$LOCAL_CONTACT" 2>/dev/null || stat -f '%Lp' "$LOCAL_CONTACT")"
[[ "$CONTACT_MODE" == 600 || "$CONTACT_MODE" == 400 ]] || { echo 'Review-contact file must have mode 0600 or 0400.' >&2; exit 1; }

NONCE="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
MINI_HOME="$(timeout 30 ssh -n -o BatchMode=yes -o ConnectTimeout=10 "$HOST" 'echo "$HOME"')"
[[ "$MINI_HOME" == /* && "$MINI_HOME" != *' '* ]] || { echo 'Could not resolve the HOME mini account directory.' >&2; exit 1; }
REMOTE_PARENT="$MINI_HOME/farm/omega-star-mobile/release"
REMOTE_WORK="$REMOTE_PARENT/work-$NONCE"
REMOTE_CONTACT="$REMOTE_PARENT/.review-contact-$NONCE.json"
REMOTE_OUT="$REMOTE_PARENT/out"
REMOTE_RUNNER="$REMOTE_PARENT/runner-$NONCE.sh"
REMOTE_LOG="$REMOTE_OUT/build-$NONCE.log"
REMOTE_STATUS="$REMOTE_OUT/build-$NONCE.status"
REMOTE_PID="$REMOTE_OUT/build-$NONCE.pid"
REMOTE_CONTACT_CREATED=0
REMOTE_RUNNER_CREATED=0
REMOTE_DETACHED=0
REMOTE_SCRIPT_LOCAL=""
cleanup_contact() {
  if [[ "$REMOTE_DETACHED" != 1 && ( "$REMOTE_CONTACT_CREATED" == 1 || "$REMOTE_RUNNER_CREATED" == 1 ) ]]; then
    timeout 30 ssh -o BatchMode=yes -o ConnectTimeout=10 "$HOST" "/bin/bash -c 'rm -f \"$REMOTE_CONTACT\" \"$REMOTE_RUNNER\"'" >/dev/null 2>&1 || true
  fi
  if [[ -n "$REMOTE_SCRIPT_LOCAL" ]]; then rm -f "$REMOTE_SCRIPT_LOCAL"; fi
}
trap cleanup_contact EXIT

printf 'Preparing private review-contact handoff on the HOME mini.\n'
timeout 45 ssh -o BatchMode=yes -o ConnectTimeout=10 "$HOST" "umask 077; mkdir -p \"$REMOTE_PARENT\"; test ! -e \"$REMOTE_CONTACT\""
REMOTE_CONTACT_CREATED=1
timeout 45 scp -p -q -o BatchMode=yes -o ConnectTimeout=10 "$LOCAL_CONTACT" "$HOST:$REMOTE_CONTACT"

printf 'Preparing locked release build on the HOME mini (branch %s, version %s).\n' "$BRANCH" "$VERSION"
REMOTE_SCRIPT_LOCAL="$(mktemp "${TMPDIR:-/tmp}/omega-ios-release.XXXXXX")"
cat > "$REMOTE_SCRIPT_LOCAL" <<'REMOTE_SCRIPT'
set -euo pipefail
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
export PATH=/opt/homebrew/bin:$HOME/.cargo/bin:$PATH
BRANCH="$1"; VERSION="$2"; REQUESTED_BUILD="$3"; BASELINE="$4"; NONCE="$5"; WORK="$6"; OUT="$7"; CONTACT="$8"
[[ "$BRANCH" == mobile/release-ios && "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$BASELINE" =~ ^[0-9]+$ && "$NONCE" =~ ^[0-9a-f]{32}$ ]] || { echo 'Invalid release parameters.' >&2; exit 2; }
[[ "$REQUESTED_BUILD" == auto || "$REQUESTED_BUILD" =~ ^[0-9]+$ ]] || { echo 'Invalid build number.' >&2; exit 2; }
[[ "$WORK" == "$HOME/farm/omega-star-mobile/release/work-$NONCE" && "$OUT" == "$HOME/farm/omega-star-mobile/release/out" && "$CONTACT" == "$HOME/farm/omega-star-mobile/release/.review-contact-$NONCE.json" ]] || { echo 'Unexpected release paths.' >&2; exit 2; }
umask 077
mkdir -p "$OUT"
FREE_MB="$(df -Pk "$HOME/farm/omega-star-mobile" | awk 'NR==2 {print int($4/1024)}')"
[[ "$FREE_MB" =~ ^[0-9]+$ && "$FREE_MB" -ge 40960 ]] || { echo "Refusing build: less than 40 GiB free on HOME mini data volume." >&2; exit 1; }
[[ -f "$CONTACT" && ! -L "$CONTACT" ]] || { echo 'Review-contact handoff is missing.' >&2; exit 1; }

ORIGINAL_KEYCHAINS=()
KEYCHAIN=''
PROFILE_DEST=''
PROFILE_BACKUP=''
PROFILE_INSTALLED=0
WORK_CREATED=0
IPA=''
IPA_CREATED=0
UPLOAD_SUCCEEDED=0
restore_signing() {
  local rc=$?
  trap - EXIT HUP INT TERM
  if [[ "$PROFILE_INSTALLED" == 1 && -n "$PROFILE_DEST" ]]; then
    if [[ -n "$PROFILE_BACKUP" && -f "$PROFILE_BACKUP" ]]; then
      cp -p "$PROFILE_BACKUP" "$PROFILE_DEST"
    else
      rm -f "$PROFILE_DEST"
    fi
  fi
  if [[ -n "$KEYCHAIN" && -f "$KEYCHAIN" ]]; then
    if [[ ${#ORIGINAL_KEYCHAINS[@]} -gt 0 ]]; then
      security list-keychains -d user -s "${ORIGINAL_KEYCHAINS[@]}" >/dev/null 2>&1 || true
    fi
    security delete-keychain "$KEYCHAIN" >/dev/null 2>&1 || rm -f "$KEYCHAIN"
  fi
  if [[ "$rc" != 0 && "$IPA_CREATED" == 1 && "$UPLOAD_SUCCEEDED" == 0 && -n "$IPA" ]]; then rm -f "$IPA"; fi
  if [[ "$WORK_CREATED" == 1 ]]; then rm -rf "$WORK"; fi
  rm -f "$CONTACT"
  exit "$rc"
}
trap restore_signing EXIT HUP INT TERM

WORK_PARENT="$(dirname "$WORK")"
mkdir -p "$WORK_PARENT"
[[ ! -e "$WORK" ]] || { echo 'Unique build worktree path already exists.' >&2; exit 1; }
mkdir -m 700 "$WORK"
WORK_CREATED=1
REPO="$WORK/source"
GIT_TERMINAL_PROMPT=0 timeout 300 git clone --depth 1 --branch "$BRANCH" --single-branch https://github.com/Exowatt-PhysicalAI/omega-star-ui.git "$REPO"
cd "$REPO"
[[ "$(git rev-parse --abbrev-ref HEAD)" == "$BRANCH" ]] || { echo 'Fresh clone did not check out the release branch.' >&2; exit 1; }
[[ "$(node -p "require('./app/src-tauri/tauri.conf.json').version")" == "$VERSION" ]] || { echo 'Release version argument does not match the committed Tauri version.' >&2; exit 1; }
[[ "$(node -p "require('./app/src-tauri/tauri.conf.json').bundle.iOS.bundleVersion")" == "$BASELINE" ]] || { echo 'Build-number baseline does not match the committed Tauri configuration.' >&2; exit 1; }

SIGNING_DIR="$HOME/.config/exowatt-apple-signing"
P12="$SIGNING_DIR/dist/distribution.p12"
P12_PASSWORD_FILE="$SIGNING_DIR/dist/p12-password"
CERT="$SIGNING_DIR/dist/distribution.cert.pem"
ASC_KEY_ID_FILE="$SIGNING_DIR/asc-key-id"
ASC_ISSUER_FILE="$SIGNING_DIR/asc-issuer"
ASC_P8="$SIGNING_DIR/AuthKey_$(tr -d '\n' < "$ASC_KEY_ID_FILE").p8"
PROFILE_SOURCE="$HOME/farm/omega-star-mobile/signing/omega-star-ios-app-store.mobileprovision"
for path in "$P12" "$P12_PASSWORD_FILE" "$CERT" "$ASC_KEY_ID_FILE" "$ASC_ISSUER_FILE" "$ASC_P8" "$PROFILE_SOURCE"; do
  [[ -f "$path" && ! -L "$path" ]] || { echo 'A required private signing or ASC input is missing.' >&2; exit 1; }
done
[[ "$(tr -d '\n' < "$ASC_KEY_ID_FILE")" == XXXXXXXXXX ]] || { echo 'Unexpected App Store Connect API key id.' >&2; exit 1; }
ASC_ISSUER="$(tr -d '\n' < "$ASC_ISSUER_FILE")"
[[ "$ASC_ISSUER" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo 'App Store Connect issuer-id file is malformed.' >&2; exit 1; }

# Validate the original P12, its paired PEM key/certificate, and the App Store profile before
# making any ASC changes or creating/importing a signing identity.
CERT_SHA1="$(openssl x509 -in "$CERT" -noout -fingerprint -sha1 | awk -F= '{gsub(":", "", $2); print toupper($2)}')"
P12_CERT_SHA1="$(openssl pkcs12 -in "$P12" -passin "file:$P12_PASSWORD_FILE" -clcerts -nokeys 2>/dev/null | openssl x509 -noout -fingerprint -sha1 | awk -F= '{gsub(":", "", $2); print toupper($2)}')"
P12_PUBLIC="$(openssl pkcs12 -in "$P12" -passin "file:$P12_PASSWORD_FILE" -nocerts -nodes 2>/dev/null | openssl pkey -pubout 2>/dev/null | openssl dgst -sha256 | awk '{print $NF}')"
PEM_PUBLIC="$(openssl pkey -in "$SIGNING_DIR/dist/distribution.key.pem" -pubout 2>/dev/null | openssl dgst -sha256 | awk '{print $NF}')"
CERT_PUBLIC="$(openssl x509 -in "$CERT" -pubkey -noout | openssl dgst -sha256 | awk '{print $NF}')"
[[ -n "$CERT_SHA1" && "$P12_CERT_SHA1" == "$CERT_SHA1" && "$P12_PUBLIC" == "$PEM_PUBLIC" && "$PEM_PUBLIC" == "$CERT_PUBLIC" ]] || { echo 'The supplied distribution p12, certificate and private key do not match.' >&2; exit 1; }
PROFILE_DECODED="$WORK/profile.plist"
security cms -D -i "$PROFILE_SOURCE" > "$PROFILE_DECODED"
TEAM="$(/usr/libexec/PlistBuddy -c 'Print :TeamIdentifier:0' "$PROFILE_DECODED")"
APP_IDENTIFIER="$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' "$PROFILE_DECODED")"
PROFILE_NAME="$(/usr/libexec/PlistBuddy -c 'Print :Name' "$PROFILE_DECODED")"
PROFILE_UUID="$(/usr/libexec/PlistBuddy -c 'Print :UUID' "$PROFILE_DECODED")"
[[ "$TEAM" == XXXXXXXXXX && "$APP_IDENTIFIER" == XXXXXXXXXX.com.exowatt.omegastar && "$PROFILE_NAME" == 'Omega Star iOS App Store' && "$PROFILE_UUID" =~ ^[A-Fa-f0-9-]{36}$ ]] || { echo 'App Store provisioning profile does not match this app and team.' >&2; exit 1; }
PROFILE_HAS_CERT="$(python3 - "$PROFILE_DECODED" "$CERT_SHA1" <<'PY'
import hashlib, plistlib, sys
with open(sys.argv[1], 'rb') as stream:
    profile = plistlib.load(stream)
expected = sys.argv[2].upper()
print('yes' if any(hashlib.sha1(cert).hexdigest().upper() == expected for cert in profile.get('DeveloperCertificates', [])) else 'no')
PY
)"
[[ "$PROFILE_HAS_CERT" == yes ]] || { echo 'Distribution certificate is not included in the App Store provisioning profile.' >&2; exit 1; }

# Align the existing draft App Store version, then select/verify a unique monotonic build id.
node "$REPO/scripts/ios-asc.mjs" align-version "$VERSION"
if [[ "$REQUESTED_BUILD" == auto ]]; then
  BUILD_NUMBER="$(node "$REPO/scripts/ios-asc.mjs" next-build-number "$VERSION" "$BASELINE")"
else
  BUILD_NUMBER="$REQUESTED_BUILD"
fi
node "$REPO/scripts/ios-asc.mjs" assert-build-number "$VERSION" "$BUILD_NUMBER" "$BASELINE"
node - "$REPO" "$BUILD_NUMBER" "$BASELINE" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const [repo, buildNumber, baseline] = process.argv.slice(2);
if (!/^\d+$/.test(buildNumber) || !/^\d+$/.test(baseline)) throw new Error('Build number and baseline must be numeric');
const configPath = path.join(repo, 'app/src-tauri/tauri.conf.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
if (String(config.bundle?.iOS?.bundleVersion) !== baseline) throw new Error('Tauri build-number baseline changed unexpectedly');
config.bundle.iOS.bundleVersion = buildNumber;
fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
const projectPath = path.join(repo, 'app/src-tauri/gen/apple/project.yml');
const project = fs.readFileSync(projectPath, 'utf8');
const pattern = /^([ \t]*CFBundleVersion:[ \t]*)["']?(\d+)["']?([ \t]*)$/gm;
const matches = [...project.matchAll(pattern)];
if (matches.length !== 1 || matches[0][2] !== baseline) throw new Error('XcodeGen CFBundleVersion baseline did not match');
fs.writeFileSync(projectPath, project.replace(pattern, (_match, prefix, _oldValue, suffix) => `${prefix}"${buildNumber}"${suffix}`));
NODE
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD_NUMBER" "$REPO/app/src-tauri/gen/apple/omega-star_iOS/Info.plist"
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$REPO/app/src-tauri/gen/apple/omega-star_iOS/Info.plist")" == "$BUILD_NUMBER" && "$(node -p "require('$REPO/app/src-tauri/tauri.conf.json').bundle.iOS.bundleVersion")" == "$BUILD_NUMBER" ]] || { echo 'Selected build number did not propagate to iOS build metadata.' >&2; exit 1; }
IPA_NAME="omega-star-$VERSION-build-$BUILD_NUMBER.ipa"
IPA="$OUT/$IPA_NAME"
[[ ! -e "$IPA" ]] || { echo "Refusing to overwrite existing IPA $IPA_NAME." >&2; exit 1; }

# Install the distribution identity into a temporary keychain only; never touch login/default keychains.
while IFS= read -r KEYCHAIN_PATH; do
  [[ -n "$KEYCHAIN_PATH" ]] && ORIGINAL_KEYCHAINS+=("$KEYCHAIN_PATH")
done < <(security list-keychains -d user | sed 's/^[[:space:]]*"//; s/"[[:space:]]*$//')
[[ ${#ORIGINAL_KEYCHAINS[@]} -gt 0 ]] || { echo 'Cannot read the current user keychain search list.' >&2; exit 1; }
KEYCHAIN="$WORK/omega-star-signing.keychain-db"
KEYCHAIN_PASSWORD="$(openssl rand -hex 32)"
security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security set-keychain-settings -lut 3600 "$KEYCHAIN"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security list-keychains -d user -s "$KEYCHAIN" "${ORIGINAL_KEYCHAINS[@]}"
# macOS Keychain rejects the supplied AES PKCS#12 encoding. The source P12 is validated above
# against its companion PEM certificate/key, then rewrapped with Apple's public WWDR G3
# intermediate in legacy format so codesign can build the trust chain. All copies are temporary.
WWDR_DER="$WORK/AppleWWDRCAG3.cer"
WWDR_PEM="$WORK/AppleWWDRCAG3.pem"
ROOT_BUNDLE="$WORK/apple-root-certs.pem"
ROOT_PEM="$WORK/apple-root-ca.pem"
timeout 60 curl -fsSL --connect-timeout 10 --max-time 30 -o "$WWDR_DER" https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer
openssl x509 -inform DER -in "$WWDR_DER" -out "$WWDR_PEM"
WWDR_SUBJECT="$(openssl x509 -in "$WWDR_PEM" -noout -subject -nameopt RFC2253)"
WWDR_ISSUER="$(openssl x509 -in "$WWDR_PEM" -noout -issuer -nameopt RFC2253)"
[[ "$WWDR_SUBJECT" == *'CN=Apple Worldwide Developer Relations Certification Authority'* && "$WWDR_SUBJECT" == *'OU=G3'* && "$WWDR_ISSUER" == *'CN=Apple Root CA'* ]] || { echo 'Downloaded certificate is not Apple WWDR G3 intermediate.' >&2; exit 1; }
security find-certificate -a -c 'Apple Root CA' -p /System/Library/Keychains/SystemRootCertificates.keychain > "$ROOT_BUNDLE"
python3 - "$ROOT_BUNDLE" "$ROOT_PEM" <<'PY'
import pathlib, re, subprocess, sys
bundle, output = map(pathlib.Path, sys.argv[1:])
for block in re.findall(r'-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----', bundle.read_text(), re.S):
    candidate = output.with_suffix('.candidate.pem')
    candidate.write_text(block + '\n')
    subject = subprocess.check_output(['openssl', 'x509', '-in', str(candidate), '-noout', '-subject', '-nameopt', 'RFC2253'], text=True)
    if 'CN=Apple Root CA' in subject and 'Root CA - G' not in subject:
        candidate.replace(output)
        break
else:
    raise SystemExit('Trusted Apple Root CA certificate not found in SystemRootCertificates.keychain')
PY
openssl verify -CAfile "$ROOT_PEM" "$WWDR_PEM" >/dev/null
PKCS12_IMPORT_PASSWORD="$(openssl rand -hex 32)"
PKCS12_IMPORT_PASSWORD_FILE="$WORK/p12-import.pass"
PKCS12_IMPORT_FILE="$WORK/distribution-legacy.p12"
printf '%s' "$PKCS12_IMPORT_PASSWORD" > "$PKCS12_IMPORT_PASSWORD_FILE"
chmod 600 "$PKCS12_IMPORT_PASSWORD_FILE"
openssl pkcs12 -export -legacy -inkey "$SIGNING_DIR/dist/distribution.key.pem" -in "$CERT" -certfile "$WWDR_PEM" -out "$PKCS12_IMPORT_FILE" -passout "file:$PKCS12_IMPORT_PASSWORD_FILE" >/dev/null 2>&1
security import "$PKCS12_IMPORT_FILE" -k "$KEYCHAIN" -P "$PKCS12_IMPORT_PASSWORD" -T /usr/bin/codesign >/dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null
IDENTITIES="$(security find-identity -v -p codesigning "$KEYCHAIN" 2>/dev/null)"
[[ "$IDENTITIES" == *'Apple Distribution'* ]] || { echo 'Temporary signing keychain has no Apple Distribution identity.' >&2; exit 1; }
unset IDENTITIES PKCS12_IMPORT_PASSWORD KEYCHAIN_PASSWORD

PROFILE_DIR="$HOME/Library/MobileDevice/Provisioning Profiles"
mkdir -p "$PROFILE_DIR"
PROFILE_DEST="$PROFILE_DIR/$PROFILE_UUID.mobileprovision"
if [[ -e "$PROFILE_DEST" ]]; then
  PROFILE_BACKUP="$WORK/previous-profile.mobileprovision"
  cp -p "$PROFILE_DEST" "$PROFILE_BACKUP"
fi
PROFILE_INSTALLED=1
install -m 600 "$PROFILE_SOURCE" "$PROFILE_DEST"

# App/generated outputs stay in this throwaway workspace; Cargo's expensive LTO cache is shared across release builds.
cd "$REPO/app"
if ! timeout 600 env CI=true npm ci --registry=https://npm.dev.example.internal/; then
  echo 'Private npm registry install failed; retrying once with the default registry.' >&2
  timeout 600 env CI=true npm ci
fi
timeout 300 ./node_modules/.bin/vitest run --maxWorkers=4 src/shell/WindowControls.test.ts src/shell/signin.test.tsx
export CARGO_TARGET_DIR="$(dirname "$OUT")/cargo-target"
export CODE_SIGN_STYLE=Manual
export CODE_SIGN_IDENTITY='Apple Distribution'
export PROVISIONING_PROFILE_SPECIFIER='Omega Star iOS App Store'
export DEVELOPMENT_TEAM=XXXXXXXXXX
export CI=true
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
BUILD_BIN="$WORK/bin"
mkdir -m 700 "$BUILD_BIN"
cat > "$BUILD_BIN/xcodebuild" <<'XCODEBUILD_SHIM'
#!/bin/bash
set -euo pipefail
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
REAL_XCODEBUILD="$DEVELOPER_DIR/usr/bin/xcodebuild"
BUILD_NUMBER="$(cat "$(dirname "$0")/build-number")"
needs_signing=0
needs_export=0
for argument in "$@"; do
  case "$argument" in
    build|archive) needs_signing=1 ;;
    -exportArchive) needs_export=1 ;;
  esac
done
if [[ "$needs_export" == 1 ]]; then
  BIN_DIR="$(cd "$(dirname "$0")" && pwd)"
  EXPORT_OPTIONS="$(cd "$BIN_DIR/../source/app/src-tauri/gen/apple" && pwd)/ExportOptions.plist"
  [[ -f "$EXPORT_OPTIONS" ]] || { echo 'Manual App Store export options are missing.' >&2; exit 1; }
  XCODE_ARGS=()
  EXPORT_OPTIONS_SEEN=0
  while [[ $# -gt 0 ]]; do
    if [[ "$1" == -exportOptionsPlist ]]; then
      XCODE_ARGS+=("-exportOptionsPlist" "$EXPORT_OPTIONS")
      EXPORT_OPTIONS_SEEN=1
      shift
      [[ $# -gt 0 ]] && shift
    else
      XCODE_ARGS+=("$1")
      shift
    fi
  done
  [[ "$EXPORT_OPTIONS_SEEN" == 1 ]] || XCODE_ARGS+=(-exportOptionsPlist "$EXPORT_OPTIONS")
  # Xcode invokes /usr/bin/openrsync, which starts its peer from PATH. Keep the system
  # implementation paired with it; Homebrew rsync rejects Apple's --extended-attributes flag.
  export PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
  exec "$REAL_XCODEBUILD" "${XCODE_ARGS[@]}"
fi
if [[ "$needs_signing" == 1 ]]; then
  BIN_DIR="$(cd "$(dirname "$0")" && pwd)"
  WORK_DIR="$(cd "$BIN_DIR/.." && pwd)"
  DERIVED_DATA="$WORK_DIR/derived-data"
  mkdir -p "$DERIVED_DATA"
  exec "$REAL_XCODEBUILD" "$@" -derivedDataPath "$DERIVED_DATA" CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY='Apple Distribution' DEVELOPMENT_TEAM=XXXXXXXXXX PROVISIONING_PROFILE_SPECIFIER='Omega Star iOS App Store' CURRENT_PROJECT_VERSION="$BUILD_NUMBER" INFOPLIST_KEY_CFBundleVersion="$BUILD_NUMBER"
fi
exec "$REAL_XCODEBUILD" "$@"
XCODEBUILD_SHIM
printf '%s' "$BUILD_NUMBER" > "$BUILD_BIN/build-number"
chmod 600 "$BUILD_BIN/build-number"
chmod 700 "$BUILD_BIN/xcodebuild"
export PATH="$BUILD_BIN:$DEVELOPER_DIR/usr/bin:/opt/homebrew/bin:$HOME/.cargo/bin:$PATH"
timeout 30 xcodebuild -version
timeout 30 xcrun --sdk iphoneos --show-sdk-path >/dev/null
mkdir -p "$CARGO_TARGET_DIR"

# Tauri runs the web build, Rust/iOS archive and App Store Connect export in one Xcode workflow.
if ! timeout 7200 npx tauri ios build --export-method app-store-connect > "$WORK/tauri-build.log" 2>&1; then
  tail -n 80 "$WORK/tauri-build.log" >&2 || true
  exit 1
fi
grep -E 'warning:|error:|Finished|Exported|ipa|IPA|Archive Succeeded' "$WORK/tauri-build.log" | tail -n 80 || true

FOUND_IPA="$(find "$REPO/app/src-tauri/gen/apple" -type f -name '*.ipa' -print -quit)"
[[ -n "$FOUND_IPA" && -f "$FOUND_IPA" ]] || { echo 'Tauri did not produce an IPA.' >&2; exit 1; }
mkdir -p "$OUT"
install -m 600 "$FOUND_IPA" "$IPA"
IPA_CREATED=1

# Verify the exported distribution signature and embedded profile before uploading.
IPA_CHECK="$WORK/ipa-check"
mkdir -m 700 "$IPA_CHECK"
unzip -q "$IPA" -d "$IPA_CHECK"
APP_BUNDLE="$(find "$IPA_CHECK/Payload" -maxdepth 1 -type d -name '*.app' -print -quit)"
[[ -n "$APP_BUNDLE" && -d "$APP_BUNDLE" ]] || { echo 'Exported IPA has no main app bundle.' >&2; exit 1; }
codesign --verify --deep --strict "$APP_BUNDLE"
SIGNATURE_INFO="$(codesign -dv --verbose=4 "$APP_BUNDLE" 2>&1)"
[[ "$SIGNATURE_INFO" == *'Identifier=com.exowatt.omegastar'* && "$SIGNATURE_INFO" == *'TeamIdentifier=XXXXXXXXXX'* && "$SIGNATURE_INFO" == *'Authority=Apple Distribution'* ]] || { echo 'Exported app signature is not the expected Apple Distribution signature.' >&2; exit 1; }
EMBEDDED_UUID="$(python3 - "$APP_BUNDLE/embedded.mobileprovision" <<'PY'
import plistlib, subprocess, sys
contents = subprocess.check_output(['security', 'cms', '-D', '-i', sys.argv[1]])
print(plistlib.loads(contents)['UUID'])
PY
)"
[[ "$EMBEDDED_UUID" == "$PROFILE_UUID" ]] || { echo 'IPA embeds an unexpected provisioning profile.' >&2; exit 1; }

# Inspect bundle metadata before upload; never upload a different app/version/build.
META="$(python3 - "$IPA" <<'PY'
import plistlib, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    plist_name = next(name for name in archive.namelist() if name.startswith('Payload/') and name.endswith('.app/Info.plist'))
    info = plistlib.loads(archive.read(plist_name))
print('\t'.join(str(info.get(key, '')) for key in ('CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion', 'ITSAppUsesNonExemptEncryption')))
PY
)"
IFS=$'\t' read -r BUNDLE_VERSION SHORT_VERSION ACTUAL_BUILD ENCRYPTION <<< "$META"
[[ "$BUNDLE_VERSION" == com.exowatt.omegastar && "$SHORT_VERSION" == "$VERSION" && "$ACTUAL_BUILD" == "$BUILD_NUMBER" && "$ENCRYPTION" == False ]] || { echo 'Exported IPA metadata does not match the requested bundle, version, build, or encryption setting.' >&2; exit 1; }

# The ASC key stays under the signing directory on the HOME mini; altool uses it read-only.
timeout 900 env API_PRIVATE_KEYS_DIR="$SIGNING_DIR" xcrun altool --upload-app -f "$IPA" -t ios --apiKey "$(tr -d '\n' < "$ASC_KEY_ID_FILE")" --apiIssuer "$ASC_ISSUER"
UPLOAD_SUCCEEDED=1
node "$REPO/scripts/ios-asc.mjs" setup-testflight "$VERSION" "$BUILD_NUMBER" "$CONTACT"
printf 'IPA retained at %s\n' "$IPA"
REMOTE_SCRIPT
chmod 600 "$REMOTE_SCRIPT_LOCAL"
REMOTE_RUNNER_CREATED=1
timeout 45 scp -p -q -o BatchMode=yes -o ConnectTimeout=10 "$REMOTE_SCRIPT_LOCAL" "$HOST:$REMOTE_RUNNER"
timeout 45 ssh -n -o BatchMode=yes -o ConnectTimeout=10 "$HOST" "chmod 700 \"$REMOTE_RUNNER\""

if [[ "$BACKGROUND" == 1 ]]; then
  timeout 45 ssh -T -o BatchMode=yes -o ConnectTimeout=10 "$HOST" /bin/bash -s -- "$REMOTE_PARENT" "$REMOTE_RUNNER" "$BRANCH" "$VERSION" "${BUILD_NUMBER:-auto}" "$BASELINE" "$NONCE" "$REMOTE_WORK" "$REMOTE_OUT" "$REMOTE_CONTACT" "$REMOTE_LOG" "$REMOTE_STATUS" "$REMOTE_PID" <<'REMOTE_LAUNCH'
set -euo pipefail
PARENT="$1"; RUNNER="$2"; BRANCH="$3"; VERSION="$4"; REQUESTED_BUILD="$5"; BASELINE="$6"; NONCE="$7"; WORK="$8"; OUT="$9"; CONTACT="${10}"; LOG="${11}"; STATUS="${12}"; PIDFILE="${13}"
[[ "$RUNNER" == "$PARENT/runner-$NONCE.sh" && "$WORK" == "$PARENT/work-$NONCE" && "$OUT" == "$PARENT/out" && "$CONTACT" == "$PARENT/.review-contact-$NONCE.json" ]] || { echo 'Unexpected release job paths.' >&2; exit 2; }
[[ ! -e "$STATUS" && ! -e "$PIDFILE" ]] || { echo 'Release job id already exists.' >&2; exit 1; }
mkdir -p "$OUT"
nohup /bin/bash -c '
  set +e
  export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
  export PATH=/opt/homebrew/bin:$HOME/.cargo/bin:$PATH
  /usr/bin/lockf -t 3600 /tmp/exo-mobile-build.lock /bin/bash "$1" "$2" "$3" "$4" "$5" "$6" "$7" "$8" "$9" > "${10}" 2>&1
  rc=$?
  echo "$rc" > "${11}.tmp"
  mv -f "${11}.tmp" "${11}"
  exit "$rc"
' _ "$RUNNER" "$BRANCH" "$VERSION" "$REQUESTED_BUILD" "$BASELINE" "$NONCE" "$WORK" "$OUT" "$CONTACT" "$LOG" "$STATUS" </dev/null >/dev/null 2>&1 &
echo "$!" > "$PIDFILE"
echo "Release job started; pid $(cat "$PIDFILE")."
REMOTE_LAUNCH
  REMOTE_DETACHED=1
  printf 'Release job: %s\nLog: %s\nStatus: scripts/ios-release.sh --status %s\n' "$NONCE" "$REMOTE_LOG" "$NONCE"
  exit 0
fi

set +e
timeout 14400 ssh -n -T -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=30 -o ServerAliveCountMax=10 "$HOST" \
  /usr/bin/lockf -t 3600 /tmp/exo-mobile-build.lock /bin/bash "$REMOTE_RUNNER" "$BRANCH" "$VERSION" "${BUILD_NUMBER:-auto}" "$BASELINE" "$NONCE" "$REMOTE_WORK" "$REMOTE_OUT" "$REMOTE_CONTACT"
REMOTE_RC=$?
set -e
exit "$REMOTE_RC"
