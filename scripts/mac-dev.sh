#!/usr/bin/env bash
# mac-dev.sh: live UI on the test Mac. Runs this checkout's Vite on the VM's Tailscale address in
# the background (`npm run dev:tailnet`, hot reload) and relaunches the installed Omega Star on
# the Mac against it (`mac-ship.sh --dev-ui`). Edit client/app/src and the Mac's window updates in
# about a second; Rust changes still need a build (mac-ship.sh).
#
#   client/scripts/mac-dev.sh            # start (or reuse) the server, relaunch the Mac app on it
#   client/scripts/mac-dev.sh --server   # only the server
#   client/scripts/mac-dev.sh --stop     # stop the server (the Mac app falls back on its next launch)
#   client/scripts/mac-dev.sh --front    # passed on to mac-ship.sh
#
# Env: OMEGA_DEV_PORT (default 5288), OMEGA_DEV_HOST (default `tailscale ip -4`), and mac-ship.sh's.
# The server's log is $TMPDIR/omega-dev-<port>.log. The app keeps the live UI until it is quit;
# its next ordinary launch is the bundled UI again.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
APP_DIR="$ROOT/client/app"
PORT="${OMEGA_DEV_PORT:-5288}"
HOST="${OMEGA_DEV_HOST:-$(tailscale ip -4 2>/dev/null | head -1 || true)}"
RUN_DIR="${TMPDIR:-/tmp}"
LOG="$RUN_DIR/omega-dev-$PORT.log"
PIDFILE="$RUN_DIR/omega-dev-$PORT.pid"
URL="http://$HOST:$PORT"

log() { printf '%s mac-dev: %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
fail() { log "$*"; echo "FAIL $*"; exit 1; }

server_only=0 stop=0 pass=()
for a in "$@"; do
  case "$a" in
    --server) server_only=1 ;;
    --stop) stop=1 ;;
    -h | --help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
    *) pass+=("$a") ;;
  esac
done

[ -n "$HOST" ] || fail "no Tailscale IPv4 on this machine (set OMEGA_DEV_HOST)"

answers() { [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$URL/" || true)" = 200 ]; }
ours() { [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; }

if ((stop)); then
  if ours; then
    pid=$(cat "$PIDFILE")
    kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
    rm -f "$PIDFILE"
    echo "OK stopped the dev server on $URL"
  else
    echo "OK no dev server of ours on $URL"
  fi
  exit 0
fi

if answers; then
  if ours; then log "reusing the dev server on $URL"; else log "something already answers on $URL; using it"; fi
else
  [ -d "$APP_DIR/node_modules" ] || fail "no node_modules in $APP_DIR: run npm ci there first"
  log "starting the dev server on $URL ($APP_DIR, log $LOG)"
  # Its own session and process group (setsid), so --stop can end npm, vite and esbuild together.
  (
    cd "$APP_DIR" || exit 1
    OMEGA_DEV_HOST="$HOST" OMEGA_DEV_PORT="$PORT" setsid nohup npm run dev:tailnet >"$LOG" 2>&1 </dev/null &
    echo $! >"$PIDFILE"
  )
  for _ in $(seq 1 60); do
    answers && break
    ours || fail "the dev server exited; see $LOG: $(tail -3 "$LOG" | tr '\n' ' ')"
    sleep 0.5
  done
  answers || fail "the dev server didn't answer on $URL within 30 s; see $LOG"
fi

if ((server_only)); then
  echo "OK dev server on $URL (log $LOG); point the Mac at it with client/scripts/mac-ship.sh --dev-ui"
  exit 0
fi
exec "$(dirname "$0")/mac-ship.sh" --dev-ui "$URL" ${pass[@]+"${pass[@]}"}
