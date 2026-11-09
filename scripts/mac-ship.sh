#!/usr/bin/env bash
# mac-ship.sh: put a CI build of Omega Star on the test Mac in one command, from the VM.
#
#   client/scripts/mac-ship.sh               # the build of origin/mvp's HEAD
#   client/scripts/mac-ship.sh <sha>         # the build of a commit (7-40 hex chars)
#   client/scripts/mac-ship.sh --pr          # the build of PR #$OMEGA_PR's head (default 1)
#   client/scripts/mac-ship.sh --dev-ui [URL]  # no install: relaunch the installed app on the live
#                                            # UI from this VM's Vite (client/scripts/mac-dev.sh)
# Options: --front (launch in front; default is in the background, without taking focus),
#          --dispatch (no run for the commit yet: start one with workflow_dispatch),
#          --no-launch (install only), --download (no Mac: just save the package here).
#
# It finds the `client` workflow run for the commit, waits for its macos-aarch64 job (printing
# the step it's on), downloads the `omega-star-macos-aarch64` artifact, copies it to the Mac,
# quits the app there, installs /Applications/Omega Star.app, clears quarantine, launches it and
# checks the process, its window and the MCP server's omega_session. The last line printed is the
# result: `OK ...` or `FAIL ...`. Nothing is ever built on the Mac.
#
# Roadrunner client.yaml no longer produces the GitHub Actions client.yml macOS artifact.
# This script needs a new artifact source before it can fetch a build.
#
# Env: OMEGA_MAC (ssh target, default collinrijock@collins-macbook-exowatt-2), OMEGA_REPO,
# OMEGA_BRANCH (default mvp), OMEGA_PR (default 1), OMEGA_WAIT_MIN (default 30),
# OMEGA_DEV_PORT (default 5288).
set -euo pipefail

MAC="${OMEGA_MAC:-collinrijock@collins-macbook-exowatt-2}"
REPO="${OMEGA_REPO:-Exowatt-ExoDyne/omega-star}"
BRANCH="${OMEGA_BRANCH:-mvp}"
PR="${OMEGA_PR:-1}"
WAIT_MIN="${OMEGA_WAIT_MIN:-30}"
DEV_PORT="${OMEGA_DEV_PORT:-5288}"
WORKFLOW=client.yml
ARTIFACT=omega-star-macos-aarch64
JOB=macos-aarch64
POLL=15

ROOT=$(cd "$(dirname "$0")/../.." && pwd) # this checkout, for git
START=$SECONDS
target="" front=0 dev_ui=0 dev_url="" dispatch=0 launch=1 download=0

log() { printf '%s mac-ship: %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
fail() { log "$*"; echo "FAIL $*"; exit 1; }
usage() { sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
elapsed() { local s=$((SECONDS - START)); printf '%dm%02ds' $((s / 60)) $((s % 60)); }

while (($#)); do
  case "$1" in
    --pr) target="pr" ;;
    --front) front=1 ;;
    --dispatch) dispatch=1 ;;
    --no-launch) launch=0 ;;
    --download) download=1 ;;
    --dev-ui)
      dev_ui=1
      if [[ "${2:-}" == http://* ]]; then dev_url="$2"; shift; fi
      ;;
    -h | --help) usage ;;
    *)
      [[ "$1" =~ ^[0-9a-fA-F]{7,40}$ ]] || { echo "mac-ship: unknown argument: $1" >&2; usage; }
      target="$1"
      ;;
  esac
  shift
done

