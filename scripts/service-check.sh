#!/usr/bin/env bash
# Opt-in check of the systemd user service against the real user manager (Stage 6.4p, D350; src/service.ts,
# src/service-cgroup.ts). Never the production service and never ~/.config/systemd/user or a daemon-reload: transient
# units named piayn-test-<id>* (systemd-run), stopped at the end; a throwaway PIAYN_HOME and HOME (mktemp), the stub
# model, 127.0.0.1 and free ports. Run:
#   PIAYN_SERVICE_CHECK=1 scripts/service-check.sh        (about 40 s; without the variable it only says how)
# What it checks, on a transient service with the [Service] settings `piayn service print` writes and its ExecStart:
#  1. the supervisor knows it is the service's main process; a preload makes each server start leave two processes in
#     the cgroup that it does not track (a daemon of its own session, one that ignores SIGTERM);
#  2. a restart from the web UI (POST /api/restart; Stage 6.7e, D363): what the old server left is stopped, then the
#     supervisor asks systemd to restart the whole unit (systemctl --user --no-block restart <its unit>): a new
#     supervisor, not a failure's restart, nothing of the old one left, the address answers again (its time printed);
#  2b. (Stage 6.7d) piayn service status, logs and restart on that unit (PIAYN_SERVICE_UNIT=<its piayn-test-* name>):
#     the CLI's systemctl and journalctl against the real manager, its restart waiting for the address;
#  3. the supervisor killed (kill -9): systemd ends everything in the unit (KillMode=mixed, Stage 6.5l: SIGKILL for what
#     is left once the main process is gone; TimeoutStopSec=5 here) and starts it again (Restart=on-failure, RestartSec:
#     the time printed is what an exit systemd restarts on its own would cost, D363's rejected way);
#  4. a stop: nothing of it is left (the supervisor's reap, then systemd's SIGKILL);
#  5. outside a service (a throwaway scope; INVOCATION_ID and SYSTEMD_EXEC_PID set, as a shell inside some unit has
#     them): a restart leaves the processes alone (the scope's stop ends them);
#  6. a bind address that is not up yet (After=network-online.target orders nothing for a user manager): the start fails
#     with 1 and systemd starts it again.
set -uo pipefail
if [ "${PIAYN_SERVICE_CHECK:-}" != 1 ]; then
  echo "skip: PIAYN_SERVICE_CHECK=1 $0 runs this against your systemd user manager (transient piayn-test-* units only)"
  exit 0
