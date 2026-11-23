#!/usr/bin/env bash
# docs/editor gate, usage gate.sh [sha] [runs]: clean detached checkout, tsc, the docs suite <runs> times (+ the five
# slowest tests), size, CC <= 10, comments. Every step's exit code counts; the log is reports/…/threads/logs/docs-editor-gate-<sha>.log.
set -uo pipefail
WT=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
SHA=$(git -C "$WT" rev-parse --short "${1:-HEAD}")
RUNS=${2:-3}
VERIFY=${GATE_CHECKOUT:-/tmp/os-docs-editor-verify}
LOG=/home/farce/exowatt/reports/2026-11-13-omegastar-docs/threads/logs/docs-editor-gate-$SHA.log
export GIT_TERMINAL_PROMPT=0 CI=1
: > "$LOG"
FAILED=0

step() {
  echo "== $(date -u +%H:%M:%SZ) $*" >> "$LOG"
  "$@" >> "$LOG" 2>&1
  local rc=$?
  echo "== exit $rc" >> "$LOG"
  [ "$rc" -eq 0 ] || FAILED=1
}

checkout() {
  git -C "$VERIFY" checkout -q -- . && git -C "$VERIFY" clean -fdq -e node_modules && git -C "$VERIFY" checkout -q --detach "$SHA"
}

deps() {
  local want; want=$(sha256sum package-lock.json | cut -c1-64)
  [ "$(cat node_modules/.gate-lock 2>/dev/null)" = "$want" ] && return 0
  timeout 1200 npm ci --no-audit --no-fund && echo "$want" > node_modules/.gate-lock
}

step checkout
[ "$FAILED" -eq 0 ] || { echo "GATE FAIL $SHA (checkout)" | tee -a "$LOG"; exit 1; }
cd "$VERIFY/app" || exit 1
step deps
step timeout 900 npx tsc --noEmit
REPORTS=()
export OS_TEARDOWN_LOG="/tmp/os-docs-editor-gate-$SHA-teardown.txt"
rm -f "$OS_TEARDOWN_LOG"
# Files holding a 100,000-cell table take 2.5-3.8 GB a worker: their own lane, one worker, after the rest.
HEAVY=() EXCL=()
for f in src/docs/editor/impl/bigTable.test.tsx src/docs/editor/impl/features/tables/cap.test.tsx src/docs/editor/static/tableCells.test.tsx src/docs/editor/impl/features/tables/noMap.test.tsx src/docs/editor/impl/features/tables/noMap.many.test.tsx src/docs/editor/impl/features/tables/pageRows.test.tsx; do
  [ -f "$f" ] && HEAVY+=("$f") && EXCL+=(--exclude "$f")
done
for i in $(seq 1 "$RUNS"); do
  REPORTS+=("/tmp/os-docs-editor-gate-$SHA-$i.json")
  step timeout 1200 npx vitest run src/docs "${EXCL[@]}" --maxWorkers=4 --reporter=default --reporter=json --outputFile.json="${REPORTS[-1]}"
  [ "${#HEAVY[@]}" -eq 0 ] && continue
  REPORTS+=("/tmp/os-docs-editor-gate-$SHA-$i-heavy.json")
  step timeout 1200 npx vitest run "${HEAVY[@]}" --maxWorkers=1 --reporter=default --reporter=json --outputFile.json="${REPORTS[-1]}"
done
# Every test file ends with the teardown check (testing/setup.ts); it has no skip list, only the test-only path rule.
echo "== teardown check: $(grep -c 'teardown check: 0 live' "$OS_TEARDOWN_LOG" 2>/dev/null || echo 0) file reports over $RUNS runs (test files: $(find src/docs -name '*.test.ts*' | wc -l), heavy lane: ${#HEAVY[@]}); skip list: none; path rule: $(grep -o 'const OURS = .*' src/docs/editor/testing/timers.ts 2>/dev/null || echo 'predates the check')" >> "$LOG"
# A re-run of an older sha checks what that sha shipped: a tool it predates is skipped, and the log says so.
if [ -f src/docs/editor/dev/slowest.mjs ]; then step node src/docs/editor/dev/slowest.mjs "${REPORTS[@]}"; else echo "== skipped slowest.mjs (not in $SHA)" >> "$LOG"; fi
step timeout 900 node src/docs/editor/dev/size.mjs
if [ -f src/docs/editor/dev/cc.mjs ]; then step timeout 120 node src/docs/editor/dev/cc.mjs; else echo "== skipped cc.mjs (not in $SHA)" >> "$LOG"; fi
if [ -x "$VERIFY/scripts/check_comments.sh" ]; then step timeout 60 "$VERIFY/scripts/check_comments.sh" "$VERIFY/app/src/docs"; else echo "== skipped check_comments.sh (in omega-star-core, not here)" >> "$LOG"; fi
if [ "$FAILED" -eq 0 ]; then echo "GATE PASS $SHA ($RUNS suite runs) $LOG" | tee -a "$LOG"; else echo "GATE FAIL $SHA $LOG" | tee -a "$LOG"; fi
exit "$FAILED"
