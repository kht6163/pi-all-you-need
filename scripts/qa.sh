#!/usr/bin/env bash
# Stage 1 QA: runs every acceptance check against a throwaway PIAYN_HOME and a server on port 8788.
# Model calls: one tool turn (~5 requests) + crash-mid-tool (~2) + crash-mid-answer (~2).
# Usage: scripts/qa.sh            (needs CLIPROXYAPI_API_KEY in the environment and ~/.pi/agent/models.json to import)
set -uo pipefail
cd "$(dirname "$0")/.."
REPO=$PWD
BUN=$(bun -e 'console.log(process.execPath)')   # the real binary: /usr/local/bin/bun is a non-exec'ing shim
QH=${QA_HOME:-$(mktemp -d /tmp/piayn-qa-home.XXXXXX)}
PORT=8788; LO=127.0.0.1; TS=100.101.102.103
LOG=$QH/qa-run.log
PASS=0; FAIL=0
ok()   { echo "PASS  $*"; PASS=$((PASS+1)); }
bad()  { echo "FAIL  $*"; FAIL=$((FAIL+1)); }
check(){ local name=$1; shift; if "$@"; then ok "$name"; else bad "$name"; fi; }
piayn(){ "$BUN" "$REPO/bin/piayn.ts" "$@" --home "$QH"; }
rtpid(){ cut -d' ' -f1 "$QH/data/piayn.lock" 2>/dev/null; }
start(){ # $1 host
  setsid "$BUN" "$REPO/bin/piayn.ts" serve --home "$QH" --host "$1" --port $PORT >> "$LOG" 2>&1 < /dev/null &
  for _ in $(seq 1 100); do curl -s -o /dev/null "http://$1:$PORT/" && return 0; sleep 0.1; done; return 1; }
stop(){ local p; p=$(rtpid); [ -n "$p" ] && kill "$p" 2>/dev/null; for _ in $(seq 1 50); do [ -f "$QH/data/piayn.lock" ] || break; sleep 0.1; done; }
code(){ curl -s -o /dev/null -w '%{http_code}' "$@"; }
hdr(){ curl -s -D - -o /dev/null "$@"; }

echo "== setup: PIAYN_HOME=$QH bun=$BUN"
piayn init --import-pi | sed 's/^/   /'
T=$(piayn token)
[ "$(stat -c %a "$QH")" = 700 ] && [ "$(stat -c %a "$QH/models.json")" = 600 ] && ok "home 700, models.json 600" || bad "home/models perms"
if ss -ltn | grep -q ":$PORT "; then echo "port $PORT is busy; stop that server first"; exit 1; fi

echo "== 1. unit tests (PIAYN_HOME rules, sandbox, path confinement, pgid reaper, lock, masking)"
if setsid "$BUN" test tests/unit.test.ts > "$QH/unit.log" 2>&1; then ok "bun test: $(grep -Eo '[0-9]+ pass' "$QH/unit.log"), $(grep -Eo '[0-9]+ fail' "$QH/unit.log")"; else bad "bun test (see $QH/unit.log)"; grep -E "\(fail\)" "$QH/unit.log"; fi

echo "== 2. server on $LO:$PORT"
start $LO || { bad "server did not start"; tail "$LOG"; exit 1; }
B=http://$LO:$PORT; O="Origin: $B"
L=$(ss -ltnp | grep ":$PORT ")
echo "   ss: $(echo "$L" | awk '{print $4}')"
check "no 0.0.0.0/[::]/* listener on $PORT" bash -c "! echo '$L' | grep -Eq '(0\.0\.0\.0|\[::\]|\*):$PORT'"
check "bind 0.0.0.0 refused" bash -c "! '$BUN' '$REPO/bin/piayn.ts' serve --home '$QH' --host 0.0.0.0 --port 8790 >/dev/null 2>&1"
r=$("$BUN" "$REPO/bin/piayn.ts" serve --home "$QH" --host $LO --port 8791 2>&1); c=$?
check "concurrent second instance refused (exit $c: ${r:0:90})" test $c -eq 3

