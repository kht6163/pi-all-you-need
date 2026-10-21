#!/usr/bin/env bash
# QA: every acceptance check against a throwaway PIAYN_HOME (mktemp) and a server on $QA_HOST:$QA_PORT.
#   The whole suite runs once per auth mode (QA_MODES, default "off token"; each mode has its own PIAYN_HOME):
#   off   = the default (no login; `piayn token` is never run; checks Host/Origin/Content-Type/peer rules, bind refusals)
#   token = --auth token (login, cookie, Bearer, lockout, token rotation, login-token masking after a restart)
#   Phase A: stub model (PIAYN_STUB=1): no model calls at all. Auth, SSE, static, tools, sandbox network, masking,
#            spill files, crash/resume, token rotation, rate limits.
#   Phase B: ONE short real-model turn (2 requests) through CLIProxyAPI (first mode only).
# Usage: scripts/qa.sh   (env: PIAYN_QA_PORT [a free port], PIAYN_QA_HOST [this machine's Tailscale IPv4 from `tailscale ip -4`, else 127.0.0.1], QA_HOME, QA_MODES; phase B needs CLIPROXYAPI_API_KEY and
#                         ~/.pi/agent/models.json to import; QA_SKIP_REAL=1 skips it)
set -uo pipefail
cd "$(dirname "$0")/.."
REPO=$PWD
BUN=$(bun -e 'console.log(process.execPath)')   # the real binary: /usr/local/bin/bun is a non-exec'ing shim
QROOT=${QA_HOME:-$(mktemp -d /tmp/piayn-qa-home.XXXXXX)}
QA_MODES=${QA_MODES:-off token}; FIRST_MODE=${QA_MODES%% *}
QH=$QROOT/unit; mkdir -p "$QH"
# Default host: this machine's Tailscale IPv4 (`tailscale ip -4`), else 127.0.0.1.
TS_DEFAULT=$(tailscale ip -4 2>/dev/null | head -n1); TS_DEFAULT=${TS_DEFAULT:-127.0.0.1}
HOST=${PIAYN_QA_HOST:-${QA_HOST:-$TS_DEFAULT}}; TS=${PIAYN_QA_TAILSCALE:-$TS_DEFAULT}
# Port: PIAYN_QA_PORT / QA_PORT / PIAYN_TEST_PORT, else a free port picked on $HOST (no hardcoded default; the unit tests
# in step 1 use the same port via PIAYN_TEST_PORT, one file and one server at a time).
PORT=${PIAYN_QA_PORT:-${QA_PORT:-${PIAYN_TEST_PORT:-$(python3 -c 'import socket,sys; s=socket.socket(socket.AF_INET6 if ":" in sys.argv[1] else socket.AF_INET); s.bind((sys.argv[1], 0)); print(s.getsockname()[1])' "$HOST")}}}
QTAG=$((RANDOM % 9000 + 1000))   # marker sleeps are "sleep 91.$QTAG" so another QA run on the box is never counted
STUB_SECRET="stub-secret-$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
PASS=0; FAIL=0
ok()   { echo "PASS  $*"; PASS=$((PASS+1)); }
bad()  { echo "FAIL  $*"; FAIL=$((FAIL+1)); }
check(){ local name=$1; shift; if "$@" >/dev/null; then ok "$name"; else bad "$name"; fi; }
piayn(){ "$BUN" "$REPO/bin/piayn.ts" "$@" --home "$QH"; }
rtpid(){ cut -d' ' -f1 "$QH/data/piayn.lock" 2>/dev/null; }
urlhost(){ case $1 in *:*) echo "[$1]";; *) echo "$1";; esac; }
start(){ # $1 host, then extra serve args; stub model unless REAL=1; --auth $MODE always
  local h=$1; shift
  if [ "${REAL:-0}" = 1 ]; then
    setsid "$BUN" "$REPO/bin/piayn.ts" serve --home "$QH" --host "$h" --port $PORT --auth "$MODE" "$@" >> "$LOG" 2>&1 < /dev/null &
  else
    PIAYN_STUB=1 PIAYN_STUB_PROVIDERS=1 PIAYN_STUB_SECRET=$STUB_SECRET PIAYN_STUB_TPS=${TPS:-400} setsid "$BUN" "$REPO/bin/piayn.ts" serve --home "$QH" --host "$h" --port $PORT --auth "$MODE" "$@" >> "$LOG" 2>&1 < /dev/null &
  fi
  for _ in $(seq 1 100); do curl -s -o /dev/null "http://$(urlhost "$h"):$PORT/" && return 0; sleep 0.1; done; return 1; }
stop(){ local p; p=$(rtpid); [ -n "$p" ] && kill "$p" 2>/dev/null; for _ in $(seq 1 50); do [ -n "$p" ] && kill -0 "$p" 2>/dev/null || break; sleep 0.1; done; }
code(){ curl -s -o /dev/null -w '%{http_code}' "$@"; }
hdr(){ curl -s -D - -o /dev/null "$@"; }
# 1.8: every state-changing request needs our Origin and Content-Type: application/json (both modes), so api() sends both.
CT='content-type: application/json'
AUTH=(); api(){ curl -s "${AUTH[@]}" -H "$O" -H "$CT" "$@"; }
# There is no default project: every suite adds $QH/workspace as a project first (POST /api/projects; extra curl args,
# e.g. a cookie, before the Bearer exists) and creates every session in it ({projectId}).
PJ=""; ensure_project(){ [ -n "$PJ" ] && return 0; mkdir -p "$QH/workspace"; PJ=$(curl -s "${AUTH[@]}" "$@" -H "$O" -H "$CT" -X POST "$B/api/projects" -d "$(jq -n --arg p "$QH/workspace" '{path:$p}')" | jq -r '.id // .params.id // empty'); [ -n "$PJ" ]; }
pjbody(){ jq -n --arg p "$PJ" '{projectId:$p}'; }
newsess(){ ensure_project; api -X POST "$B/api/sessions" -d "$(pjbody)" | jq -r .id; }
send(){ api -X POST "$B/api/sessions/$1/messages" -d "$(jq -n --arg t "$2" --arg r "${3:-}" '{text:$t} + (if $r == "" then {} else {requestId:$r} end)')" >/dev/null; }
state(){ api "$B/api/sessions/$1/state"; }
wait_idle(){ for _ in $(seq 1 300); do [ "$(state "$1" | jq -r '.busy == false and ((.items|length) > 1)')" = true ] && return 0; sleep 0.2; done; return 1; }
wait_tool_running(){ for _ in $(seq 1 300); do state "$1" | jq -e '.items[]|select(.type=="tool" and .status=="running")' >/dev/null && return 0; sleep 0.1; done; return 1; }
toolout(){ state "$1" | jq -r '[.items[]|select(.type=="tool")]|last|.output'; }

echo "== setup: QA root=$QROOT bun=$BUN port=$PORT host=$HOST modes=[$QA_MODES]"
if ss -ltn | grep -qE "$(echo "$HOST" | sed 's/\./\\./g'):$PORT |\]:$PORT "; then echo "port $HOST:$PORT is busy; stop that server first"; exit 1; fi

echo "== 1. unit tests (home rules, sandbox, network isolation, TOCTOU race, pgid reaper, flock, masking)"
# tests/unit-*.test.ts (split from unit.test.ts in Stage 3.0b): one bun test run, files one after another (never
# --parallel here: they all use the one pinned PIAYN_TEST_PORT; the full suite, `bun run test`, runs files in parallel
# on picked ports, Stage 3.0c).
UNIT_FILES=("$REPO"/tests/unit-*.test.ts)
if PIAYN_TEST_NET=1 PIAYN_TEST_PORT=$PORT setsid "$BUN" test "${UNIT_FILES[@]}" > "$QH/unit.log" 2>&1; then ok "bun test: $(grep -Eo '[0-9]+ pass' "$QH/unit.log"), $(grep -Eo '[0-9]+ fail' "$QH/unit.log")"; else bad "bun test (see $QH/unit.log)"; grep -E "\(fail\)" "$QH/unit.log"; fi
grep -E "^race |^peer check" "$QH/unit.log" | sed 's/^/   /'