# ---------------------------------------------------------------- on the Mac
# One bash script (macOS ships bash 3.2), run over ssh as `remote <command> [args]`.
REMOTE_LIB=$(cat <<'MAC'
set -euo pipefail
APP="/Applications/Omega Star.app"
BID=com.exowatt.omegastar
DATA="$HOME/Library/Application Support/$BID"
app_pids() { pgrep -f "^$APP/Contents/MacOS/" || true; }

quit_app() {
  [ -z "$(app_pids)" ] && return 0
  # Ask nicely (the session saves on quit); over ssh this may be refused, hence the fallbacks.
  osascript -e "tell application id \"$BID\" to quit" >/dev/null 2>&1 &
  local asker=$!
  for _ in $(seq 1 20); do [ -z "$(app_pids)" ] && break; sleep 0.5; done
  kill "$asker" 2>/dev/null || true
  [ -z "$(app_pids)" ] && return 0
  kill -TERM $(app_pids) 2>/dev/null || true
  for _ in $(seq 1 10); do [ -z "$(app_pids)" ] && return 0; sleep 0.5; done
  kill -KILL $(app_pids) 2>/dev/null || true
  sleep 0.5
}

install_app() { # $1: Omega Star.app.zip (CI) or a .dmg (older runs, releases)
  local src="$1" stage mnt
  stage=$(mktemp -d /tmp/omega-ship.XXXXXX)
  case "$src" in
    *.zip) ditto -x -k "$src" "$stage" ;;
    *.dmg)
      mnt="$stage/mnt"; mkdir "$mnt"
      hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$mnt" "$src" >/dev/null
      ditto "$mnt/Omega Star.app" "$stage/Omega Star.app"
      hdiutil detach "$mnt" -quiet || hdiutil detach "$mnt" -force -quiet || true
      ;;
    *) echo "error=unknown package $src"; exit 3 ;;
  esac
  [ -x "$stage/Omega Star.app/Contents/MacOS/omega-star" ] || { echo "error=no app in $src"; exit 3; }
  quit_app
  rm -rf "$APP.new"
  ditto "$stage/Omega Star.app" "$APP.new"
  rm -rf "$APP"
  mv "$APP.new" "$APP"
  xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true
  rm -rf "$stage" "$(dirname "$src")"
  echo "installed=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$APP/Contents/Info.plist")"
}

launch() { # $1: front|back, $2: dev URL or empty
  quit_app
  local how=(-g --env OMEGA_STAR_BACKGROUND=1)
  [ "$1" = front ] && how=()
  if [ -n "${2:-}" ]; then
    open ${how[@]+"${how[@]}"} -a "$APP" --args --dev-url "$2"
  else
    open ${how[@]+"${how[@]}"} -a "$APP"
  fi
}

check() { # prints key=value lines: pid, windows, mcp, session
  local pid="" n=0 port="" tok
  for _ in $(seq 1 60); do pid=$(app_pids | head -1); [ -n "$pid" ] && break; sleep 0.5; done
  echo "pid=$pid"
  [ -n "$pid" ] || return 0
  for _ in $(seq 1 40); do
    n=$(osascript -l JavaScript -e "ObjC.import('CoreGraphics');
      var l = ObjC.deepUnwrap(ObjC.castRefToObject(\$.CGWindowListCopyWindowInfo(\$.kCGWindowListOptionAll, \$.kCGNullWindowID)));
      l.filter(function (w) { return w.kCGWindowOwnerPID == $pid && w.kCGWindowLayer == 0 && w.kCGWindowBounds.Height > 200; }).length" 2>/dev/null || echo 0)
    [ "$n" -gt 0 ] 2>/dev/null && break
    sleep 0.5
  done
  echo "windows=$n"
  for _ in $(seq 1 30); do
    for p in $(seq 4124 4134); do
      if curl -s --max-time 1 "http://127.0.0.1:$p/health" 2>/dev/null | grep -q '"omega-star"'; then port=$p; break 2; fi
    done
    sleep 0.5
  done
  echo "mcp=$port"
  [ -n "$port" ] || return 0
  tok=$(cat "$DATA/mcp-token" 2>/dev/null || true)
  curl -s --max-time 10 -H "Authorization: Bearer $tok" -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' "http://127.0.0.1:$port/mcp" \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"omega_session","arguments":{}}}' |
    jq -r '.result.content[0].text | fromjson | "session=\(.spaces | length) spaces, \([.spaces[] | (.tabs // []) | length] | add // 0) tabs, active \(.activeSpace)"' 2>/dev/null ||
    echo "session="
}
MAC
)

remote() { # remote <function> [args...]
  local q="" a
  for a in "$@"; do q+=" $(printf '%q' "$a")"; done
  ssh -o ConnectTimeout=10 -o BatchMode=yes "$MAC" bash -s <<<"$REMOTE_LIB
$q"
}