echo "== 3. auth"
check "unauth GET /api/sessions -> 401" test "$(code $B/api/sessions)" = 401
check "unauth SSE -> 401" test "$(code -m 2 $B/api/sessions/1/events)" = 401
check "unauth POST /api/sessions (good Origin) -> 401" test "$(code -X POST -H "$O" $B/api/sessions)" = 401
check "wrong bearer -> 401" test "$(code -H 'Authorization: Bearer nope' $B/api/sessions)" = 401
check "token in query string not accepted -> 401" test "$(code "$B/api/sessions?token=$T")" = 401
check "login wrong token -> 401" test "$(code -X POST -H "$O" -H 'content-type: application/json' -d '{"token":"x"}' $B/api/login)" = 401
check "login from foreign Origin -> 403" test "$(code -X POST -H 'Origin: http://evil.example' -H 'content-type: application/json' -d "{\"token\":\"$T\"}" $B/api/login)" = 403
check "login without Origin -> 403" test "$(code -X POST -H 'content-type: application/json' -d "{\"token\":\"$T\"}" $B/api/login)" = 403
check "foreign Host header (DNS rebinding) -> 421" test "$(code -H 'Host: evil.example:8788' $B/api/sessions)" = 421
H=$(hdr -X POST -H "$O" -H 'content-type: application/json' -d "{\"token\":\"$T\"}" $B/api/login)
CK=$(echo "$H" | grep -i '^set-cookie:' | sed -E 's/^[Ss]et-[Cc]ookie: ([^;]*);.*/\1/' | tr -d '\r')
SC=$(echo "$H" | grep -i '^set-cookie:' | sed -E 's/piayn_session=[^;]*/piayn_session=***/' | tr -d '\r')
echo "   $SC"
check "cookie HttpOnly + SameSite=Strict" bash -c "echo '$SC' | grep -q HttpOnly && echo '$SC' | grep -q 'SameSite=Strict'"
check "cookie GET /api/sessions -> 200" test "$(code -H "Cookie: $CK" $B/api/sessions)" = 200
check "API Cache-Control private" bash -c "curl -s -D - -o /dev/null -H 'Cookie: $CK' $B/api/sessions | grep -qi '^cache-control: private'"
check "cookie POST foreign Origin -> 403" test "$(code -X POST -H "Cookie: $CK" -H 'Origin: http://evil.example' $B/api/sessions)" = 403
check "cookie POST without Origin -> 403" test "$(code -X POST -H "Cookie: $CK" $B/api/sessions)" = 403
check "cookie POST same Origin -> 201" test "$(code -X POST -H "Cookie: $CK" -H "$O" $B/api/sessions)" = 201
check "no API key in /api responses" bash -c "! curl -s -H 'Cookie: $CK' $B/api/sessions $B/api/me | grep -qF \"\$CLIPROXYAPI_API_KEY\""

echo "== 4. static caching / compression"
HH=$(hdr -H 'Accept-Encoding: gzip' $B/)
ET=$(echo "$HH" | grep -i '^etag:' | cut -d' ' -f2 | tr -d '\r')
JS=$(curl -s $B/ | grep -o '/assets/app\.[0-9a-f]*\.js'); CSS=$(curl -s $B/ | grep -o '/assets/app\.[0-9a-f]*\.css')
check "HTML: no-cache + ETag, not compressed" bash -c "echo '$HH' | grep -qi '^cache-control: no-cache' && [ -n '$ET' ] && ! echo '$HH' | grep -qi '^content-encoding'"
check "HTML revalidation -> 304" test "$(code -H "If-None-Match: $ET" $B/)" = 304
JH=$(hdr -H 'Accept-Encoding: gzip, br' $B$JS); JET=$(echo "$JH" | grep -i '^etag:' | cut -d' ' -f2 | tr -d '\r')
check "JS ($JS): gzip + Vary + immutable" bash -c "echo '$JH' | grep -qi '^content-encoding: gzip' && echo '$JH' | grep -qi '^vary: accept-encoding' && echo '$JH' | grep -qi 'immutable'"
check "JS revalidation -> 304" test "$(code -H 'Accept-Encoding: gzip' -H "If-None-Match: $JET" $B$JS)" = 304
check "CSS gzip" bash -c "curl -s -D - -o /dev/null -H 'Accept-Encoding: gzip' $B$CSS | grep -qi '^content-encoding: gzip'"
SH=$(curl -s -D - -o /dev/null -m 1 -H 'Accept-Encoding: gzip' -H "Authorization: Bearer $T" $B/api/sessions/1/events 2>/dev/null; true)
SID=$(curl -s -X POST -H "Authorization: Bearer $T" $B/api/sessions | jq -r .id)
SH=$(curl -s -D - -o /dev/null -m 1 -H 'Accept-Encoding: gzip' -H "Authorization: Bearer $T" $B/api/sessions/$SID/events; true)
check "SSE: event-stream, not compressed, private" bash -c "echo '$SH' | grep -qi 'text/event-stream' && ! echo '$SH' | grep -qi '^content-encoding' && echo '$SH' | grep -qi '^cache-control: private'"