fi
cd "$(dirname "$0")/.."
REPO=$PWD
BUN=$(/usr/local/bin/bun -e 'console.log(process.execPath)' 2>/dev/null || bun -e 'console.log(process.execPath)')
ID=$(date +%s)$$
T=$(mktemp -d /tmp/piayn-service-check.XXXXXX)
TAG=$((RANDOM % 9000 + 1000))$((RANDOM % 9000 + 1000))
LATE=100.64.0.1
PASS=0; FAIL=0
ok()   { echo "PASS  $*"; PASS=$((PASS+1)); }
bad()  { echo "FAIL  $*"; FAIL=$((FAIL+1)); }
check(){ local name=$1; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }
sc()   { timeout 30 systemctl --user "$@"; }
freeport(){ python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
alive(){ [ -e "/proc/$1" ] && ! grep -q '^[0-9]* ([^)]*) Z' "/proc/$1/stat" 2>/dev/null; }
marks(){ pgrep -fxc "sleep 7[12]\\.$TAG" || true; }
UNITS=()
cleanup(){
  for u in "${UNITS[@]}"; do sc stop "$u" >/dev/null 2>&1; sc reset-failed "$u" >/dev/null 2>&1; done
  for p in $(pgrep -fx "sleep 7[12]\\.$TAG"); do kill -9 "$p" 2>/dev/null; done
  rm -rf "$T"
}
trap cleanup EXIT
up(){ for _ in $(seq 1 150); do curl -s -m 1 -o /dev/null "http://127.0.0.1:$1/api/version" && return 0; sleep 0.1; done; return 1; }
listening(){ grep -c "piayn listening" "$1" 2>/dev/null || true; }
waitfor(){ local what=$1 tries=$2; shift 2; for _ in $(seq 1 "$tries"); do eval "$*" && return 0; sleep 0.2; done; echo "   (gave up waiting for $what)"; return 1; }

# the leftovers: every start of the supervised server (not the supervisor, not a helper) leaves two, their pids in $T/pids
cat > "$T/leftover.ts" <<'EOF'
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
if (process.env.PIAYN_SUPERVISED === "1" && process.argv[1]?.endsWith("bin/piayn.ts") && process.argv[2] === "serve") {
  const tag = process.env.CHECK_TAG;
  for (const args of [["sleep", `71.${tag}`], ["sh", "-c", `trap '' TERM; exec sleep 72.${tag}`]]) {
    const p = spawn(args[0], args.slice(1), { detached: true, stdio: "ignore" });
    p.unref();
    appendFileSync(process.env.CHECK_PIDS!, `${p.pid}\n`);
  }
}
EOF
mkdir -p "$T/home"

# the unit's own settings and command line, from `piayn service print` (PATH and the rest of its environment are this
# check's: a fake HOME, the stub model, the preload)
PORT=$(freeport)
PRINT=$("$BUN" "$REPO/bin/piayn.ts" service print --home "$T/piayn" --host 127.0.0.1 --port "$PORT") || { echo "service print failed"; exit 1; }
PROPS=()
while IFS= read -r l; do case $l in KillMode=*|Restart=*|RestartSec=*|RestartPreventExitStatus=*|WorkingDirectory=*|Type=*|StartLimitIntervalSec=*) PROPS+=(-p "$l");; esac; done <<< "$PRINT"
EXEC=$(grep '^ExecStart=' <<< "$PRINT"); EXEC=${EXEC#ExecStart=}
case $EXEC in *[\"\'%\$\\]*) echo "the printed ExecStart has quoting this check does not parse: $EXEC"; exit 1;; esac
read -r -a CMD <<< "$EXEC"
echo "== unit settings from service print: ${PROPS[*]}"
echo "== command: ${CMD[*]}"
run(){ # $1 unit name, then the command; the check's environment (the preload unless NO_LEFTOVERS=1) and log
  local unit=$1; shift
  local pre=(-E BUN_OPTIONS="--preload $T/leftover.ts")
  [ "${NO_LEFTOVERS:-0}" = 1 ] && pre=()
  UNITS+=("$unit.service")
  timeout 30 systemd-run --user --quiet --unit="$unit" "${PROPS[@]}" -p TimeoutStopSec=5 \
    -p "StandardOutput=append:$T/$unit.log" -p "StandardError=append:$T/$unit.log" \
    -E HOME="$T/home" -E PATH=/usr/local/bin:/usr/bin:/bin -E PIAYN_STUB=1 "${pre[@]}" \
    -E CHECK_TAG="$TAG" -E CHECK_PIDS="$T/pids" -- "$@"
}

U=piayn-test-$ID; LOG=$T/$U.log
echo "== 1. a transient service $U.service: serve --supervise"
run "$U" "${CMD[@]}" || { echo "systemd-run failed"; exit 1; }
check "the server answers" up "$PORT"
MAIN=$(sc show -p MainPID --value "$U.service"); CG=$(sc show -p ControlGroup --value "$U.service")
check "the supervisor ($MAIN) is the unit's main process and says it runs as the service" grep -q "\\[supervisor pid $MAIN\\] running as the systemd service $U.service" "$LOG"
mapfile -t P < "$T/pids"
check "the server left two processes in $CG (${P[*]})" bash -c "[ ${#P[@]} -eq 2 ] && grep -qx ${P[0]} /sys/fs/cgroup$CG/cgroup.procs && grep -qx ${P[1]} /sys/fs/cgroup$CG/cgroup.procs"

mainpid(){ sc show -p MainPID --value "$U.service"; }
now_ms(){ echo $(( $(date +%s%N) / 1000000 )); }
echo "== 2. POST /api/restart (Stage 6.7e): the leftovers stopped, then systemd restarts the whole unit"
OLD=$MAIN; T0=$(now_ms)
curl -s -m 5 -X POST -H "Origin: http://127.0.0.1:$PORT" -H 'content-type: application/json' -d '{}' "http://127.0.0.1:$PORT/api/restart" >/dev/null
waitfor "a new main process that answers" 150 '[ "$(mainpid)" != "$OLD" ] && [ "$(mainpid)" != 0 ] && curl -s -m 1 -o /dev/null "http://127.0.0.1:$PORT/api/version"'
FULL_MS=$(( $(now_ms) - T0 )); MAIN=$(mainpid)
echo "   (back in $FULL_MS ms; main process $OLD -> $MAIN)"
check "the first server's two are gone (${P[0]} ${P[1]})" bash -c "! kill -0 ${P[0]} 2>/dev/null && ! kill -0 ${P[1]} 2>/dev/null"
check "the old supervisor stopped them (one needed SIGKILL), then asked systemd to restart the unit" bash -c "grep -A1 'stopped 2 processes the server left in $U.service' '$LOG' | tail -1 | grep -q 'asking systemd to restart $U.service, this supervisor too' && grep -q '(1 after SIGKILL)' '$LOG'"
check "the old supervisor ($OLD) is gone and a new one ($MAIN) says it runs as the service" bash -c "! kill -0 $OLD 2>/dev/null && [ \$(grep -c 'running as the systemd service $U.service' '$LOG') -eq 2 ] && grep -q '\\[supervisor pid $MAIN\\] running as the systemd service' '$LOG'"
NR=$(sc show -p NRestarts --value "$U.service"); RES=$(sc show -p Result --value "$U.service")
check "a restart asked for, not a failure's (NRestarts $NR, Result $RES)" test "$NR-$RES" = "0-success"
check "the server answers again" up "$PORT"

echo "== 2b. piayn service status, logs and restart on it ($U.service: PIAYN_SERVICE_UNIT names it)"
svc(){ PIAYN_SERVICE_UNIT="$U.service" timeout 120 "$BUN" "$REPO/bin/piayn.ts" service "$@"; }
svc status > "$T/status.out" 2>&1; ST=$?
check "status (exit $ST): systemctl's, then the address answers" bash -c "[ $ST -eq 0 ] && grep -q '$U.service' '$T/status.out' && grep -q 'address http://127.0.0.1:$PORT/: answers' '$T/status.out'"
svc logs -n 5 > "$T/logs.out" 2>&1; LG=$?
check "logs -n 5 (exit $LG): journalctl's" test "$LG" -eq 0
OLD=$MAIN; T0=$(now_ms)
svc restart > "$T/restart.out" 2>&1; RS=$?
RESTART_MS=$(( $(now_ms) - T0 )); MAIN=$(mainpid)
check "restart (exit $RS, $RESTART_MS ms): a new main process ($OLD -> $MAIN), waited for the address" bash -c "[ $RS -eq 0 ] && [ '$MAIN' != '$OLD' ] && grep -q 'piayn runs at http://127.0.0.1:$PORT/ ($U.service)' '$T/restart.out'"

echo "== 3. kill -9 of the supervisor: systemd ends the whole unit and starts it again"
waitfor "the last start's two" 50 '[ "$(wc -l < "$T/pids")" -ge 6 ]'
mapfile -t P < <(tail -n 2 "$T/pids")
# (only a pid of this unit's own cgroup: never 0, which would be this script's process group)
case $MAIN in ''|*[!0-9]*|0|1) echo "no main pid ($MAIN)"; exit 1;; esac
grep -qx "0::$CG" "/proc/$MAIN/cgroup" || { echo "pid $MAIN is not in $CG"; exit 1; }
T0=$(now_ms)
kill -9 "$MAIN"
waitfor "another main process that answers" 150 '[ "$(mainpid)" != "$MAIN" ] && [ "$(mainpid)" != 0 ] && curl -s -m 1 -o /dev/null "http://127.0.0.1:$PORT/api/version"'
KILL_MS=$(( $(now_ms) - T0 ))
echo "   (back in $KILL_MS ms)"
check "Restart=on-failure started it again (NRestarts $(sc show -p NRestarts --value "$U.service"))" test "$(sc show -p NRestarts --value "$U.service")" -ge 1
check "the last server's two are gone, the one that ignores SIGTERM too (${P[0]} ${P[1]})" bash -c "! kill -0 ${P[0]} 2>/dev/null && ! kill -0 ${P[1]} 2>/dev/null"
check "the server answers again" up "$PORT"

echo "== 4. systemctl --user stop: nothing left"
sc stop "$U.service"
check "no process of it left (the marker sleeps: $(marks))" test "$(marks)" -eq 0
check "its cgroup is gone" test ! -d "/sys/fs/cgroup$CG"

echo "== 5. outside a service: a scope, INVOCATION_ID set: the supervisor leaves them alone"
S=piayn-test-${ID}s; SLOG=$T/$S.log; SPORT=$(freeport); : > "$T/pids"
UNITS+=("$S.scope")
HOME="$T/home" PATH=/usr/local/bin:/usr/bin:/bin PIAYN_STUB=1 BUN_OPTIONS="--preload $T/leftover.ts" CHECK_TAG=$TAG CHECK_PIDS=$T/pids \
  INVOCATION_ID=0123456789abcdef0123456789abcdef SYSTEMD_EXEC_PID=$$ \
  timeout 60 systemd-run --user --scope --quiet --unit="$S" -p TimeoutStopSec=5 -- \
  "$BUN" "$REPO/bin/piayn.ts" serve --supervise --home "$T/piayn-scope" --host 127.0.0.1 --port "$SPORT" >> "$SLOG" 2>&1 &
check "the server answers" up "$SPORT"
curl -s -m 5 -X POST -H "Origin: http://127.0.0.1:$SPORT" -H 'content-type: application/json' -d '{}' "http://127.0.0.1:$SPORT/api/restart" >/dev/null
waitfor "the second start" 100 '[ "$(listening "$SLOG")" -ge 2 ]'
mapfile -t P < "$T/pids"
check "the first server's two are still there (${P[0]} ${P[1]})" bash -c "kill -0 ${P[0]} && kill -0 ${P[1]}"
check "the supervisor did not take the scope for a service" bash -c "! grep -q 'systemd service' '$SLOG' && ! grep -q 'the server left in' '$SLOG'"
sc stop "$S.scope"
check "the scope's stop ended them all" test "$(marks)" -eq 0

echo "== 6. a bind address that is not up yet: exit 1, started again"
if ip -o addr show 2>/dev/null | grep -q " $LATE/"; then echo "   skip: $LATE is this host's"; else
  L=piayn-test-${ID}l; LLOG=$T/$L.log
  NO_LEFTOVERS=1 run "$L" "$BUN" "$REPO/bin/piayn.ts" serve --supervise --home "$T/piayn-late" --host "$LATE" --port "$(freeport)"
  waitfor "a restart" 100 '[ "$(sc show -p NRestarts --value "$L.service")" -ge 1 ] && [ "$(grep -c "could not listen" "$LLOG")" -ge 2 ]'
  check "it failed to listen, said it could not start, and systemd started it again (NRestarts $(sc show -p NRestarts --value "$L.service"))" bash -c "grep -q 'could not listen on $LATE' '$LLOG' && grep -q 'the server could not start (code 1)' '$LLOG' && [ \$(grep -c 'could not listen' '$LLOG') -ge 2 ]"
  sc stop "$L.service"
fi

echo "== nothing of this check left"
for u in "${UNITS[@]}"; do sc reset-failed "$u" >/dev/null 2>&1; done
check "no piayn-test-$ID unit loaded" bash -c "! timeout 30 systemctl --user list-units --all --no-legend 'piayn-test-$ID*' | grep -q ."
check "no marker process" test "$(marks)" -eq 0

echo "== times back: the web UI's restart (systemd restarts the unit) ${FULL_MS:-?} ms; piayn service restart ${RESTART_MS:-?} ms; a killed supervisor (Restart=on-failure, RestartSec=5) ${KILL_MS:-?} ms"
echo "== $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
