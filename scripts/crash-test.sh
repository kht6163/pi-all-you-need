#!/usr/bin/env bash
# (c) crash test driver: start a run, kill -9 the Bun runtime while the bash tool is sleeping, restart, verify.
#   KILL_MODE=proc  (default) kill -9 only the Bun runtime process; its bash child is orphaned
#   KILL_MODE=tree  kill -9 the Bun runtime and all its descendants (like a container/VM dying)
# Note: /usr/local/bin/bun is a pnpm /bin/sh shim that does NOT exec, so we kill the pid the script reports itself.
set -euo pipefail
cd "$(dirname "$0")/.."
KILL_MODE=${KILL_MODE:-proc}
mkdir -p logs scratch && chmod 700 logs scratch
rm -f data/smoke-crash.sqlite* scratch/marker.txt
count() { if [ -f scratch/marker.txt ]; then grep -c "$1" scratch/marker.txt || true; else echo 0; fi; }
show() { echo "marker $1: start=$(count start) done=$(count done) | $(tr '\n' ' ' < scratch/marker.txt 2>/dev/null)"; }
descendants() { local c; for c in $(pgrep -P "$1" || true); do echo "$c"; descendants "$c"; done; }

bun scripts/smoke.ts crash-start > logs/crash-start.log 2>&1 &
SHIM=$!
for _ in $(seq 1 300); do grep -q TOOL_RUNNING logs/crash-start.log && break; sleep 0.1; done
RT=$(grep -m1 -o 'pid [0-9]*' logs/crash-start.log | awk '{print $2}')
sleep 1.5   # well inside `sleep 5`
echo "KILL_MODE=$KILL_MODE shim=$SHIM runtime=$RT"
echo "runtime descendants before kill: $(descendants "$RT" | xargs -r ps -o pid=,cmd= -p | tr '\n' ';')"
show "before kill"
if [ "$KILL_MODE" = tree ]; then kill -9 "$RT" $(descendants "$RT") 2>/dev/null || true; else kill -9 "$RT"; fi
wait "$SHIM" 2>/dev/null || true
echo "kill -9 at $(date '+%T %Z'); runtime alive? $(kill -0 "$RT" 2>/dev/null && echo yes || echo no)"
cat logs/crash-start.log
echo "leftover 'sleep 5' processes: $(pgrep -af 'sleep 5' | grep -v pgrep | tr '\n' ';' || true)"
sleep 5   # let an orphaned `sleep 5 && echo done` finish, so any double run would be visible
show "after kill (+5s)"

echo "--- restart ---"
bun scripts/smoke.ts crash-resume 2>&1 | tee logs/crash-resume.log
show "after resume"