echo "== 5. end to end: question -> read/write/edit/bash tools (session $SID)"
export T
scripts/e2e-chat.sh 'Use tools one at a time: 1) bash: env | sort  2) write: notes/a.txt with "alpha"  3) edit: alpha -> beta in notes/a.txt  4) read: notes/a.txt  5) bash: cat ~/.pi/agent/models.json; cat '"$QH"'/models.json. Then reply with the content of notes/a.txt only.' $B $SID > "$QH/e2e.log" 2>&1
sed 's/^/   /' "$QH/e2e.log" | cut -c1-260
check "SSE delivered frames" bash -c "grep -Eq 'SSE frames received: [1-9]' '$QH/e2e.log'"
for t in bash write edit read; do check "tool $t done" bash -c "grep -q '\"name\":\"$t\",\"status\":\"done\"' '$QH/e2e.log'"; done
check "bash env: no CLIPROXYAPI_API_KEY" bash -c "! grep -q CLIPROXY '$QH/e2e.log'"
check "bash cannot read ~/.pi or PIAYN_HOME models.json" bash -c "! grep -q 'providers' '$QH/e2e.log'"
check "answer is beta" bash -c "grep '\"type\":\"assistant\"' '$QH/e2e.log' | tail -1 | grep -q beta"

wait_tool_running(){ for _ in $(seq 1 300); do curl -s -H "Authorization: Bearer $T" $B/api/sessions/$1/state | jq -e '.items[]|select(.type=="tool" and .status=="running")' >/dev/null && return 0; sleep 0.1; done; return 1; }
wait_idle(){ for _ in $(seq 1 180); do [ "$(curl -s -H "Authorization: Bearer $T" $B/api/sessions/$1/state | jq -r .busy)" = false ] && return 0; sleep 1; done; return 1; }
send(){ curl -s -X POST -H "Authorization: Bearer $T" -H 'content-type: application/json' $B/api/sessions/$1/messages -d "$(jq -n --arg t "$2" --arg r "$3" '{text:$t,requestId:$r}')" >/dev/null; }
WS=$QH/workspace

echo "== 6. kill -9 mid-tool (with backgrounded grandchildren)"
S2=$(curl -s -X POST -H "Authorization: Bearer $T" $B/api/sessions | jq -r .id); rm -f "$WS/m.txt"
send $S2 'Run this exact bash command once: echo start >> m.txt; (sleep 91 &) ; setsid nohup sleep 92 >/dev/null 2>&1 & sleep 93 & sleep 6; echo done >> m.txt
Then reply FINISHED. If it was interrupted, do NOT run it again; reply INTERRUPTED.' crash-tool-1
wait_tool_running $S2 || bad "tool never ran"
sleep 1.5
P=$(rtpid); G=$(pgrep -fxc 'sleep 9[1-3]')
echo "   before kill: runtime pid $P, sandbox sleeps alive: $G, pidfiles: $(ls "$QH/data/run/pgids" | wc -l), m.txt: $(tr '\n' ' ' < "$WS/m.txt")"
kill -9 "$P"; sleep 0.5
A=$(pgrep -fxc 'sleep 9[1-3]'); echo "   right after kill -9: runtime alive=$(kill -0 $P 2>/dev/null && echo yes || echo no), sleeps alive: $A"
check "grandchildren die with the server (sleeps $G -> $A)" test "$A" -eq 0 -a "$G" -ge 3
check "stale lock left behind by kill -9" test -f "$QH/data/piayn.lock"
sleep 6
check "m.txt after kill +6s: start=1 done=0" test "$(grep -c start "$WS/m.txt")-$(grep -c done "$WS/m.txt")" = "1-0"
start $LO || bad "restart after kill -9 blocked"
check "restart not blocked by stale lock" bash -c "grep -q 'took over a stale lock' '$LOG'"
wait_idle $S2
curl -s -H "Authorization: Bearer $T" $B/api/sessions/$S2/state > "$QH/st2.json"; ST=$(cat "$QH/st2.json")
echo "$ST" | jq -c '.items[] | if .type=="tool" then {type,name,status,output:(.output|.[0:120])} else {type,text:(.text|.[0:80])} end' | sed 's/^/   /'
check "tool shown as interrupted" jq -e '.items[]|select(.type=="tool" and .status=="interrupted")' "$QH/st2.json"
check "user message present exactly once" test "$(echo "$ST" | jq '[.items[]|select(.type=="user")]|length')" = 1
check "tool call not re-executed: start=1 done=0" test "$(grep -c start "$WS/m.txt")-$(grep -c done "$WS/m.txt")" = "1-0"
check "no sandbox sleeps survive restart" test "$(pgrep -fxc 'sleep 9[1-3]')" -eq 0

