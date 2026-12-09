#!/bin/bash
# The macOS server smoke (Stage 10.5d, D517; .wt/notes/10.5/design/plan-A.md §5.1): environment, work folder and
# cleanup here, the steps in scripts/mac-smoke.d/ (bun, HTTP; the runner scripts/mac-smoke.ts). bash 3.2 and POSIX tools only (macOS's /bin/bash), and no
# `timeout` command (macOS has none: each step has its own time limit in the TS, the caller wraps the whole run);
# tests/mac-smoke-lint.test.ts refuses what bash 3.2 or BSD tools lack. It runs on Linux too, so it does not rot.
#   bash scripts/mac-smoke.sh [--work <folder>] [--keep] [--fixture] [--only <n,n,...>]
# Prints the steps' table; the exit code is the number of FAIL steps (2 = could not start). Leaves <work>/logs.tgz
# (server logs, each step's responses; no environment values); without --keep the rest of <work> is removed. Caches
# (bun's install cache, the web build, the transpiler cache) go in <work>/../cache, never the user's global bun cache.
# --fixture: step 20 also saves its processes' ps lines (pid ppid pgid uid lstart) as logs/ps-fixture-<os>.txt.
# --only: just those steps (each starts its own server). Step 19 (launchd) needs a login on the Mac's screen.

set -u

ROOT=$(cd "$(dirname "$0")/.." && pwd)
W="$PWD/.mac-smoke"
KEEP=0
FIXTURE=0
ONLY=
while [ $# -gt 0 ]; do
  case "$1" in
    --work) [ $# -ge 2 ] || { echo "mac-smoke: --work needs a folder" >&2; exit 2; }; W="$2"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    --fixture) FIXTURE=1; shift ;;
    --only) [ $# -ge 2 ] || { echo "mac-smoke: --only needs step numbers" >&2; exit 2; }; ONLY="$2"; shift 2 ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "mac-smoke: unknown argument $1" >&2; exit 2 ;;
  esac
done

# bun 1.4 or newer (1.3.x cannot read bun.lock v2 nor load node:sqlite)
BV=$(bun --version 2>/dev/null) || { echo "mac-smoke: no bun on PATH (bun 1.4 or newer needed)" >&2; exit 2; }
BMAJ=$(printf '%s' "$BV" | cut -d. -f1)
BMIN=$(printf '%s' "$BV" | cut -d. -f2)
case "$BMAJ$BMIN" in *[!0-9]*|'') echo "mac-smoke: unreadable bun version $BV" >&2; exit 2 ;; esac
if [ "$BMAJ" -lt 1 ] || { [ "$BMAJ" -eq 1 ] && [ "$BMIN" -lt 4 ]; }; then
  echo "mac-smoke: bun 1.4 or newer needed (this is bun $BV)" >&2
  exit 2
fi