# Launch, check, and print the one-line result.
launch_and_check() { # $1: what was done, $2: dev URL or empty
  local what="$1" url="${2:-}" out pid windows mcp session
  if ((launch == 0)); then
    echo "OK $what · not launched · $(elapsed)"
    return 0
  fi
  log "launching on ${MAC#*@} ($( ((front)) && echo in front || echo in the background))${url:+ with --dev-url $url}"
  remote launch "$( ((front)) && echo front || echo back)" "$url" || fail "$what, but launching it on the Mac failed"
  # The first launch after an install can take ~30-60 s to show its window (sign-in gate, webview
  # warm-up): re-check for up to 90 s before calling it windowless.
  for _ in $(seq 1 6); do
    out=$(remote check) || fail "$what, but checking the app on the Mac failed"
    windows=$(sed -n 's/^windows=//p' <<<"$out")
    [[ "${windows:-0}" -gt 0 ]] 2>/dev/null && break
    sleep 15
  done
  pid=$(sed -n 's/^pid=//p' <<<"$out")
  mcp=$(sed -n 's/^mcp=//p' <<<"$out")
  session=$(sed -n 's/^session=//p' <<<"$out")
  [ -n "$pid" ] || fail "$what, but Omega Star isn't running on the Mac"
  local dev=""
  if [ -n "$url" ]; then
    # The live UI holds Vite's hot-reload WebSocket open: look for it on this end.
    local mac_ip port="${url##*:}"
    port="${port%%/*}"
    mac_ip=$(tailscale ip -4 "${MAC#*@}" 2>/dev/null | head -1 || true)
    dev="live UI not connected (bundled UI? see the badge)"
    for _ in $(seq 1 20); do
      if ss -Htn state established "( sport = :$port )" 2>/dev/null | grep -q "${mac_ip:-100\.}"; then
        dev="live UI connected"
        break
      fi
      sleep 1
    done
  fi
  [[ "${windows:-0}" -gt 0 ]] 2>/dev/null || fail "$what · pid $pid but no window"
  [ -n "$mcp" ] || fail "$what · pid $pid, window up, but no MCP server answered on 4124-4134"
  [ -n "$session" ] || fail "$what · pid $pid, window up, MCP :$mcp, but omega_session didn't answer"
  echo "OK $what · pid $pid · $windows window(s) · MCP :$mcp omega_session: $session${dev:+ · $dev} · $(elapsed)"
}

# ---------------------------------------------------------------- dev UI mode
if ((dev_ui)); then
  if [ -z "$dev_url" ]; then
    ip=$(tailscale ip -4 2>/dev/null | head -1) || true
    [ -n "$ip" ] || fail "no Tailscale IPv4 on this VM; pass the URL: --dev-ui http://<ip>:$DEV_PORT"
    dev_url="http://$ip:$DEV_PORT"
  fi
  code=$(ssh -o ConnectTimeout=10 -o BatchMode=yes "$MAC" "curl -s -o /dev/null -w '%{http_code}' --max-time 5 $(printf '%q' "$dev_url/")" || true)
  [ "$code" = 200 ] || fail "the Mac can't reach the dev server at $dev_url (HTTP ${code:-none}); start it with client/scripts/mac-dev.sh"
  launch_and_check "live UI from $dev_url" "$dev_url"
  exit 0
fi