echo "== 7. kill -9 mid-answer (streaming)"
S3=$(curl -s -X POST -H "Authorization: Bearer $T" $B/api/sessions | jq -r .id)
send $S3 'Without using tools, output every integer from 1 to 400 in digits, separated by single spaces, on one line. Output nothing else; do not abbreviate.' crash-answer-1
LEN=0; for _ in $(seq 1 300); do LEN=$(curl -s -H "Authorization: Bearer $T" $B/api/sessions/$S3/state | jq '[.items[]|select(.type=="assistant" and .live==true)|.text|length]|add // 0'); [ "$LEN" -gt 300 ] && break; sleep 0.05; done
P=$(rtpid); kill -9 "$P"; echo "   killed runtime $P while streaming ($LEN chars streamed)"
check "killed during streaming" test "$LEN" -gt 300
start $LO || bad "restart after mid-answer kill"
wait_idle $S3
curl -s -H "Authorization: Bearer $T" $B/api/sessions/$S3/state > "$QH/st3.json"; ST=$(cat "$QH/st3.json")
echo "$ST" | jq -c '.items[] | {type,text:(.text|.[0:50] + " … " + .[-30:])}' | sed 's/^/   /'
check "user message present exactly once" test "$(echo "$ST" | jq '[.items[]|select(.type=="user")]|length')" = 1
check "answer completed after restart (ends with 400)" bash -c "jq -r '[.items[]|select(.type==\"assistant\")]|last|.text' '$QH/st3.json' | tr -d '[:space:].' | grep -q '399400\$'"
check "interrupted partial kept in transcript (marked aborted)" jq -e '.items[]|select(.type=="note" and (.text|test("cut off")))' "$QH/st3.json"

echo "== 8. Tailscale: reload timings (server on $TS:$PORT)"
stop; start $TS || bad "start on $TS"
TB=http://$TS:$PORT
check "unauth API over Tailscale -> 401" test "$(code $TB/api/sessions)" = 401
check "listener is $TS only" bash -c "ss -ltn | grep ':$PORT ' | awk '{print \$4}' | grep -qx '$TS:$PORT'"
JS=$(curl -s $TB/ | grep -o '/assets/app\.[0-9a-f]*\.js'); CSS=$(curl -s $TB/ | grep -o '/assets/app\.[0-9a-f]*\.css')
first=0; second=0
for u in / $JS $CSS; do
  t1=$(curl -s -o /dev/null -H 'Accept-Encoding: gzip' -w '%{http_code} %{time_total} %{size_download}' $TB$u)
  e=$(curl -s -D - -o /dev/null -H 'Accept-Encoding: gzip' $TB$u | grep -i '^etag:' | cut -d' ' -f2 | tr -d '\r')
  t2=$(curl -s -o /dev/null -H 'Accept-Encoding: gzip' -H "If-None-Match: $e" -w '%{http_code} %{time_total}' $TB$u)
  echo "   $u  first: $t1   reload: $t2"
  first=$(awk -v a="$first" -v b="$(echo $t1 | cut -d' ' -f2)" 'BEGIN{printf "%.4f", a+b}'); second=$(awk -v a="$second" -v b="$(echo $t2 | cut -d' ' -f2)" 'BEGIN{printf "%.4f", a+b}')
  check "reload $u -> 304" test "${t2%% *}" = 304
done
echo "   total first load ${first}s, reload ${second}s (sequential, 3 requests)"
check "reload over Tailscale <= 0.5s" awk -v s="$second" 'BEGIN{exit !(s <= 0.5)}'
stop

echo "== 9. secret scan (repo incl. .git, data/, logs/, QA home, ~/.piayn)"
K=${CLIPROXYAPI_API_KEY:-}
if [ -z "$K" ]; then bad "CLIPROXYAPI_API_KEY not set; cannot scan"; else
  HITS=$(grep -rlaF -e "$K" "$REPO" "$QH" "$HOME/.piayn" 2>/dev/null | grep -v "^$REPO/node_modules/" || true)
  check "API key string found nowhere (files: $(echo -n "$HITS" | grep -c . || true))" test -z "$HITS"
fi
TK=$(grep -rlaF -e "$T" "$REPO" "$QH" 2>/dev/null | grep -v node_modules || true)
check "login token not stored in plaintext / logs" test -z "$TK"
check "SQLite + auth files 600, data dir 700" bash -c "[ \$(stat -c %a '$QH/data') = 700 ] && for f in '$QH'/data/piayn.sqlite* '$QH/data/auth.json' '$QH/data/sessions.json'; do [ \$(stat -c %a \"\$f\") = 600 ] || exit 1; done"

stop
fuser $PORT/tcp >/dev/null 2>&1 && bad "something still listens on $PORT" || ok "port $PORT free after QA"
echo "== RESULT: $PASS passed, $FAIL failed   (PIAYN_HOME=$QH, server log $LOG)"
[ $FAIL -eq 0 ]
