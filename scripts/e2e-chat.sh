#!/usr/bin/env bash
# Drive one chat turn over HTTP: create session, attach SSE, send a message, wait until idle, print summary.
# Usage: T=<token> [P=<project id>] scripts/e2e-chat.sh "<message>" [base-url] [session-id]
# A new session needs a project (there is no default project): P, else the first usable project of GET /api/projects.
set -euo pipefail
B=${2:-http://127.0.0.1:8788}
H=(-H "Authorization: Bearer $T" -H "content-type: application/json")
if [ -z "${3:-}" ]; then
  P=${P:-$(curl -s "${H[@]}" "$B/api/projects" | jq -r '[.projects[]|select(.available)][0].id // empty')}
  [ -n "$P" ] || { echo "no project: add one in the web UI (or set P=<project id>)" >&2; exit 1; }
fi
SID=${3:-$(curl -s "${H[@]}" -X POST "$B/api/sessions" -d "$(jq -n --arg p "$P" '{projectId:$p}')" | jq -r .id)}
echo "session=$SID"
SSE=$(mktemp); curl -sN "${H[@]}" "$B/api/sessions/$SID/events" > "$SSE" & SP=$!
sleep 0.3
curl -s "${H[@]}" -X POST "$B/api/sessions/$SID/messages" -d "$(jq -n --arg t "$1" --arg r "e2e-$RANDOM$RANDOM" '{text:$t,requestId:$r}')"; echo
sleep 1
for _ in $(seq 1 120); do [ "$(curl -s "${H[@]}" "$B/api/sessions/$SID/state" | jq -r .busy)" = false ] && break; sleep 1; done
kill $SP 2>/dev/null || true
echo "SSE frames received: $(grep -c '^data:' "$SSE")"; rm -f "$SSE"
curl -s "${H[@]}" "$B/api/sessions/$SID/state" | jq -c '.items[] | if .type=="tool" then {type,name,status,args,output:(.output|.[0:600])} else . end'