case "$W" in /*) ;; *) W="$PWD/$W" ;; esac
# only a folder this script made is emptied (never a --work typo like the home folder)
if [ -d "$W" ] && [ -n "$(ls -A "$W" 2>/dev/null)" ] && [ ! -e "$W/.mac-smoke-work" ] && [ ! -e "$W/logs.tgz" ]; then
  echo "mac-smoke: $W is not empty and not a smoke work folder" >&2
  exit 2
fi
rm -rf "$W"
mkdir -p "$W/home/test-host-home" "$W/tmp" "$W/logs" || exit 2
: > "$W/.mac-smoke-work"
W=$(cd "$W" && pwd -P)
CACHE=$(cd "$W/.." && pwd -P)/cache
mkdir -p "$CACHE/install" "$CACHE/web" "$CACHE/transpiler" || exit 2

# the caller's piayn settings, login session and GitHub settings never reach the server (tests/helpers/env.ts cleanEnv)
for v in $(env | sed -n 's/^\(PIAYN_[A-Za-z0-9_]*\)=.*/\1/p; s/^\(GH_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$v"; done
unset GITHUB_TOKEN PI_CODING_AGENT_DIR SSH_AUTH_SOCK SSH_AGENT_PID GPG_AGENT_INFO XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS \
  GNOME_KEYRING_CONTROL GNOME_KEYRING_PID KRB5CCNAME DISPLAY WAYLAND_DISPLAY XAUTHORITY TMUX TMUX_PANE \
  INVOCATION_ID SYSTEMD_EXEC_PID JOURNAL_STREAM

# the account's own home: only step 19 reads it (~/Library/LaunchAgents must list the same before and after) and step
# 16 looks for Chrome in ~/Applications; no server gets it
export MAC_SMOKE_REAL_HOME="$HOME"
# tests/helpers/server.ts serverEnv's values
export PIAYN_HOME="$W/home"
export HOME="$W/home/test-host-home"
export PIAYN_HOST_HOME="$W/home/test-host-home"
export TMPDIR="$W/tmp"
export BUN_INSTALL_CACHE_DIR="$CACHE/install"
export PIAYN_WEB_CACHE="$CACHE/web"
export BUN_RUNTIME_TRANSPILER_CACHE_PATH="$CACHE/transpiler"
export PIAYN_STUB=1 PIAYN_STUB_TPS=0
export PIAYN_GH=/nonexistent/piayn-test-gh GH_CONFIG_DIR=/nonexistent/piayn-test-gh-config
export PIAYN_PRICES_URL=off PIAYN_CACHE_KEEPER=off PIAYN_UPDATE_SOURCE=off
export PIAYN_MCP_NODE=/nonexistent/piayn-test-mcp-node PIAYN_MCP_NPM=/nonexistent/piayn-test-mcp-npm \
  PIAYN_MCP_UV=/nonexistent/piayn-test-mcp-uv PIAYN_MCP_DOCKER=/nonexistent/piayn-test-mcp-docker \
  PIAYN_MCP_NPX=/nonexistent/piayn-test-mcp-npx PIAYN_MCP_UVX=/nonexistent/piayn-test-mcp-uvx \
  PIAYN_MCP_NET=loopback PIAYN_MCP_REGISTRY=off
export PIAYN_SSH=/nonexistent/piayn-test-ssh PIAYN_SFTP=/nonexistent/piayn-test-sftp
export PIAYN_SYSTEMCTL=/nonexistent/piayn-smoke-no-sysctl PIAYN_JOURNALCTL=/nonexistent/piayn-smoke-no-jctl
export PIAYN_LSP_DIR=off PIAYN_ENDPOINT_NET=loopback PIAYN_AGY=/nonexistent/piayn-test-agy PIAYN_DEPS_INSTALL=off
export LANG=C.UTF-8
export MAC_SMOKE_WORK="$W" MAC_SMOKE_FIXTURE="$FIXTURE" MAC_SMOKE_ONLY="$ONLY"

echo "mac-smoke: $(uname -s) $(uname -m), bun $BV, work $W"
bun "$ROOT/scripts/mac-smoke.ts"
FAILS=$?

# the last sweep (a crashed step runner leaves its server): every process naming the work folder, by pid, but this
# script and its ancestors (the caller's wrapper or ssh shell names the folder too)
LEFT=0
for p in $(ps -A -o pid=,ppid=,args= | SWEEP="$W" ME="$$" awk '
  { up[$1] = $2; if (index($0, ENVIRON["SWEEP"]) > 0) hit[$1] = 1 }
  END { p = ENVIRON["ME"]; n = 0; while (p > 1 && !(p in mine) && n < 1000) { mine[p] = 1; p = up[p]; n++ }
        for (q in hit) if (!(q in mine)) print q }'); do
  kill -9 "$p" 2>/dev/null && LEFT=$((LEFT + 1))
done
if [ "$LEFT" -gt 0 ]; then
  echo "mac-smoke: ended $LEFT process(es) left under $W" >&2
  [ "$FAILS" -eq 0 ] && FAILS=1
fi

(cd "$W" && tar -czf logs.tgz logs) || echo "mac-smoke: no logs.tgz" >&2
if [ "$KEEP" -eq 0 ]; then
  for f in "$W"/* "$W"/.[!.]*; do
    [ -e "$f" ] || continue
    [ "$f" = "$W/logs.tgz" ] || [ "$f" = "$W/.mac-smoke-work" ] || rm -rf "$f"
  done
fi
exit "$FAILS"
