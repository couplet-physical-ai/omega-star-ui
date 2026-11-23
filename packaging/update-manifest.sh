#!/usr/bin/env bash
# client/latest.json (S3 key) for Omegastar's update feed (https://omega-star.docs.exowatt.com/desktop/updates/); was update-manifest.py.
# Same commands, output and exit codes: build | publish? | highest (see usage below).
set -uo pipefail
export LC_ALL=C

usage() {
  cat >&2 <<'EOF'
client/latest.json (S3 key) for Omegastar's update feed (https://omega-star.docs.exowatt.com/desktop/updates/).

  update-manifest.sh build <version> <assets-dir> [notes-file] > latest.json
      Builds the manifest from the renamed release files and their .sig files; fails on anything
      the server or the updater would refuse (names, missing signatures, a platform without files).
  update-manifest.sh publish? <version> [current]
      Exit 0 when <version> may become latest.json over <current> (absent, older or the same),
      1 when <current> is newer (never move the manifest backwards), 2 on a version that isn't semver.
  update-manifest.sh highest < versions
      The highest semver of the lines on stdin (tags, with or without their v).

EOF
  exit 2
}

refuse() {
  printf 'update-manifest: %s\n' "$1" >&2
  exit 2
}

SEMVER='^v?([0-9]+)\.([0-9]+)\.([0-9]+)(-([0-9A-Za-z.-]+))?(\+[0-9A-Za-z.-]+)?$'

trim() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  printf '%s' "${s%"${s##*[![:space:]]}"}"
}

# Python's repr() of a str, enough for version strings.
pyrepr() {
  if [[ "$1" == *"'"* && "$1" != *'"'* ]]; then printf '"%s"' "$1"; else printf "'%s'" "${1//\'/\\\'}"; fi
}

parse() {
  [[ "$(trim "$1")" =~ $SEMVER ]] || return 1
  P_CORE=("$((10#${BASH_REMATCH[1]}))" "$((10#${BASH_REMATCH[2]}))" "$((10#${BASH_REMATCH[3]}))")
  P_HAS_PRE=0; P_PRE=""
  if [ -n "${BASH_REMATCH[4]}" ]; then P_HAS_PRE=1; P_PRE="${BASH_REMATCH[5]}"; fi
}

cmp_num() { if (( $1 < $2 )); then echo -1; elif (( $1 > $2 )); then echo 1; else echo 0; fi; }

# One prerelease identifier: numeric ones sort first, numerically; others by string.
cmp_ident() {
  local a="$1" b="$2" an=0 bn=0
  [[ "$a" =~ ^[0-9]+$ ]] && an=1
  [[ "$b" =~ ^[0-9]+$ ]] && bn=1
  if (( an && bn )); then cmp_num "$((10#$a))" "$((10#$b))"
  elif (( an )); then echo -1
  elif (( bn )); then echo 1
  elif [[ "$a" < "$b" ]]; then echo -1
  elif [[ "$a" > "$b" ]]; then echo 1
  else echo 0; fi
}