# ---------------------------------------------------------------- which commit
case "$target" in
  "")
    git -C "$ROOT" fetch -q origin "$BRANCH" 2>/dev/null || true
    sha=$(git -C "$ROOT" rev-parse "origin/$BRANCH") || fail "no origin/$BRANCH here; pass a sha"
    ;;
  pr) sha=$(gh pr view "$PR" -R "$REPO" --json headRefOid -q .headRefOid) || fail "can't read PR #$PR" ;;
  *)
    sha=$(git -C "$ROOT" rev-parse --verify -q "$target^{commit}" 2>/dev/null || true)
    if [ -z "$sha" ]; then
      [[ ${#target} == 40 ]] || fail "$target isn't a commit here; git fetch, or pass all 40 characters"
      sha="$target"
    fi
    ;;
esac
short=${sha:0:9}
log "commit $short ($REPO)"

# ---------------------------------------------------------------- which run
# Runs for the commit, newest first; one whose macOS job already succeeded wins.
find_run() {
  local ids id state
  ids=$(gh run list -R "$REPO" -w "$WORKFLOW" -c "$sha" -L 10 --json databaseId -q '.[].databaseId' 2>/dev/null || true)
  if [ -z "$ids" ] && [ -n "${dispatched_at:-}" ]; then
    # A dispatched run records the branch's head, not $sha: match its title instead.
    ids=$(gh run list -R "$REPO" -w "$WORKFLOW" -e workflow_dispatch -L 10 --json databaseId,displayTitle,createdAt \
      -q ".[] | select(.createdAt >= \"$dispatched_at\" and (.displayTitle | contains(\"$sha\"))) | .databaseId" 2>/dev/null || true)
  fi
  for id in $ids; do
    state=$(job_state "$id")
    [[ "$state" == "completed success" ]] && { echo "$id"; return; }
  done
  for id in $ids; do
    state=$(job_state "$id")
    [[ "$state" != completed* && -n "$state" ]] && { echo "$id"; return; }
  done
  echo "${ids%%[[:space:]]*}"
}
job_state() { # "<status> <conclusion>" of the macOS job, or empty
  gh run view "$1" -R "$REPO" --json jobs -q ".jobs[] | select(.name == \"$JOB\") | \"\(.status) \(.conclusion)\"" 2>/dev/null | head -1
}

deadline=$((SECONDS + WAIT_MIN * 60))
dispatched_at=""
run=""
while :; do
  run=$(find_run)
  [ -n "$run" ] && break
  if ((dispatch)) && [ -z "$dispatched_at" ]; then
    dispatched_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    log "no run for $short yet: dispatching one"
    gh workflow run "$WORKFLOW" -R "$REPO" --ref "$BRANCH" -f ref="$sha" -f platforms=macos >/dev/null ||
      fail "couldn't dispatch $WORKFLOW for $short"
  fi
  ((SECONDS < deadline)) || fail "no $WORKFLOW run for $short after ${WAIT_MIN}m (pushed? or run with --dispatch)"
  log "waiting for a $WORKFLOW run for $short (pushed? --dispatch starts one)"
  sleep "$POLL"
done
log "run $run: https://github.com/$REPO/actions/runs/$run"

# ---------------------------------------------------------------- wait for the macOS job
last=""
while :; do
  info=$(gh run view "$run" -R "$REPO" --json jobs -q ".jobs[] | select(.name == \"$JOB\") |
    [.status, (.conclusion // \"\"), ([.steps[]? | select(.status == \"in_progress\") | .name] | first // \"\"), (.url // \"\")] | @tsv" 2>/dev/null | head -1 || true)
  IFS=$'\t' read -r status conclusion step url <<<"$info"
  if [[ "$status" == completed ]]; then
    [[ "$conclusion" == success ]] || fail "the $JOB job of run $run ended $conclusion: ${url:-https://github.com/$REPO/actions/runs/$run}"
    break
  fi
  now="${status:-queued}${step:+: $step}"
  [[ "$now" != "$last" ]] && log "$JOB $now ($(elapsed))"
  last="$now"
  ((SECONDS < deadline)) || fail "$JOB still $now after ${WAIT_MIN}m"
  sleep "$POLL"
done
log "$JOB done ($(elapsed)); downloading $ARTIFACT"

# ---------------------------------------------------------------- download, copy, install
tmp=$(mktemp -d "${TMPDIR:-/tmp}/mac-ship.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
gh run download "$run" -R "$REPO" -n "$ARTIFACT" -D "$tmp" || fail "couldn't download $ARTIFACT from run $run"
pkg=$(find "$tmp" -name 'Omega Star.app.zip' -print -quit)
[ -n "$pkg" ] || pkg=$(find "$tmp" -name '*.dmg' -print -quit)
[ -n "$pkg" ] || fail "no Omega Star.app.zip or .dmg in $ARTIFACT (run $run)"
built=$(jq -r '.sha // empty' "$tmp/build.json" 2>/dev/null || true)
[ -z "$built" ] || [ "$built" = "$sha" ] || log "note: the artifact says it was built from ${built:0:9}"

if ((download)); then
  out_pkg="$PWD/omega-star-$short.${pkg##*.}"
  cp "$pkg" "$out_pkg"
  echo "OK downloaded $out_pkg (run $run) · $(elapsed)"
  exit 0
fi

dest=$(ssh -o ConnectTimeout=10 -o BatchMode=yes "$MAC" 'mktemp -d /tmp/omega-pkg.XXXXXX') || fail "can't reach $MAC over ssh"
ext="${pkg##*.}"
log "copying $(du -h "$pkg" | cut -f1) to ${MAC#*@}"
scp -q -o ConnectTimeout=10 -o BatchMode=yes "$pkg" "$MAC:$dest/omega-star.$ext" || fail "scp to $MAC failed"
out=$(remote install_app "$dest/omega-star.$ext") || fail "installing on the Mac failed: $out"
version=$(sed -n 's/^installed=//p' <<<"$out")
log "installed Omega Star $version ($short)"

launch_and_check "Omega Star $version ($short, run $run) installed on ${MAC#*@}"