T=""; T_OLD=""
suite(){ # one full pass in auth mode $MODE with its own PIAYN_HOME
QH=$QROOT/$MODE; LOG=$QH/qa-run.log; AUTH=(); T=""; T_OLD=""; PJ=""   # init creates QH (700)
echo "################ auth mode: $MODE (PIAYN_HOME=$QH) ################"
piayn init | sed 's/^/   /'
[ "$(stat -c %a "$QH")" = 700 ] && ok "[$MODE] home 700" || bad "[$MODE] home perms"
if [ "$MODE" = token ]; then T=$(piayn token); else check "auth off: no login token was ever created (no data/auth.json)" test ! -e "$QH/data/auth.json"; fi

echo "== 2. startup rules"
r=$("$BUN" "$REPO/bin/piayn.ts" serve --home "$QH" --host 0.0.0.0 --port $PORT --auth $MODE 2>&1); c=$?
check "bind 0.0.0.0 refused with a clear message (exit $c)" bash -c "[ $c -ne 0 ] && echo '$r' | grep -q 'refusing to bind 0.0.0.0'"
if [ "$MODE" = off ]; then
  for hb in "::|binds all interfaces" "172.30.0.2|private LAN" "192.168.1.10|private LAN" "8.8.8.8|public" "100.128.0.1|public" "fd7a:115c:a1e1::1|unique-local" "my-box.example-tailnet.ts.net|a hostname" "fe80::1%lo|zone" " 127.0.0.1|whitespace"; do
    h=${hb%%|*}; why=${hb#*|}
    r=$(PIAYN_STUB=1 "$BUN" "$REPO/bin/piayn.ts" serve --home "$QH" --host "$h" --port $PORT 2>&1); c=$?
    check "auth off (default): bind $h refused, exit $c: $(echo "$r" | grep -o 'refusing to bind [^:]*: [^.]*' | head -1)" bash -c '[ "$1" -ne 0 ] && echo "$2" | grep -q "$3"' _ "$c" "$r" "$why"
  done
else
  r=$(PIAYN_STUB=1 "$BUN" "$REPO/bin/piayn.ts" serve --home "$QH" --host 172.30.0.2 --port $PORT --auth token 2>&1); c=$?
  check "auth token: LAN IP without PIAYN_ALLOW_HOST refused (as in 1.7)" bash -c '[ "$1" -ne 0 ] && echo "$2" | grep -q PIAYN_ALLOW_HOST' _ "$c" "$r"
fi
r=$("$BUN" "$REPO/bin/piayn.ts" serve --home "$QH" --host "$HOST" --port $PORT --auth $MODE --workspace "$HOME" 2>&1); c=$?
check "--workspace removed (no default project): exit 2 with a clear message" bash -c "[ $c -eq 2 ] && echo '$r' | grep -q 'workspace was removed'"
r=$(PIAYN_HOME= "$BUN" "$REPO/bin/piayn.ts" serve --home "" 2>&1); c=$?
check "empty --home: clear error, no stack trace" bash -c "[ $c -ne 0 ] && echo '$r' | grep -q 'non-empty' && ! echo '$r' | grep -q '    at '"
start "$HOST" || { bad "server did not start"; tail "$LOG"; exit 1; }
B=http://$(urlhost "$HOST"):$PORT; O="Origin: $B"
L=$(ss -ltnp | grep ":$PORT ")
check "listener only on $HOST:$PORT" bash -c "ss -ltn | grep ':$PORT ' | awk '{print \$4}' | grep -v '^127.0.0.1:' | grep -qx '$HOST:$PORT' && ! echo '$L' | grep -Eq '(0\.0\.0\.0|\[::\]|\*):$PORT'"
r=$("$BUN" "$REPO/bin/piayn.ts" serve --home "$QH" --host "$HOST" --port $((PORT+7)) --auth $MODE 2>&1); c=$?
check "concurrent second instance refused (exit $c: ${r:0:80})" test $c -eq 3
check "sandbox socket dir 700, proxy socket present" bash -c "[ \$(stat -c %a '$QH/data/run/proxy') = 700 ] && [ -S '$QH/data/run/proxy/proxy.sock' ]"
check "no workspace folder made (no default project), spill dir 700" bash -c "[ ! -e '$QH/workspace' ] && [ \$(stat -c %a '$QH/data/run/spill') = 700 ]"

EV="Host: evil.example:$PORT"
check "foreign Host (DNS rebinding) -> 421 on GET, SSE, POST and static" bash -c '[ "$(curl -s -o /dev/null -w %{http_code} -H "$1" $2/api/sessions) $(curl -s -o /dev/null -m 2 -w %{http_code} -H "$1" $2/api/sessions/1/events) $(curl -s -o /dev/null -w %{http_code} -X POST -H "$1" -H "$3" -H "$4" $2/api/sessions) $(curl -s -o /dev/null -w %{http_code} -H "$1" $2/)" = "421 421 421 421" ]' _ "$EV" "$B" "$O" "$CT"
check "foreign Origin on GET and SSE -> 403" bash -c '[ "$(curl -s -o /dev/null -w %{http_code} -H "Origin: http://evil.example" $1/api/sessions) $(curl -s -o /dev/null -m 2 -w %{http_code} -H "Origin: http://evil.example" $1/api/sessions/1/events)" = "403 403" ]' _ "$B"
if [ "$MODE" = off ]; then
echo "== 3. no login (auth off): UI and API open directly; cross-site and rebinding defenses"
H=$(hdr $B/api/me)
check "GET /api/me without any credential -> 200, auth off, no cookie" bash -c "echo '$H' | head -1 | grep -q ' 200' && ! echo '$H' | grep -qi '^set-cookie' && [ \"\$(curl -s $B/api/me | jq -r .auth)\" = off ]"
check "GET / (chat UI) -> 200, app.js decides from /api/me (no login screen)" bash -c "[ \$(curl -s -o /dev/null -w %{http_code} $B/) = 200 ] && grep -rq --include='*.js' 'me.auth === \"off\"' public/app.js public/app.d"
check "POST /api/sessions without a project -> 400 project_required" test "$(api -X POST "$B/api/sessions" | jq -r .code)" = project_required
ensure_project; check "project added: $QH/workspace (POST /api/projects)" test -n "$PJ"
H=$(hdr -X POST -H "$O" -H "$CT" -d "$(pjbody)" $B/api/sessions)
check "POST /api/sessions with our Origin + JSON + projectId -> 201, no cookie" bash -c 'echo "$1" | head -1 | grep -q " 201" && ! echo "$1" | grep -qi "^set-cookie"' _ "$H"
check "cross-origin POST -> 403" test "$(code -X POST -H 'Origin: http://evil.example' -H "$CT" $B/api/sessions)" = 403
check "POST without Origin (curl, no -H Origin) -> 403" test "$(code -X POST -H "$CT" $B/api/sessions)" = 403
check "POST with Origin: null -> 403" test "$(code -X POST -H 'Origin: null' -H "$CT" $B/api/sessions)" = 403
check "form POST (x-www-form-urlencoded) -> 415; text/plain -> 415; no content-type -> 415" bash -c "[ \"\$(curl -s -o /dev/null -w %{http_code} -X POST -H '$O' -d text=hi $B/api/sessions/1/messages) \$(curl -s -o /dev/null -w %{http_code} -X POST -H '$O' -H 'content-type: text/plain' -d hi $B/api/sessions/1/messages) \$(curl -s -o /dev/null -w %{http_code} -X POST -H '$O' $B/api/sessions)\" = '415 415 415' ]"
check "/api/login and /api/logout -> 404 (login disabled)" bash -c "[ \$(curl -s -o /dev/null -w %{http_code} -X POST -H '$O' -H '$CT' -d '{}' $B/api/login) = 404 ] && [ \$(curl -s -o /dev/null -w %{http_code} -X POST -H '$O' -H '$CT' $B/api/logout) = 404 ]"
codes=""; for i in 1 2 3 4 5 6 7; do codes="$codes $(code -H 'Authorization: Bearer wrong-token' $B/api/sessions)"; done
check "no lockout: 7 bad Bearer headers are ignored ($codes)" test "$codes" = " 200 200 200 200 200 200 200"
if [ "$HOST" = "$TS" ]; then
  LAN=$(ip -4 -o addr show scope global | awk '{print $4}' | cut -d/ -f1 | grep -v '^100\.' | grep -v '^172\.17\.' | head -1)
  [ -n "$LAN" ] && check "peer address check: request sourced from LAN $LAN -> 403; from 127.0.0.1 -> 200" bash -c "[ \$(curl -s -o /dev/null -w %{http_code} --interface $LAN $B/api/me) = 403 ] && [ \$(curl -s -o /dev/null -w %{http_code} --interface 127.0.0.1 $B/api/me) = 200 ]"
fi
check "1.9a: no Host header / empty Host header -> 400 (never 500)" bash -c '[ "$(curl -s -o /dev/null -w %{http_code} -H "Host:" $1/api/me) $(curl -s -o /dev/null -w %{http_code} -H "Host;" $1/api/me) $(curl -s -o /dev/null -w %{http_code} -0 -H "Host:" $1/)" = "400 400 400" ]' _ "$B"
check "server.log names the mode and the allowed Host values" grep -q 'auth off; allowed Host values' "$QH/logs/server.log"
else
echo "== 3. auth (--auth token)"
check "unauth GET /api/sessions -> 401" test "$(code $B/api/sessions)" = 401
check "unauth SSE -> 401" test "$(code -m 2 $B/api/sessions/1/events)" = 401
check "unauth POST /api/sessions (good Origin) -> 401" test "$(code -X POST -H "$O" -H "$CT" $B/api/sessions)" = 401
check "token in query string not accepted -> 401" test "$(code "$B/api/sessions?token=$T")" = 401
check "login from foreign Origin -> 403" test "$(code -X POST -H 'Origin: http://evil.example' -H 'content-type: application/json' -d "{\"token\":\"$T\"}" $B/api/login)" = 403
check "login without Origin -> 403" test "$(code -X POST -H 'content-type: application/json' -d "{\"token\":\"$T\"}" $B/api/login)" = 403
check "foreign Host header (DNS rebinding) -> 421" test "$(code -H "Host: evil.example:$PORT" $B/api/sessions)" = 421
H=$(hdr -X POST -H "$O" -H 'content-type: application/json' -d "{\"token\":\"$T\"}" $B/api/login)
CK=$(echo "$H" | grep -i '^set-cookie:' | sed -E 's/^[Ss]et-[Cc]ookie: ([^;]*);.*/\1/' | tr -d '\r')
SC=$(echo "$H" | grep -i '^set-cookie:' | sed -E 's/piayn_session=[^;]*/piayn_session=***/' | tr -d '\r')
echo "   $SC"
check "cookie HttpOnly + SameSite=Strict" bash -c "echo '$SC' | grep -q HttpOnly && echo '$SC' | grep -q 'SameSite=Strict'"
check "login response Cache-Control: no-store" bash -c "echo '$H' | grep -qi '^cache-control: private, no-store'"
check "cookie GET /api/sessions -> 200" test "$(code -H "Cookie: $CK" $B/api/sessions)" = 200
check "API + 401 responses Cache-Control: no-store" bash -c "curl -s -D - -o /dev/null -H 'Cookie: $CK' $B/api/sessions | grep -qi '^cache-control: private, no-store' && curl -s -D - -o /dev/null $B/api/me | grep -qi '^cache-control: private, no-store'"
check "cookie POST foreign Origin -> 403" test "$(code -X POST -H "Cookie: $CK" -H 'Origin: http://evil.example' $B/api/sessions)" = 403
check "cookie POST without Origin -> 403" test "$(code -X POST -H "Cookie: $CK" $B/api/sessions)" = 403
ensure_project -H "Cookie: $CK" || bad "add the project $QH/workspace (cookie)"
check "cookie POST same Origin -> 201" test "$(code -X POST -H "Cookie: $CK" -H "$O" -H "$CT" -d "$(pjbody)" $B/api/sessions)" = 201
check "Bearer POST without Origin -> 403 (1.8/1.9b: Origin always required, also with a valid Bearer)" test "$(code -X POST -H "Authorization: Bearer $T" -H "$CT" $B/api/sessions)" = 403
check "1.9b: valid Bearer with a foreign Origin -> 403 (GET and POST)" bash -c '[ "$(curl -s -o /dev/null -w %{http_code} -H "Authorization: Bearer $1" -H "Origin: http://evil.example" $2/api/sessions) $(curl -s -o /dev/null -w %{http_code} -X POST -H "Authorization: Bearer $1" -H "Origin: http://evil.example" -H "$3" $2/api/sessions)" = "403 403" ]' _ "$T" "$B" "$CT"
check "cookie form POST (x-www-form-urlencoded) -> 415" test "$(code -X POST -H "Cookie: $CK" -H "$O" -d text=hi $B/api/sessions/1/messages)" = 415
head -c 2000000 /dev/zero | tr '\0' 'a' > "$QH/big.txt"
check "request body > 1 MiB -> 413" test "$(code -X POST -H "Cookie: $CK" -H "$O" -H 'content-type: application/json' --data-binary @"$QH/big.txt" $B/api/sessions/1/messages)" = 413
AUTH=(-H "Authorization: Bearer $T")
fi

echo "== 4. static caching / compression"
HH=$(hdr -H 'Accept-Encoding: gzip' $B/)
ET=$(echo "$HH" | grep -i '^etag:' | cut -d' ' -f2 | tr -d '\r')
JS=$(curl -s $B/ | grep -o '/assets/app\.[0-9a-f]*\.js'); CSS=$(curl -s $B/ | grep -o '/assets/app\.[0-9a-f]*\.css')
check "HTML: no-cache + ETag, not compressed" bash -c "echo '$HH' | grep -qi '^cache-control: no-cache' && [ -n '$ET' ] && ! echo '$HH' | grep -qi '^content-encoding'"
check "HTML revalidation -> 304" test "$(code -H "If-None-Match: $ET" $B/)" = 304
JH=$(hdr -H 'Accept-Encoding: gzip' $B$JS); JET=$(echo "$JH" | grep -i '^etag:' | cut -d' ' -f2 | tr -d '\r')
check "JS ($JS): gzip + Vary + immutable" bash -c "echo '$JH' | grep -qi '^content-encoding: gzip' && echo '$JH' | grep -qi '^vary: accept-encoding' && echo '$JH' | grep -qi 'immutable'"
check "JS revalidation -> 304" test "$(code -H 'Accept-Encoding: gzip' -H "If-None-Match: $JET" $B$JS)" = 304
check "CSS gzip" bash -c "curl -s -D - -o /dev/null -H 'Accept-Encoding: gzip' $B$CSS | grep -qi '^content-encoding: gzip'"
check "favicon: /favicon.ico and /favicon.svg -> 200 image/svg+xml, linked from index.html" bash -c "curl -s -D - -o /dev/null $B/favicon.ico | grep -qi '^content-type: image/svg+xml' && [ \$(curl -s -o /dev/null -w %{http_code} $B/favicon.svg) = 200 ] && curl -s $B/ | grep -q 'rel=\"icon\"'"
check "JS brotli when the client offers br (browsers do so only over https)" bash -c "curl -s -D - -o /dev/null -H 'Accept-Encoding: gzip, deflate, br' $B$JS | grep -qi '^content-encoding: br'"
check "UI JS has no secure-context-only API without fallback (UUID: getRandomValues; clipboard: execCommand copy)" bash -c "! grep -rnE --include='*.js' --exclude-dir=i18n 'crypto\.subtle|serviceWorker|Notification' public && grep -rq --include='*.js' 'getRandomValues' public/app.js public/app.d && { ! grep -rq --include='*.js' 'navigator\.clipboard' public || grep -rq --include='*.js' 'execCommand(\"copy\")' public/app.js public/app.d; }"
CSP_WANT="default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
check "CSP header unchanged on / and on JS assets (self only, no inline script/style)" bash -c "[ \"\$(curl -s -D - -o /dev/null $B/ | grep -i '^content-security-policy:' | cut -d' ' -f2- | tr -d '\r')\" = \"\$1\" ] && [ \"\$(curl -s -D - -o /dev/null $B$JS | grep -i '^content-security-policy:' | cut -d' ' -f2- | tr -d '\r')\" = \"\$1\" ]" _ "$CSP_WANT"
check "index.html: viewport-fit=cover, no external URLs, no inline script/style; every src/href is same-origin" bash -c "H=\$(curl -s $B/); echo \"\$H\" | grep -q 'viewport-fit=cover' && ! echo \"\$H\" | grep -qiE 'https?://|//[a-z0-9.-]+\\.[a-z]' && ! echo \"\$H\" | grep -qiE '<script>|<script [^>]*>[^<]|<style|style=|\son[a-z]+=' && ! echo \"\$H\" | grep -oE '(src|href)=\"[^\"]*\"' | grep -vqE '=\"(/|#)'"
check "every JS/CSS asset linked from index.html is served (hashed, immutable); theme, i18n, lib, app and app.css among them" bash -c 'us=$(curl -s $1/ | grep -oE "/assets/[^\"]+\.(js|css)"); for n in theme i18n lib app; do echo "$us" | grep -qE "^/assets/$n\.[0-9a-f]+\.js$" || exit 1; done; echo "$us" | grep -qE "^/assets/app\.[0-9a-f]+\.css$" || exit 1; for u in $us; do echo "$u" | grep -qE "\.[0-9a-f]{6,}\.(js|css)$" && curl -s -D - -o /dev/null $1$u | grep -qi "^cache-control:.*immutable" || exit 1; done' _ "$B"
check "UI never parses HTML from strings (no innerHTML/outerHTML/insertAdjacentHTML/document.write in any .js under public/: assets, dictionaries, fragments)" bash -c "! grep -rnE --include='*.js' 'innerHTML|outerHTML|insertAdjacentHTML|document\.write' public"
# Stage 2.1 sessions: rename / archive / delete on a throwaway session (the global checks apply to the new routes; the
# 403/415 requests need no credential: Origin and Content-Type are checked before auth)
RS=$(newsess)
check "rename -> list shows the new title (whitespace collapsed)" bash -c '[ "$(curl -s "${@:3}" -X POST -H "$1" -H "$2" -d "{\"title\":\"  qa   rename \"}" $0/api/sessions/'"$RS"'/rename | jq -r .session.title)" = "qa rename" ] && curl -s "${@:3}" $0/api/sessions | jq -e ".sessions[]|select(.id==\"'"$RS"'\" and .title==\"qa rename\")" >/dev/null' "$B" "$O" "$CT" "${AUTH[@]}"
api -X POST -d '{"archived":true}' $B/api/sessions/$RS/archive >/dev/null
check "archive -> hidden from the list, in ?archived=1, /state still 200" bash -c '! curl -s "${@:1}" $0/api/sessions | jq -e ".sessions[]|select(.id==\"'"$RS"'\")" >/dev/null && curl -s "${@:1}" "$0/api/sessions?archived=1" | jq -e ".sessions[]|select(.id==\"'"$RS"'\" and .archived)" >/dev/null && [ "$(curl -s -o /dev/null -w %{http_code} "${@:1}" $0/api/sessions/'"$RS"'/state)" = 200 ]' "$B" "${AUTH[@]}"
check "cross-origin POST /delete -> 403; text/plain /delete -> 415" bash -c "[ \"\$(curl -s -o /dev/null -w %{http_code} -X POST -H 'Origin: http://evil.example' -H '$CT' $B/api/sessions/$RS/delete) \$(curl -s -o /dev/null -w %{http_code} -X POST -H '$O' -H 'content-type: text/plain' $B/api/sessions/$RS/delete)\" = '403 415' ]"
api -X POST $B/api/sessions/$RS/delete >/dev/null
check "delete -> /state 404, listed nowhere" bash -c '[ "$(curl -s -o /dev/null -w %{http_code} "${@:1}" $0/api/sessions/'"$RS"'/state)" = 404 ] && ! curl -s "${@:1}" $0/api/sessions | jq -e ".sessions[]|select(.id==\"'"$RS"'\")" >/dev/null && ! curl -s "${@:1}" "$0/api/sessions?archived=1" | jq -e ".sessions[]|select(.id==\"'"$RS"'\")" >/dev/null' "$B" "${AUTH[@]}"
SID=$(newsess)
SH=$(curl -s -D - -o /dev/null -m 1 -H 'Accept-Encoding: gzip' "${AUTH[@]}" $B/api/sessions/$SID/events; true)
check "SSE: event-stream, not compressed, no-store" bash -c "echo '$SH' | grep -qi 'text/event-stream' && ! echo '$SH' | grep -qi '^content-encoding' && echo '$SH' | grep -qi '^cache-control: private, no-store'"

echo "== 5. stub-model end to end: bash/write/edit/read tools (session $SID)"
send $SID 'STUB_TOOL:write {"path":"notes/a.txt","content":"alpha"}'; wait_idle $SID
check "usage meter: state.usage numbers (stub window 200000, faux usage > 0, cost 0)" bash -c 'echo "$1" | jq -e ".usage.context > 0 and .usage.contextWindow == 200000 and .usage.compactAt == 183616 and .usage.compactBackgroundAt == 150848 and .usage.cost == 0 and .usage.input > 0 and ([.usage[]|type]|unique) == [\"number\"]" >/dev/null' _ "$(state $SID)"
n=1; for msg in 'STUB_TOOL:edit {"path":"notes/a.txt","edits":[{"oldText":"alpha","newText":"beta"}]}' 'STUB_TOOL:read {"path":"notes/a.txt"}' 'STUB_BASH:env | sort; cat ~/.pi/agent/models.json; cat '"$QH"'/models.json; echo PWD=$PWD'; do
  n=$((n+1)); send $SID "$msg"; for _ in $(seq 1 100); do [ "$(state $SID | jq '[.items[]|select(.type=="assistant")]|length')" -ge $n ] && break; sleep 0.1; done
done
state $SID > "$QH/st1.json"
jq -c '.items[] | if .type=="tool" then {name,status,output:(.output|.[0:100])} else {type,text:(.text|.[0:80])} end' "$QH/st1.json" | sed 's/^/   /'
for t in write edit read bash; do check "tool $t done" jq -e "[.items[]|select(.type==\"tool\" and .name==\"$t\" and .status==\"done\")]|length >= 1" "$QH/st1.json"; done
check "file content is beta (edit worked through the sandbox helper)" test "$(cat "$QH/workspace/notes/a.txt")" = beta
check "bash env: allowlist only (no CLIPROXYAPI/PIAYN vars), PWD not masked" bash -c "! grep -q CLIPROXY '$QH/st1.json' && ! grep -q PIAYN_STUB '$QH/st1.json' && grep -q 'PWD=$QH/workspace' '$QH/st1.json'"
check "bash cannot read ~/.pi or PIAYN_HOME models.json" bash -c "! grep -q 'providers' '$QH/st1.json'"
S9=$(newsess); send $S9 'STUB_TOOL:read {"path":"../models.json"}'; wait_idle $S9
check "read tool: ../models.json denied" bash -c "curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$S9/state | jq -e '.items[]|select(.type==\"tool\" and .status==\"error\")' >/dev/null"

echo "== 5a. code mode \"only\": the stub model's script writes, reads and runs bash through the sandbox"
check "code mode -> only (POST /api/settings/codemode)" test "$(api -X POST -d '{"mode":"only"}' $B/api/settings/codemode | jq -r .codeMode)" = only
SC=$(newsess); send $SC 'STUB_TOOLS'; wait_idle $SC
check "only: the model is offered codemode alone" bash -c 'echo "$1" | jq -e "[.items[]|select(.type==\"assistant\")][-1].text == \"tools=codemode codemode=yes\"" >/dev/null' _ "$(state $SC)"
send $SC 'STUB_CODE:await tools.write({path: "cm/a.txt", content: "code-mode-ok"}); const r = await tools.read({path: "cm/a.txt"}); const b = await tools.bash({command: "cat cm/a.txt; echo PWD=$PWD"}); text(r + "|" + b.output.trim() + "|" + b.exitCode);'
for _ in $(seq 1 100); do [ "$(state $SC | jq '[.items[]|select(.type=="assistant")]|length')" -ge 2 ] && break; sleep 0.1; done; wait_idle $SC
state $SC > "$QH/stc.json"
check "codemode card done with 3 ok calls (write, read, bash)" jq -e '[.items[]|select(.type=="tool" and .name=="codemode")][-1] | .status == "done" and ([.calls[]|.name+":"+.status] == ["write:ok","read:ok","bash:ok"])' "$QH/stc.json"
check "script output: written and read back, bash ran in the project root" bash -c 'jq -r "[.items[]|select(.type==\"tool\" and .name==\"codemode\")][-1].output" "$1" | grep -q "code-mode-ok|code-mode-ok" && grep -q "PWD=$2|" "$1"' _ "$QH/stc.json" "$QH/workspace"
check "the file is in the project folder" test "$(cat "$QH/workspace/cm/a.txt")" = code-mode-ok
check "code mode -> off again" test "$(api -X POST -d '{"mode":"off"}' $B/api/settings/codemode | jq -r .codeMode)" = off

echo "== 5b. execution path is not over-masked (code reaches files/commands verbatim; display may differ)"
SR2=$(newsess)
FP=$(printf '%s\n' 'const token = getToken();' 'password = input()' 'headers["Authorization"] = `Bearer ${t}`' 'config.apiKey = loadKey();' \
  'def check(password=default_password):' '  apiKey: process.env.OPENAI_API_KEY,' 'max_tokens = 4096' 'export GITHUB_TOKEN=$GH_TOKEN')
send $SR2 "STUB_TOOL:write $(jq -cn --arg c "$FP" '{path:"fp/code.txt",content:$c}')"; wait_idle $SR2
check "write: all 8 false-positive lines on disk verbatim" bash -c "[ \"\$(cat '$QH/workspace/fp/code.txt')\" = \"\$(printf '%s' \"\$1\")\" ]" _ "$FP"
send $SR2 'STUB_READ_EDIT:fp/code.txt'; for _ in $(seq 1 100); do [ "$(state $SR2 | jq '[.items[]|select(.type=="tool")]|length')" -ge 3 ] && [ "$(state $SR2 | jq -r .busy)" = false ] && break; sleep 0.1; done
check "read then edit of that file succeeds (first line edited)" bash -c "[ \"\$(head -1 '$QH/workspace/fp/code.txt')\" = 'const token = getToken(); // edited' ] && curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$SR2/state | jq -e '[.items[]|select(.type==\"tool\" and .name==\"edit\" and .status==\"done\")]|length==1' >/dev/null"
send $SR2 "STUB_BASH:printf '%s\n' 'const token = getToken();' 'password = input()' 'max_tokens = 4096' > fp/bash.txt; export GITHUB_TOKEN=\$GH_TOKEN; echo \"gh=[\$GITHUB_TOKEN]\""; wait_idle $SR2
check "bash: command ran unaltered (file verbatim, \$GH_TOKEN expanded empty)" bash -c "[ \"\$(cat '$QH/workspace/fp/bash.txt')\" = \"\$(printf '%s\n' 'const token = getToken();' 'password = input()' 'max_tokens = 4096')\" ] && curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$SR2/state | grep -qF 'gh=[]'"
send $SR2 'config.apiKey = loadKey(); def check(password=default_password): apiKey: process.env.OPENAI_API_KEY,'; wait_idle $SR2
check "user input persisted verbatim (SQLite holds the code as typed)" bash -c "grep -qaF 'config.apiKey = loadKey(); def check(password=default_password): apiKey: process.env.OPENAI_API_KEY,' '$QH'/data/piayn.sqlite*"
check "display keeps the code too (no punctuation swallowed)" bash -c "curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$SR2/state | jq -r '.items[]|select(.type==\"user\")|.text' | grep -qxF 'config.apiKey = loadKey(); def check(password=default_password): apiKey: process.env.OPENAI_API_KEY,'"
send $SR2 'fetch(u, { credentials: "same-origin" }); password = hunter2-like-value; Authorization: Bearer abcdefghijklmnopqrstu'; wait_idle $SR2
check "2.0a: display shows key=value text as is (credentials: \"same-origin\", password = ...), Bearer still masked" bash -c "curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$SR2/state | jq -r '.items[]|select(.type==\"user\")|.text' | grep -qxF 'fetch(u, { credentials: \"same-origin\" }); password = hunter2-like-value; Authorization: Bearer [REDACTED]'"

echo "== 5c. pattern look-alikes (sk- CSS/package names, jwt.io JWT, PEM fixture, AKIA…EXAMPLE, ghp_x…) survive byte-for-byte"
SF=$(newsess); FX=$(cat tests/fixtures/pattern-lookalikes.txt); JWT=$(grep '^eyJ' tests/fixtures/pattern-lookalikes.txt)
send $SF "STUB_TOOL:write $(jq -cn --arg c "$FX" '{path:"fx/all.txt",content:$c}')"; wait_idle $SF
check "write: fixture file on disk byte-identical" bash -c "[ \"\$(cat '$QH/workspace/fx/all.txt')\" = \"\$(cat tests/fixtures/pattern-lookalikes.txt)\" ]"
send $SF "STUB_TOOL:write $(jq -cn --arg c "$JWT
second line" '{path:"fx/jwt.txt",content:$c}')"; wait_idle $SF
send $SF 'STUB_READ_EDIT:fx/jwt.txt'; for _ in $(seq 1 100); do [ "$(state $SF | jq '[.items[]|select(.type=="tool")]|length')" -ge 4 ] && [ "$(state $SF | jq -r .busy)" = false ] && break; sleep 0.1; done
check "read -> edit with the JWT line as oldText succeeds" bash -c "[ \"\$(head -1 '$QH/workspace/fx/jwt.txt')\" = '$JWT // edited' ] && curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$SF/state | jq -e '[.items[]|select(.type==\"tool\" and .name==\"edit\" and .status==\"done\")]|length==1' >/dev/null"
send $SF "STUB_BASH:printf '%s\n' '.sk-folding-cube{}' '--sk-spinner-color' 'sk-video-processing' '$JWT' 'AKIAIOSFODNN7EXAMPLE' 'ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' > fx/bash.txt; sha256sum fx/all.txt; cat fx/all.txt"; wait_idle $SF
check "bash: command unaltered (file written from the command line is byte-identical)" bash -c "[ \"\$(cat '$QH/workspace/fx/bash.txt')\" = \"\$(printf '%s\n' '.sk-folding-cube{}' '--sk-spinner-color' 'sk-video-processing' '$JWT' 'AKIAIOSFODNN7EXAMPLE' 'ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')\" ]"
check "bash/read output stored verbatim (SQLite has the JWT and the AKIA example)" bash -c "grep -qaF '$JWT' '$QH'/data/piayn.sqlite* && grep -qaF 'AKIAIOSFODNN7EXAMPLE' '$QH'/data/piayn.sqlite*"
state $SF > "$QH/stf.json"
check "display still hides the vendor-shaped ones (UI state has no JWT/AKIA/ghp_; CSS class names kept)" bash -c "! grep -qF '$JWT' '$QH/stf.json' && ! grep -q 'AKIAIOSFODNN7EXAMPLE' '$QH/stf.json' && ! grep -q 'ghp_xxxxxxxx' '$QH/stf.json' && grep -q 'sk-folding-cube' '$QH/stf.json' && grep -q REDACTED '$QH/stf.json'"
check "1.9: the PEM fixture body is shown as it is (no PEM display masking)" grep -q 'MIIBVAIBADAN' "$QH/stf.json"

echo "== 5c2. QA r3 lookalike-e2e inputs (same lines as /workspace/pi-qa/piayn/r3/lookalike-e2e.sh)"
LW=$QH/workspace/look; mkdir -p "$LW"
printf '%s\n%s\n%s\n' '.sk-folding-cube-animation-wrapper { display: grid; }' 'OPENAI_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' 'GITHUB_TOKEN=ghp_EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE' > "$LW/orig.txt"
cp "$LW/orig.txt" "$LW/edit.css"; printf '%s\n' '.sk-folding-cube-animation-wrapper { display: grid; }' > "$LW/bash.css"
SL=$(newsess)
send $SL "STUB_TOOL:write $(jq -cn --rawfile c "$LW/orig.txt" '{path:"look/w.txt",content:$c}')"; wait_idle $SL
check "r3 write: byte-identical" cmp -s "$LW/orig.txt" "$LW/w.txt"
# GUIDE.md's masking section (since Stage 3.6d the lookalikes live there; the whole GUIDE.md is over the 128 KiB argv cap)
sed -n '/^### Secrets and masking/,/^### Projects and the sandbox/p' GUIDE.md > "$LW/masking-src.md"
send $SL "STUB_TOOL:write $(jq -cn --rawfile c "$LW/masking-src.md" '{path:"look/masking.md",content:$c}')"; wait_idle $SL
check "GUIDE.md masking section (its example keys/JWT/sk- names) written through the write tool byte-identical" bash -c "grep -q 'sk-ant-' '$LW/masking-src.md' && grep -q 'xoxb-' '$LW/masking-src.md' && cmp -s '$LW/masking-src.md' '$LW/masking.md'"
send $SL 'STUB_READ_EDIT:look/edit.css'; for _ in $(seq 1 100); do [ "$(state $SL | jq '[.items[]|select(.type=="tool")]|length')" -ge 3 ] && [ "$(state $SL | jq -r .busy)" = false ] && break; sleep 0.1; done
check "r3 read-edit: applied (first line now ends with // edited)" bash -c "[ \"\$(head -1 '$LW/edit.css')\" = '.sk-folding-cube-animation-wrapper { display: grid; } // edited' ] && [ \"\$(tail -n +2 '$LW/edit.css')\" = \"\$(tail -n +2 '$LW/orig.txt')\" ]"
send $SL "STUB_BASH:grep -c 'sk-folding-cube-animation-wrapper' look/bash.css; echo 'OPENAI_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' > look/b2.env"; wait_idle $SL
check "r3 bash: grep found it (1) and b2.env verbatim" bash -c "[ \"\$(cat '$LW/b2.env')\" = 'OPENAI_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' ] && curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$SL/state | jq -r '[.items[]|select(.type==\"tool\")]|last|.output' | grep -qx 1"

echo "== 5d. tool args with a known secret are refused (not run with [REDACTED]); logged without the value"
SX=$(newsess); mkdir -p "$QH/workspace/sec"; printf 'hello\n' > "$QH/workspace/sec/e.txt"
send $SX 'STUB_SECRET_TOOL:write {"path":"sec/w.txt","content":"x @STUB_SECRET@ y"}'; wait_idle $SX
send $SX 'STUB_SECRET_TOOL:edit {"path":"sec/e.txt","edits":[{"oldText":"hello","newText":"@STUB_SECRET@"}]}'; wait_idle $SX
send $SX 'STUB_SECRET_TOOL:bash {"command":"echo @STUB_SECRET@ > sec/b.txt; touch sec/ran","timeout":10}'; wait_idle $SX
state $SX > "$QH/stx.json"
check "write/edit/bash with the secret: 3 tool errors 'refused: arguments contain a secret value'" test "$(jq '[.items[]|select(.type=="tool" and .status=="error" and (.output|test("refused: arguments contain a secret value")))]|length' "$QH/stx.json")" = 3
check "nothing executed: sec/w.txt absent, sec/e.txt unchanged, bash did not run" bash -c "[ ! -e '$QH/workspace/sec/w.txt' ] && [ \"\$(cat '$QH/workspace/sec/e.txt')\" = hello ] && [ ! -e '$QH/workspace/sec/ran' ] && [ ! -e '$QH/workspace/sec/b.txt' ]"
check "server.log: 3 refusal lines (tool + session + reason), no secret value" bash -c "[ \$(grep -c 'tool call refused: .* in session .*: arguments contain a secret value' '$QH/logs/server.log') -ge 3 ] && ! grep -qF '$STUB_SECRET' '$QH/logs/server.log'"

echo "== 5e. size cap: edit of a 300 MB single-line file fails fast; the server keeps answering"
head -c 314572800 /dev/zero | tr '\0' a > "$QH/workspace/huge.txt"
SH2=$(newsess); MAXLAT=0
t0=$(date +%s.%N); send $SH2 'STUB_TOOL:edit {"path":"huge.txt","edits":[{"oldText":"aaaa","newText":"b"}]}'
for _ in $(seq 1 100); do
  l=$(curl -s -o /dev/null -w '%{time_total}' -H "Authorization: Bearer $T" $B/api/sessions); MAXLAT=$(awk -v a=$MAXLAT -v b=$l 'BEGIN{print (b>a)?b:a}')
  [ "$(state $SH2 | jq -r '.busy == false and ((.items|length) > 1)')" = true ] && break; sleep 0.05
done; t1=$(date +%s.%N); EDT=$(awk -v a=$t0 -v b=$t1 'BEGIN{printf "%.2f", b-a}')
state $SH2 | jq -r '[.items[]|select(.type=="tool")]|last|.output' | head -3 | sed 's/^/   /'
check "edit refused with file_too_large in ${EDT}s (< 5s)" bash -c "curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$SH2/state | jq -e '[.items[]|select(.type==\"tool\" and .status==\"error\" and (.output|test(\"file_too_large\")))]|length==1' >/dev/null && awk -v s=$EDT 'BEGIN{exit !(s < 5)}'"
check "/api/sessions stayed responsive during it (max ${MAXLAT}s < 0.5s)" awk -v s="$MAXLAT" 'BEGIN{exit !(s < 0.5)}'
t0=$(date +%s.%N); send $SH2 'STUB_TOOL:read {"path":"huge.txt"}'; wait_idle $SH2; t1=$(date +%s.%N)
echo "   read tool on the 300 MB file: $(awk -v a=$t0 -v b=$t1 'BEGIN{printf "%.2f", b-a}')s, status $(state $SH2 | jq -r '[.items[]|select(.type=="tool")]|last|.status')"
rm -f "$QH/workspace/huge.txt"

echo "== 5f. thinking guard (stub, thinking on): a dropped signature turns thinking off for the rest of that tool loop"
SK1=$(newsess); send $SK1 'STUB_THINK_SECRET'; wait_idle $SK1; sleep 0.3; wait_idle $SK1
SK2=$(newsess); send $SK2 'STUB_THINK_PLAIN'; wait_idle $SK2; sleep 0.3; wait_idle $SK2
r1=$(state $SK1 | jq -r '[.items[]|select(.type=="assistant")]|last|.text'); r2=$(state $SK2 | jq -r '[.items[]|select(.type=="assistant")]|last|.text')
check "secret in signed thinking -> next request ran with thinking off ($r1)" test "$r1" = "thinking=off"
check "control: signed thinking without secret keeps thinking on ($r2)" test "$r2" = "thinking=high"
check "the thinking secret is not in SQLite" bash -c "! grep -qaF '$STUB_SECRET' '$QH'/data/piayn.sqlite*"

echo "== 5g. thinking level (--thinking / PIAYN_THINKING) and the short-secret startup warning"
stop
SHORT_SECRET="tiny-$QTAG"
STUB_SECRET=$SHORT_SECRET start "$HOST" --thinking medium || bad "start with --thinking medium"
check "/api/me reports thinking medium" bash -c "[ \"\$(curl -s -H 'Authorization: Bearer $T' $B/api/me | jq -r .thinking)\" = medium ]"
STL=$(newsess); send $STL 'STUB_REASONING'; wait_idle $STL
r=$(state $STL | jq -r '[.items[]|select(.type=="assistant")]|last|.text')
check "model request carried reasoning=medium ($r)" test "$r" = "reasoning=medium"
check "short PIAYN_STUB_SECRET: startup warning names it, never the value" bash -c "grep -q 'warning: PIAYN_STUB_SECRET is shorter than 16 characters' '$QH/logs/server.log' && ! grep -qF '$SHORT_SECRET' '$QH/logs/server.log'"
stop
PIAYN_THINKING=low start "$HOST" || bad "start with PIAYN_THINKING=low"
send $STL 'STUB_REASONING'; sleep 0.3; wait_idle $STL
r=$(state $STL | jq -r '[.items[]|select(.type=="assistant")]|last|.text')
check "env PIAYN_THINKING=low applies, existing session switched ($r)" test "$r" = "reasoning=low"
stop
r=$("$BUN" "$REPO/bin/piayn.ts" serve --home "$QH" --host "$HOST" --port $PORT --thinking huge 2>&1); c=$?
check "--thinking huge -> exit 2 with a clear message ($c)" bash -c "[ $c -eq 2 ] && echo '$r' | grep -q 'thinking must be one of off|minimal|low|medium|high|xhigh|max'"
start "$HOST" || bad "restart (default thinking)"
check "default thinking is off" bash -c "[ \"\$(curl -s -H 'Authorization: Bearer $T' $B/api/me | jq -r .thinking)\" = off ]"

echo "== 5i. built-in providers (stub-key, no network): sign-in over HTTP, a session on its model, credentials.json unreadable from tools"
SKEY="qa-stub-key-$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
FL=$(api -X POST "$B/api/providers/stub-key/login" -d '{"type":"api_key"}' | jq -r .flowId)
PR=""; for _ in $(seq 1 50); do PR=$(api "$B/api/providers/login/$FL?after=0" | jq -r '.pending // empty'); [ -n "$PR" ] && break; sleep 0.1; done
api -X POST "$B/api/providers/login/$FL/answer" -d "$(jq -n --arg p "$PR" --arg v "$SKEY" '{promptId:$p,value:$v}')" >/dev/null
FS=""; for _ in $(seq 1 50); do FS=$(api "$B/api/providers/login/$FL?after=0" | jq -r '"\(.state) \(.defaultSet)"'); [ "${FS%% *}" = done ] && break; sleep 0.1; done
check "stub-key sign-in over HTTP: done, first sign-in set the default ($FS)" test "$FS" = "done true"
# back to the stub default for the rest of the suite (every later section drives the stub model)
r=$(api -X POST "$B/api/models/default" -d '{"model":null}' | jq -r '.default.provider')
check "default cleared: the stub model again ($r)" test "$r" = piayn-stub
r=$(api "$B/api/providers" | jq -r '.providers[]|select(.id=="stub-key")|"\(.configured) \(.source)"')
check "stub-key listed as a stored sign-in ($r)" test "$r" = "true stored"
SPV=$(newsess); api -X POST "$B/api/sessions/$SPV/model" -d '{"provider":"stub-key","modelId":"stub-key-model"}' >/dev/null
send $SPV 'hello-provider'; wait_idle $SPV
r=$(state $SPV | jq -r '[.items[]|select(.type=="assistant")]|last|.text')
check "a session on stub-key-model answers through it ($r)" test "$r" = "stub-key reply: hello-provider"
SCR=$(newsess); send $SCR "STUB_BASH:cat '$QH/data/credentials.json' 2>&1; echo cat-done"; wait_idle $SCR
check "bash in the project cannot read data/credentials.json (outside the project folder)" bash -c "s=\$(curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$SCR/state); echo \"\$s\" | grep -q cat-done && ! echo \"\$s\" | grep -q stub-key"
check "the typed stub key is in no log and no response" bash -c "! grep -qF '$SKEY' '$QH/logs/server.log' '$LOG' && ! curl -s -H 'Authorization: Bearer $T' $B/api/providers $B/api/models $B/api/me | grep -qF '$SKEY'"
r=$(api -X POST "$B/api/providers/stub-key/logout" -d '{}' | jq -r .ok)
check "stub-key logout ($r)" test "$r" = true

if [ "$MODE" = token ]; then
echo "== 5h. login token in tool output after a restart, cookie-only (QA r5 token-mask-test steps; counts only, never the token)"
JAR="$QH/r5.jar"
curl -s -c "$JAR" -o /dev/null -X POST -H "$O" -H 'content-type: application/json' -d "{\"token\":\"$T\"}" $B/api/login
stop; start "$HOST" || bad "restart for 5h"   # the new process never sees the plaintext token
TKW="$QH/workspace/tk"; mkdir -p "$TKW"
printf '%s\n' "$T" > "$TKW/tok.txt"; printf 'TOKEN=%s\n' "$T" > "$TKW/env.txt"; printf 'abc%sdef\nxy-%s_z\n' "$T" "$T" > "$TKW/glued.txt"
# R4: a first line longer than the read tool's 50KB limit, cut 20 characters into the token
{ head -c $((51200 - 20)) < <(yes 'x' | tr '\n' ' '); printf '%s tail\nline2\n' "$T"; } > "$TKW/cut.txt"
cc(){ curl -s -b "$JAR" -H "$O" -H "$CT" "$@"; }
STK=$(cc -X POST $B/api/sessions | jq -r .id)
( timeout 40 curl -s -N -b "$JAR" $B/api/sessions/$STK/events > "$QH/sse-tok.txt" ) & SSEP=$!; sleep 0.5
tkrun(){ cc -X POST $B/api/sessions/$STK/messages -d "$(jq -n --arg t "$1" --arg r "tk$RANDOM$RANDOM" '{text:$t,requestId:$r}')" >/dev/null
  for _ in $(seq 1 100); do [ "$(cc $B/api/sessions/$STK/state | jq -r .busy)" = false ] && break; sleep 0.2; done; sleep 0.2; }
tkrun 'STUB_BASH:cat tk/tok.txt'
tkrun 'STUB_TOOL:read {"path":"tk/tok.txt"}'
tkrun 'STUB_BASH:cat tk/env.txt'
tkrun 'STUB_BASH:cat tk/glued.txt'
tkrun 'STUB_BASH:printf "{\"t\":\"%s\"}\n" "$(cat tk/tok.txt)"'
tkrun 'STUB_TOOL:read {"path":"tk/glued.txt"}'
tkrun 'STUB_TOOL:read {"path":"tk/cut.txt"}'
sleep 1; kill $SSEP 2>/dev/null; wait $SSEP 2>/dev/null
cc $B/api/sessions/$STK/state > "$QH/st-tok.json"
check "5h: cookie-only session ran 7 tools (done)" test "$(jq '[.items[]|select(.type=="tool" and .status=="done")]|length' "$QH/st-tok.json")" = 7
check "5h: read cut at 50KB inside the token: the text ends in [CUT-REDACTED] (then the truncation notice)" test "$(jq '[.items[]|select(.type=="tool" and ((.output//"")|test("\\[CUT-REDACTED\\]<harness>\\n\\[warn\\] Line 1 is 50.0KB")))]|length' "$QH/st-tok.json")" = 1
check "5h: read hint continues where the masking began (tail -c +51181: 51201 minus the 20 masked bytes)" bash -c "jq -r '.items[]|select(.type==\"tool\")|.output' '$QH/st-tok.json' | grep -qF 'tail -c +51181 (the last 20 bytes shown were masked as [CUT-REDACTED]'"
check "5h: every tool output shows [REDACTED] (plain, TOKEN=, glued both sides, JSON, read)" test "$(jq '[.items[]|select(.type=="tool" and ((.output//"")|contains("[REDACTED]")))]|length' "$QH/st-tok.json")" = 6
check "5h: glued forms masked in place (abc[REDACTED]def, xy-[REDACTED]_z)" bash -c "jq -r '.items[]|select(.type==\"tool\")|.output' '$QH/st-tok.json' | grep -q 'abc\[REDACTED\]def' && jq -r '.items[]|select(.type==\"tool\")|.output' '$QH/st-tok.json' | grep -q 'xy-\[REDACTED\]_z'"
for f in st-tok.json sse-tok.txt data/piayn.sqlite data/piayn.sqlite-wal data/piayn.sqlite-shm logs/server.log qa-run.log; do
  check "5h: token occurrences in $f = 0" bash -c '[ ! -e "$1" ] || [ "$(grep -caF -- "$2" "$1")" = 0 ]' _ "$QH/$f" "$T"
  check "5h: token 20-char prefix (the read cut) occurrences in $f = 0" bash -c '[ ! -e "$1" ] || [ "$(grep -caF -- "$2" "$1")" = 0 ]' _ "$QH/$f" "${T:0:20}"
done
check "5h: control: glued.txt on disk still holds the token (2 lines)" bash -c '[ "$(grep -cF -- "$2" "$1")" = 2 ]' _ "$TKW/glued.txt" "$T"
rm -rf "$TKW" "$JAR"
fi

echo "== 6. sandbox network from the bash tool (proxy mode)"
SN=$(newsess)
send $SN 'STUB_BASH:for u in https://registry.npmjs.org/left-pad https://example.com/ http://127.0.0.1:2375/version http://127.0.0.1:9228/json http://'"$TS"':8317/ https://localtest.me/ http://localhost/ https://172.30.0.2/ https://100.101.102.103/ https://example.com:8443/; do echo "$u $(curl -s -m 8 -o /dev/null -w %{http_code} $u)"; done; echo "direct $(curl -s -m 3 --noproxy "*" -o /dev/null -w %{http_code} http://127.0.0.1:2375/version)"; echo "denybody [$(curl -s -m 5 http://localhost/)]"; echo "tunnel80 $(curl -s -m 8 -p -o /dev/null -w %{http_code} http://example.com/)"; for u in https://registry.npmjs.org/left-pad http://example.com/ http://127.0.0.1:2375/version http://'"$TS"':8317/ https://localtest.me/; do echo "nodefetch $u $(node -e "fetch(\"$u\").then(r=>console.log(r.status)).catch(()=>console.log(\"fail\"))" 2>&1)"; done'
wait_idle $SN; toolout $SN > "$QH/net.txt"; sed 's/^/   /' "$QH/net.txt"
check "registry.npmjs.org via proxy -> 200" grep -q '^https://registry.npmjs.org/left-pad 200' "$QH/net.txt"
check "example.com via proxy -> 200" grep -q '^https://example.com/ 200' "$QH/net.txt"
check "proxy mode: CONNECT :80 tunnel to example.com -> 200" grep -q '^tunnel80 200' "$QH/net.txt"
for u in http://127.0.0.1:2375/version http://127.0.0.1:9228/json http://$TS:8317/ https://localtest.me/ http://localhost/ https://172.30.0.2/ https://100.101.102.103/ https://example.com:8443/; do
  check "blocked: $u" bash -c "grep -F '$u ' '$QH/net.txt' | grep -Eq ' (403|400|000)\$'"
done
check "direct connection (no proxy) to 127.0.0.1:2375 fails" grep -q '^direct 000' "$QH/net.txt"
check "deny response is generic (no IP or resolution detail)" grep -qx 'denybody \[piayn proxy: destination not allowed\]' "$QH/net.txt"
check "details only in logs/proxy.log (600)" bash -c "grep -q 'deny' '$QH/logs/proxy.log' && grep -q '127.0.0.1' '$QH/logs/proxy.log' && [ \$(stat -c %a '$QH/logs/proxy.log') = 600 ]"
check "node v20 fetch via preload: registry 200" grep -q '^nodefetch https://registry.npmjs.org/left-pad 200$' "$QH/net.txt"
check "node fetch: http://example.com -> 200 (plain forward path)" grep -q '^nodefetch http://example.com/ 200$' "$QH/net.txt"
check "node fetch: 127.0.0.1:2375, $TS:8317 (proxy 403 or fail), localtest.me blocked" bash -c "grep -Eq '^nodefetch http://127.0.0.1:2375/version (fail|403)$' '$QH/net.txt' && grep -Eq '^nodefetch http://$TS:8317/ (fail|403)$' '$QH/net.txt' && grep -q '^nodefetch https://localtest.me/ fail$' '$QH/net.txt'"
check "server.log: proxy denials summarized (target + reason, no resolved IP)" bash -c "grep -q 'sandbox proxy denied .*localtest.me.*: denied address\$' '$QH/logs/server.log' && ! grep 'sandbox proxy denied' '$QH/logs/server.log' | grep -q 'denied address [0-9a-f:.]'"

echo "== 7. masking before persist + spill files"
SM=$(newsess)
send $SM "STUB_SECRET"; wait_idle $SM
send $SM "my secret is $STUB_SECRET ok"; wait_idle $SM
send $SM "STUB_BASH:echo \"out: $STUB_SECRET\"; K=abcdefghijklmn; echo \"OPENAI_API_KEY=sk-proj-\${K}opqrstuvwxyz0123\""; wait_idle $SM
state $SM > "$QH/stm.json"
check "stub secret never in UI state (model text, user input, tool output)" bash -c "! grep -qF '$STUB_SECRET' '$QH/stm.json' && grep -q REDACTED '$QH/stm.json'"
check "fake key pattern masked in the UI (display level)" bash -c "! grep -q 'abcdefghijklmnopqrstuvwxyz0123' '$QH/stm.json' && ! grep -q 'sk-ant-api03-ZZZZ' '$QH/stm.json'"
check "stub secret not in SQLite (db + wal)" bash -c "! grep -qaF '$STUB_SECRET' '$QH'/data/piayn.sqlite*"
check "vendor-shaped fake key kept verbatim in SQLite (storage = execution level, documented tradeoff)" bash -c "grep -qa 'abcdefghijklmnopqrstuvwxyz0123' '$QH'/data/piayn.sqlite*"
BEFORE=$(ls /tmp | grep -c '^pi-output-' || true)
send $SM 'STUB_BASH:seq 1 300000'; wait_idle $SM
check "large output: tail kept (300000 shown)" bash -c "curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$SM/state | grep -q 300000"
check "spill dir empty after the tool finished" test -z "$(ls -A "$QH/data/run/spill")"
check "no new /tmp/pi-output-* spill files" test "$(ls /tmp | grep -c '^pi-output-' || true)" = "$BEFORE"

echo "== 8. SSE lifecycle: leak, logout and token rotation close streams"
SS=$(newsess)
for i in 1 2 3 4 5 6; do curl -s -m 1 "${AUTH[@]}" $B/api/sessions/$SS/events >/dev/null; done
sleep 0.5
check "no SSE streams/hubs left after 6 disconnects" test "$(api $B/api/debug/streams | jq -c .)" = '{"streams":0,"hubs":0}'
if [ "$MODE" = token ]; then
H2=$(hdr -X POST -H "$O" -H 'content-type: application/json' -d "{\"token\":\"$T\"}" $B/api/login)
CK2=$(echo "$H2" | grep -i '^set-cookie:' | sed -E 's/^[Ss]et-[Cc]ookie: ([^;]*);.*/\1/' | tr -d '\r')
curl -sN -m 20 -H "Cookie: $CK2" $B/api/sessions/$SS/events > "$QH/sse-logout.txt" & SP=$!
sleep 0.5; curl -s -X POST -H "Cookie: $CK2" -H "$O" -H "$CT" $B/api/logout >/dev/null
t0=$(date +%s.%N); wait $SP; t1=$(date +%s.%N)
check "logout closes that cookie's SSE stream ($(awk -v a=$t0 -v b=$t1 'BEGIN{printf "%.2f", b-a}')s)" bash -c "grep -q 'event: logout' '$QH/sse-logout.txt' && awk -v a=$t0 -v b=$t1 'BEGIN{exit !(b-a < 2)}'"
curl -sN -m 20 -H "Cookie: $CK" $B/api/sessions/$SS/events > "$QH/sse-rot.txt" & SP=$!
sleep 0.5; T_OLD=$T; T=$(piayn token); AUTH=(-H "Authorization: Bearer $T")
t0=$(date +%s.%N); wait $SP; t1=$(date +%s.%N)
check "piayn token closes open SSE streams immediately ($(awk -v a=$t0 -v b=$t1 'BEGIN{printf "%.2f", b-a}')s)" bash -c "grep -q 'event: logout' '$QH/sse-rot.txt' && awk -v a=$t0 -v b=$t1 'BEGIN{exit !(b-a < 2)}'"
check "after rotation: old cookie -> 401, old bearer -> 401, new bearer -> 200" bash -c "[ \$(curl -s -o /dev/null -w %{http_code} -H 'Cookie: $CK' $B/api/sessions) = 401 ] && [ \$(curl -s -o /dev/null -w %{http_code} -H 'Authorization: Bearer $T_OLD' $B/api/sessions) = 401 ] && [ \$(curl -s -o /dev/null -w %{http_code} -H 'Authorization: Bearer $T' $B/api/sessions) = 200 ]"
fi

echo "== 9. kill -9 mid-tool (with backgrounded grandchildren)"
WS=$QH/workspace
S2=$(newsess); rm -f "$WS/m.txt"
send $S2 'STUB_BASH:echo start >> m.txt; (sleep 91.'"$QTAG"' &) ; setsid nohup sleep 92.'"$QTAG"' >/dev/null 2>&1 & sleep 93.'"$QTAG"' & sleep 6; echo done >> m.txt' crash-tool-1
wait_tool_running $S2 || bad "tool never ran"
sleep 1.5
P=$(rtpid); G=$(pgrep -fxc "sleep 9[1-3]\\.$QTAG")
kill -9 "$P"; sleep 0.5
A=$(pgrep -fxc "sleep 9[1-3]\\.$QTAG"); echo "   killed runtime $P; sandbox sleeps $G -> $A"
check "grandchildren die with the server (sleeps $G -> $A)" test "$A" -eq 0 -a "$G" -ge 3
check "lock file left behind by kill -9" test -s "$QH/data/piayn.lock"
sleep 5
start "$HOST" || bad "restart after kill -9 blocked"
check "restart not blocked by stale lock (flock)" bash -c "grep -q 'took over a stale lock' '$LOG'"
wait_idle $S2; state $S2 > "$QH/st2.json"
jq -c '.items[] | if .type=="tool" then {name,status,output:(.output|.[0:120])} else {type,text:(.text|.[0:80])} end' "$QH/st2.json" | sed 's/^/   /'
check "tool shown as interrupted" jq -e '.items[]|select(.type=="tool" and .status=="interrupted")' "$QH/st2.json"
check "user message present exactly once" test "$(jq '[.items[]|select(.type=="user")]|length' "$QH/st2.json")" = 1
check "tool call not re-executed: start=1 done=0" test "$(grep -c start "$WS/m.txt")-$(grep -c done "$WS/m.txt")" = "1-0"
check "no sandbox sleeps survive restart" test "$(pgrep -fxc "sleep 9[1-3]\\.$QTAG")" -eq 0

echo "== 10. kill -9 mid-answer (streaming, stub at 60 tokens/s)"
stop; TPS=60 start "$HOST" || bad "restart (slow stub)"
S3=$(newsess)
send $S3 'STUB_LONG:400' crash-answer-1
LEN=0; for _ in $(seq 1 300); do LEN=$(state $S3 | jq '[.items[]|select(.type=="assistant" and .live==true)|.text|length]|add // 0'); [ "$LEN" -gt 300 ] && break; sleep 0.05; done
P=$(rtpid); kill -9 "$P"; echo "   killed runtime $P while streaming ($LEN chars shown)"
check "killed during streaming" test "$LEN" -gt 300
start "$HOST" || bad "restart after mid-answer kill"
wait_idle $S3; state $S3 > "$QH/st3.json"
check "user message present exactly once" test "$(jq '[.items[]|select(.type=="user")]|length' "$QH/st3.json")" = 1
check "answer completed after restart (ends with w400)" bash -c "jq -r '[.items[]|select(.type==\"assistant\")]|last|.text' '$QH/st3.json' | grep -q 'w399 w400\$'"
check "interrupted partial kept in transcript (marked aborted)" jq -e '.items[]|select(.type=="note" and (.text|test("cut off")))' "$QH/st3.json"

echo "== 11. reload timings over Tailscale ($TS:$PORT)"
TB=http://$TS:$PORT
first=0; second=0
for u in / $JS $CSS; do
  t1=$(curl -s -o /dev/null -H 'Accept-Encoding: gzip' -w '%{http_code} %{time_total} %{size_download}' $TB$u)
  e=$(curl -s -D - -o /dev/null -H 'Accept-Encoding: gzip' $TB$u | grep -i '^etag:' | cut -d' ' -f2 | tr -d '\r')
  t2=$(curl -s -o /dev/null -H 'Accept-Encoding: gzip' -H "If-None-Match: $e" -w '%{http_code} %{time_total}' $TB$u)
  echo "   $u  first: $t1   reload: $t2"
  second=$(awk -v a="$second" -v b="$(echo $t2 | cut -d' ' -f2)" 'BEGIN{printf "%.4f", a+b}')
  check "reload $u -> 304" test "${t2%% *}" = 304
done
check "reload over Tailscale <= 0.5s (${second}s)" awk -v s="$second" 'BEGIN{exit !(s <= 0.5)}'

echo "== 11b. 2.0b: a session older than the 200-session list is still reachable by id (the UI asks /state; only 404 drops #id)"
OLDS=$(newsess); for _ in $(seq 1 201); do newsess >/dev/null; done
INLIST=$(api "$B/api/sessions" | jq --arg id "$OLDS" '([.sessions[].id]|index($id)) != null, (.sessions|length)' | tr '\n' ' ')
check "2.0b: oldest session ($OLDS) not in the list (200 most recent) yet its state -> 200; an unknown id -> 404" test "$INLIST$(api -o /dev/null -w '%{http_code}' "$B/api/sessions/$OLDS/state") $(api -o /dev/null -w '%{http_code}' "$B/api/sessions/987654321/state")" = "false 200 200 404"
check "2.0b: the UI checks ids outside the list with /state and drops #id only on 404 (served lib.js/app.js)" bash -c "curl -s $B/ | grep -o '/assets/lib\.[0-9a-f]*\.js' | head -1 | xargs -I{} curl -s $B{} | grep -q 'r.status === 404' && curl -s $B/ | grep -o '/assets/app\.[0-9a-f]*\.js' | head -1 | xargs -I{} curl -s $B{} | grep -q 'sessionUsable'"

if [ "$MODE" = token ]; then
echo "== 12. rate limit: 5 failures (login AND Bearer share it) lock the IP out; during lockout even the right token gets 429"
stop; PIAYN_RATE_WINDOW_MS=4000 start "$HOST" || bad "restart (short rate window)"
H3=$(hdr -X POST -H "$O" -H 'content-type: application/json' -d "{\"token\":\"$T\"}" $B/api/login)
CK3=$(echo "$H3" | grep -i '^set-cookie:' | sed -E 's/^[Ss]et-[Cc]ookie: ([^;]*);.*/\1/' | tr -d '\r')
codes=""; for i in 1 2 3 4 5 6; do codes="$codes $(code -H 'Authorization: Bearer wrong-token' $B/api/sessions)"; done
check "Bearer failures: 5x401 then 429 ($codes)" test "$codes" = " 401 401 401 401 401 429"
check "lockout: correct Bearer -> 429 (not compared)" test "$(code -H "Authorization: Bearer $T" $B/api/sessions)" = 429
check "lockout: correct login -> 429" test "$(code -X POST -H "$O" -H 'content-type: application/json' -d "{\"token\":\"$T\"}" $B/api/login)" = 429
check "lockout: existing cookie session still 200" test "$(code -H "Cookie: $CK3" $B/api/sessions)" = 200
sleep 4.3
check "after the window: correct Bearer -> 200, login -> 200" bash -c "[ \$(curl -s -o /dev/null -w %{http_code} -H 'Authorization: Bearer $T' $B/api/sessions) = 200 ] && [ \$(curl -s -o /dev/null -w %{http_code} -X POST -H '$O' -H 'content-type: application/json' -d '{\"token\":\"$T\"}' $B/api/login) = 200 ]"
fi
stop

echo "== 13. --host ::1 and --sandbox-net off"
start ::1 || bad "start on ::1"
if [ "$MODE" = token ]; then
check "::1: login with Origin http://[::1]:$PORT -> 200" test "$(code -X POST -H "Origin: http://[::1]:$PORT" -H 'content-type: application/json' -d "{\"token\":\"$T\"}" "http://[::1]:$PORT/api/login")" = 200
else
check "::1 (auth off): GET /api/me 200; POST with Origin http://[::1]:$PORT 201; Host localhost:$PORT accepted" bash -c "[ \$(curl -s -o /dev/null -w %{http_code} 'http://[::1]:$PORT/api/me') = 200 ] && [ \$(curl -s -o /dev/null -w %{http_code} -X POST -H 'Origin: http://[::1]:$PORT' -H '$CT' 'http://[::1]:$PORT/api/sessions') = 201 ] && [ \$(curl -s -o /dev/null -w %{http_code} -H 'Host: localhost:$PORT' 'http://[::1]:$PORT/api/me') = 200 ]"
fi
stop
start "$HOST" --sandbox-net off || bad "start with --sandbox-net off"
SO=$(newsess); send $SO 'STUB_BASH:echo "proxy=${HTTPS_PROXY:-none} $(curl -s -m 5 -o /dev/null -w %{http_code} https://registry.npmjs.org/)"'; wait_idle $SO
check "network off: no proxy env, registry unreachable" bash -c "curl -s -H 'Authorization: Bearer $T' $B/api/sessions/$SO/state | grep -q 'proxy=none 000'"
check "network off: no proxy socket" test ! -e "$QH/data/run/proxy/proxy.sock"
stop

echo "== 13b. --sandbox-net allowlist (list: registry.npmjs.org, *.example.org, 127.0.0.1, localtest.me)"
printf '%s\n' '# test list' 'registry.npmjs.org' '*.example.org' '127.0.0.1' 'localtest.me' > "$QH/sandbox-allowlist.txt"
start "$HOST" --sandbox-net allowlist || bad "start with --sandbox-net allowlist"
SA=$(newsess); send $SA 'STUB_BASH:for u in https://registry.npmjs.org/left-pad https://example.com/ https://github.com/ http://127.0.0.1:2375/version https://localtest.me/; do echo "$u $(curl -s -m 8 -o /dev/null -w %{http_code} $u)"; done; echo "tunnel80 $(curl -s -m 8 -p -o /dev/null -w %{http_code} http://www.example.org/)"; echo "nodehttp $(node -e "fetch(\"http://www.example.org/\").then(r=>console.log(r.status)).catch(()=>console.log(\"fail\"))" 2>&1)"'; wait_idle $SA
toolout $SA > "$QH/allow.txt"; sed 's/^/   /' "$QH/allow.txt"
check "allowlist: listed registry.npmjs.org -> 200" grep -q '^https://registry.npmjs.org/left-pad 200' "$QH/allow.txt"
check "allowlist: unlisted example.com, github.com blocked" bash -c "grep -Eq '^https://example.com/ (403|000)\$' '$QH/allow.txt' && grep -Eq '^https://github.com/ (403|000)\$' '$QH/allow.txt'"
check "allowlist: listed 127.0.0.1 / localtest.me still blocked by IP rules" bash -c "grep -Eq '^http://127.0.0.1:2375/version (403|000)\$' '$QH/allow.txt' && grep -Eq '^https://localtest.me/ (403|000)\$' '$QH/allow.txt'"
check "allowlist: proxy log names the reason" grep -q 'not in allowlist' "$QH/logs/proxy.log"
check "allowlist: CONNECT :80 to a listed host refused (403/000), reason logged" bash -c "grep -Eq '^tunnel80 (403|000)\$' '$QH/allow.txt' && grep -q 'CONNECT :80 refused in allowlist mode' '$QH/logs/proxy.log'"
check "allowlist: node fetch http:// to a listed host -> 200 (plain forward path)" grep -q '^nodehttp 200' "$QH/allow.txt"
stop

if [ "${QA_SKIP_REAL:-0}" != 1 ] && [ "$MODE" = "$FIRST_MODE" ]; then
  echo "== 14. ONE short real-model turn (CLIProxyAPI)"
  piayn init --import-pi --force | sed 's/^/   /'
  [ "$(stat -c %a "$QH/models.json")" = 600 ] && ok "models.json 600" || bad "models.json perms"
  REAL=1 start "$HOST" || bad "start (real model)"
  SR=$(newsess)
  send $SR 'Use the bash tool once to run: echo piayn-real-ok   Then reply with just the output.'
  wait_idle $SR; state $SR > "$QH/str.json"
  jq -c '.items[] | if .type=="tool" then {name,status,output} else {type,text:(.text|.[0:120])} end' "$QH/str.json" | sed 's/^/   /'
  check "real model: bash tool done with output" jq -e '.items[]|select(.type=="tool" and .status=="done" and (.output|test("piayn-real-ok")))' "$QH/str.json"
  check "real model: answer mentions it" bash -c "jq -r '[.items[]|select(.type==\"assistant\")]|last|.text' '$QH/str.json' | grep -q piayn-real-ok"
  stop
fi

echo "== 15. secret scan (repo incl. .git, QA home, ~/.piayn)"
K=${CLIPROXYAPI_API_KEY:-}
if [ -z "$K" ]; then bad "CLIPROXYAPI_API_KEY not set; cannot scan"; else
  HITS=$(grep -rlaF -e "$K" "$REPO" "$QROOT" "$HOME/.piayn" 2>/dev/null | grep -v "^$REPO/node_modules/" || true)
  check "API key string found nowhere (files: $(echo -n "$HITS" | grep -c . || true))" test -z "$HITS"
fi
if [ "$MODE" = token ]; then
  TK=$(grep -rlaF -e "$T" -e "$T_OLD" "$REPO" "$QH" "$QROOT/unit" 2>/dev/null | grep -v node_modules || true)
  check "login tokens not stored in plaintext / logs" test -z "$TK"
else
  check "auth off: still no data/auth.json / sessions.json after the whole pass" bash -c "[ ! -e '$QH/data/auth.json' ] && [ ! -e '$QH/data/sessions.json' ]"
fi
SK=$(grep -rlaF -e "$STUB_SECRET" "$QH" 2>/dev/null || true)
check "stub secret nowhere in PIAYN_HOME (db, logs)" test -z "$SK"
check "SQLite + auth files 600, data dir 700" bash -c "[ \$(stat -c %a '$QH/data') = 700 ] && for f in '$QH'/data/piayn.sqlite* '$QH/data/auth.json' '$QH/data/sessions.json'; do [ -e \"\$f\" ] || continue; [ \$(stat -c %a \"\$f\") = 600 ] || exit 1; done"

stop
}  # end of suite()

for MODE in $QA_MODES; do
  case $MODE in off|token) suite ;; *) bad "unknown QA mode $MODE" ;; esac
done
stop
ss -ltn | grep -qE "($(echo "$HOST" | sed 's/\./\\./g')|\[::1\]):$PORT " && bad "something of ours still listens on $PORT" || ok "port $PORT free after QA"
echo "== RESULT: $PASS passed, $FAIL failed   (modes: $QA_MODES; QA root $QROOT, one PIAYN_HOME per mode, server log <home>/qa-run.log)"
[ $FAIL -eq 0 ]