cmp_pre() {
  local -a x y
  IFS=. read -r -a x <<< "$1."
  IFS=. read -r -a y <<< "$2."
  local i c
  for ((i = 0; i < ${#x[@]} && i < ${#y[@]}; i++)); do
    c="$(cmp_ident "${x[i]}" "${y[i]}")"
    [ "$c" != 0 ] && { echo "$c"; return; }
  done
  cmp_num "${#x[@]}" "${#y[@]}"
}

# semver(a) <=> semver(b): core, then release above prerelease, then prerelease identifiers.
cmp_semver() {
  parse "$1" || return 1
  local -a ac=("${P_CORE[@]}"); local ah="$P_HAS_PRE" ap="$P_PRE"
  parse "$2" || return 1
  local i c
  for i in 0 1 2; do
    c="$(cmp_num "${ac[i]}" "${P_CORE[i]}")"
    [ "$c" != 0 ] && { echo "$c"; return 0; }
  done
  if (( ah != P_HAS_PRE )); then (( ah )) && echo -1 || echo 1; return 0; fi
  if (( ah )); then cmp_pre "$ap" "$P_PRE"; else echo 0; fi
}

# Linux and macOS (release.sh runs this on a laptop).
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }

entry() {
  local path="$1" signed="$2" name sha size sig text
  name="$(basename "$path")"
  if ! [[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$ ]] || [[ "$name" == *..* ]]; then
    refuse "$name: not a plain file name the server accepts"
  fi
  sha="$(sha256 "$path" | cut -d' ' -f1)"
  size="$(wc -c < "$path" | tr -d ' ')"
  if [ "$signed" = 0 ]; then
    jq -n --arg f "$name" --arg s "$sha" --argjson n "$size" '{file: $f, sha256: $s, size: $n}'
    return
  fi
  sig="$path.sig"
  [ -f "$sig" ] || refuse "$name.sig is missing: was TAURI_SIGNING_PRIVATE_KEY set for the build?"
  text="$(cat "$sig"; printf x)"
  text="$(trim "${text%x}")"
  if [ -z "$text" ] || [[ "$text" == *$'\n'* ]]; then refuse "$name.sig isn't one base64 line"; fi
  jq -n --arg f "$name" --arg s "$sha" --argjson n "$size" --arg g "$text" \
    '{file: $f, sha256: $s, size: $n, signature: $g}'
}

PLATFORMS=(
  "darwin-aarch64 omega-star-{v}-macos-arm64.app.tar.gz omega-star-{v}-macos-arm64.dmg"
  "linux-x86_64 omega-star-{v}-linux-amd64.deb omega-star-{v}-linux-amd64.deb"
  "windows-x86_64 omega-star-{v}-windows-x64.msi omega-star-{v}-windows-x64.msi"
)

build() {
  local version="$1" assets="$2" notes="$3" now key up inst platforms='{}' installers='{}' e
  parse "$version" || refuse "not a semver version: $(pyrepr "$version")"
  if (( P_HAS_PRE )) || [[ "$version" == v* ]]; then refuse "release versions are plain X.Y.Z, got $version"; fi
  for row in "${PLATFORMS[@]}"; do
    read -r key up inst <<< "$row"
    up="$assets/${up//\{v\}/$version}"; inst="$assets/${inst//\{v\}/$version}"
    if [ -f "$up" ]; then e="$(entry "$up" 1)" || exit 2; platforms="$(jq -c --arg k "$key" --argjson e "$e" '.[$k] = $e' <<< "$platforms")"; fi
    if [ -f "$inst" ]; then e="$(entry "$inst" 0)" || exit 2; installers="$(jq -c --arg k "$key" --argjson e "$e" '.[$k] = $e' <<< "$installers")"; fi
  done
  [ "$platforms" != '{}' ] || refuse "no updater files for $version in ${assets%/}"
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  jq -n --arg v "$version" --arg d "$now" --argjson p "$platforms" --argjson i "$installers" \
    --arg c "${RELEASE_COMMIT:-}" --arg t "${RELEASE_COMMIT_TIME:-}" --arg n "$notes" '
    {version: $v, pub_date: $d, platforms: $p, installers: $i}
    + (if $c != "" then {commit: $c} else {} end)
    + (if ($t | test("^[0-9]+$")) then {commit_time: ($t | tonumber)} else {} end)
    + (($n | sub("^\\s+"; "") | sub("\\s+$"; "")) as $s | if $s != "" then {notes: $s} else {} end)'
}

highest() {
  local line best="" bestv="" v c
  while IFS= read -r line || [ -n "$line" ]; do
    parse "$line" || continue
    v="$(trim "$line")"; v="${v#v}"
    if [ -z "$best" ]; then best="$line"; bestv="$v"; continue; fi
    c="$(cmp_semver "$line" "$best")"
    if [ "$c" = 1 ] || { [ "$c" = 0 ] && [[ "$v" > "$bestv" ]]; }; then best="$line"; bestv="$v"; fi
  done
  [ -z "$bestv" ] || printf '%s\n' "$bestv"
}

cmd="${1:-}"
[ "$#" -gt 0 ] && shift
case "$cmd:$#" in
  build:2 | build:3)
    notes=""
    if [ "$#" = 3 ] && [ -f "$3" ]; then notes="$(cat "$3"; printf x)"; notes="${notes%x}"; fi
    build "$1" "$2" "$notes"
    ;;
  'publish?:1' | 'publish?:2')
    [ -n "${2:-}" ] || { parse "$1" >/dev/null || true; exit 0; }
    parse "$1" || refuse "not a semver version: $(pyrepr "$1")"
    parse "$2" || refuse "not a semver version: $(pyrepr "$2")"
    c="$(cmp_semver "$1" "$2")"
    [ "$c" != -1 ]
    ;;
  highest:0) highest ;;
  *) usage ;;
esac
