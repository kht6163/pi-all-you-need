#!/bin/bash
# The package smoke (Stage 10.9s, D550; .wt design-package.md §7.2): piayn as a bun global package, the way a user gets
# it with `bun install -g pi-all-you-need` (the package's name, Stage 11.0a D554; the command is piayn), started from
# that place. CI's `package` job runs it on Linux and macOS, and
# .github/workflows/release.yml runs it on the tarball it is about to publish.
#   bash scripts/package-smoke.sh [--tgz <file>] [--github] [--link-deps] [--work <folder>] [--keep]
# 1. the tarball: `bun pm pack` of this checkout (or --tgz: one packed before, the one release.yml publishes);
# 2. a global install into a HOME and BUN_INSTALL of the work folder, never the account's ~/.bun:
#    `bun add -g --ignore-scripts <tgz>` (the registry: piayn's dependencies), or with --github
#    `bun add -g git+file://<this checkout>#<HEAD>` (what `github:` gives: the whole repository, its bun.lock too);
#    --link-deps: no network (for a run on a developer's machine): the tarball unpacked at
#    <work>/bun/install/global/node_modules/pi-all-you-need, this checkout's node_modules entries linked beside it, the
#    global package.json naming pi-all-you-need@<version> as `bun install -g pi-all-you-need@<version>` would;
# 3. `piayn --version` through the global bin link: this version, how it was installed, this bun, no commit;
# 4. `piayn serve --no-supervise` (stub model, the test servers' NO_* environment, a free loopback port): GET
#    /api/version (version, install), /api/me (the web build ok), the log's dependency line (a package checks its
#    dependencies and installs none), and nothing written into the installed folder; then it is stopped by its pid
#    and no process naming the work folder is left.
# bash 3.2 and POSIX tools (macOS' /bin/bash; no `timeout` command: limits are kept here, the caller wraps the run;
# tests/mac-smoke-lint.test.ts checks this file too). No npm, no publish, no token: nothing here signs in anywhere.
# Exit: 0 every check passed, 1 one failed (it says which) or a signal stopped it, 2 it could not start (arguments, no
# bun, a folder). (Stage 10.9za, SR14) INT, TERM or HUP end in the same clean-up as a failure (the server, what names
# the work folder, the folder); the account's XDG folders and BUN_CONFIG_* never reach an install (a global bunfig's
# globalBinDir would put the bin link in the account's own folder); a --work that is a file is refused.

set -u

ROOT=$(cd "$(dirname "$0")/.." && pwd)
W=""
TGZ=""
GITHUB=0
LINK=0
KEEP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --tgz) [ $# -ge 2 ] || { echo "package-smoke: --tgz needs a file" >&2; exit 2; }; TGZ="$2"; shift 2 ;;
    --github) GITHUB=1; shift ;;
    --link-deps) LINK=1; shift ;;
    --work) [ $# -ge 2 ] || { echo "package-smoke: --work needs a folder" >&2; exit 2; }; W="$2"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "package-smoke: unknown argument $1" >&2; exit 2 ;;
  esac
done
if [ "$GITHUB" -eq 1 ] && { [ "$LINK" -eq 1 ] || [ -n "$TGZ" ]; }; then
  echo "package-smoke: --github installs from this checkout's git, not with --tgz or --link-deps" >&2
  exit 2
fi

BUN=$(command -v bun) || { echo "package-smoke: no bun on PATH" >&2; exit 2; }
BV=$("$BUN" --version) || exit 2
VERSION=$("$BUN" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version)' "$ROOT/package.json") || exit 2

if [ -z "$W" ]; then W=$(mktemp -d "${TMPDIR:-/tmp}/piayn-package-smoke.XXXXXX") || exit 2; fi
case "$W" in /*) ;; *) W="$PWD/$W" ;; esac
# only a folder this script made is emptied (never a --work typo like the home folder or a file)
if [ -e "$W" ] && [ ! -d "$W" ]; then
  echo "package-smoke: $W is not a folder" >&2
  exit 2
fi
if [ -d "$W" ] && [ -n "$(ls -A "$W" 2>/dev/null)" ] && [ ! -e "$W/.package-smoke-work" ]; then
  echo "package-smoke: $W is not empty and not a smoke work folder" >&2
  exit 2
fi
rm -rf "$W"
mkdir -p "$W/home" "$W/bun" "$W/cache" "$W/tmp" "$W/pack" "$W/ph" || exit 2
: > "$W/.package-smoke-work"
W=$(cd "$W" && pwd -P)

FAILS=0
SERVER=""
LIMITED=""
fail() { echo "package-smoke: FAIL: $*" >&2; FAILS=$((FAILS + 1)); }
ok() { echo "package-smoke: ok: $*"; }

# Runs "$@" for at most $1 seconds (SIGTERM, then SIGKILL 5 s later); its exit code, 124 when it ran out.
limit() {
  _s=$1; shift
  "$@" &
  _p=$!
  LIMITED=$_p
  _i=0
  while kill -0 "$_p" 2>/dev/null; do
    if [ "$_i" -ge "$_s" ]; then
      echo "package-smoke: $1 ran past ${_s} s: stopped" >&2
      kill -TERM "$_p" 2>/dev/null; sleep 5; kill -KILL "$_p" 2>/dev/null
      wait "$_p" 2>/dev/null
      LIMITED=""
      return 124
    fi
    sleep 1
    _i=$((_i + 1))
  done
  wait "$_p"
  _r=$?
  LIMITED=""
  return $_r
}

# Every process whose command line names a path in the work folder ("$W/": not a longer name beside it), but this
# script (its subshells too: this sweep's own) and its ancestors (a caller's --work names the folder).
left() {
  ps -A -o pid=,ppid=,args= | SWEEP="$W" ME="$$" awk '
    { up[$1] = $2; if (index($0, ENVIRON["SWEEP"] "/") > 0 && index($0, "package-smoke.sh") == 0) hit[$1] = 1 }
    END { p = ENVIRON["ME"]; n = 0; while (p > 1 && !(p in mine) && n < 1000) { mine[p] = 1; p = up[p]; n++ }
          for (q in hit) if (!(q in mine)) print q }'
}

finish() {
  trap - INT TERM HUP
  if [ -n "$LIMITED" ] && kill -0 "$LIMITED" 2>/dev/null; then kill -KILL "$LIMITED" 2>/dev/null; fi
  if [ -n "$SERVER" ] && kill -0 "$SERVER" 2>/dev/null; then kill -KILL "$SERVER" 2>/dev/null; fi
  n=0
  for p in $(left); do kill -KILL "$p" 2>/dev/null && n=$((n + 1)); done
  if [ "$n" -gt 0 ]; then fail "$n process(es) were left under $W (killed)"; fi
  if [ "$KEEP" -eq 0 ]; then rm -rf "$W"; else echo "package-smoke: kept $W"; fi
  if [ "$FAILS" -eq 0 ]; then echo "package-smoke: passed"; exit 0; fi
  echo "package-smoke: $FAILS check(s) failed"
  exit 1
}
# a signal (the caller's timeout, ^C) ends here too: no server, lifeline or folder is left behind
trap 'fail "stopped by a signal"; finish' INT TERM HUP

# what a server and the installs never get: the caller's piayn settings, tokens and login session
for v in $(env | sed -n 's/^\(PIAYN_[A-Za-z0-9_]*\)=.*/\1/p; s/^\(GH_[A-Za-z0-9_]*\)=.*/\1/p; s/^\(NPM_CONFIG_[A-Za-z0-9_]*\)=.*/\1/p; s/^\(npm_config_[A-Za-z0-9_]*\)=.*/\1/p; s/^\(BUN_CONFIG_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$v"; done
unset GITHUB_TOKEN NODE_AUTH_TOKEN NPM_TOKEN ACTIONS_ID_TOKEN_REQUEST_TOKEN ACTIONS_ID_TOKEN_REQUEST_URL \
  BUN_INSTALL_GLOBAL_DIR BUN_INSTALL_BIN PI_CODING_AGENT_DIR SSH_AUTH_SOCK SSH_AGENT_PID XDG_RUNTIME_DIR \
  DBUS_SESSION_BUS_ADDRESS DISPLAY WAYLAND_DISPLAY TMUX TMUX_PANE INVOCATION_ID SYSTEMD_EXEC_PID JOURNAL_STREAM
export HOME="$W/home" BUN_INSTALL="$W/bun" BUN_INSTALL_CACHE_DIR="$W/cache" TMPDIR="$W/tmp" LANG=C.UTF-8
# bun reads $XDG_CONFIG_HOME/.bunfig.toml (registry, token, globalBinDir) and git $XDG_CONFIG_HOME/git/config
export XDG_CONFIG_HOME="$W/home/.config" XDG_CACHE_HOME="$W/cache/xdg" XDG_DATA_HOME="$W/home/.local/share"
echo "package-smoke: $(uname -s) $(uname -m), bun $BV, piayn $VERSION, work $W"

# 1. the tarball
if [ "$GITHUB" -eq 0 ]; then
  if [ -n "$TGZ" ]; then
    case "$TGZ" in /*) ;; *) TGZ="$PWD/$TGZ" ;; esac
    [ -f "$TGZ" ] || { fail "no tarball $TGZ"; finish; }
  else
    (cd "$ROOT" && limit 120 "$BUN" pm pack --destination "$W/pack" --ignore-scripts --quiet) || { fail "bun pm pack"; finish; }
    TGZ=$(ls "$W/pack"/*.tgz 2>/dev/null | head -n 1)
    [ -n "$TGZ" ] || { fail "bun pm pack made no .tgz"; finish; }
  fi
  ok "tarball $(basename "$TGZ"), $(wc -c < "$TGZ" | tr -d ' ') bytes"
fi

# 2. the global install
G="$W/bun/install/global"
NAME=pi-all-you-need
PKG="$G/node_modules/$NAME"
BIN="$W/bun/bin/piayn"
if [ "$LINK" -eq 1 ]; then
  mkdir -p "$PKG" "$W/bun/bin" || finish
  tar -xzf "$TGZ" -C "$PKG" --strip-components 1 || { fail "unpack the tarball"; finish; }
  for e in "$ROOT"/node_modules/* "$ROOT"/node_modules/.bin; do
    [ -e "$e" ] || continue
    ln -s "$e" "$G/node_modules/$(basename "$e")" || { fail "link $e"; finish; }
  done
  printf '{"dependencies":{"%s":"%s"}}\n' "$NAME" "$VERSION" > "$G/package.json"
  ln -s "../install/global/node_modules/$NAME/bin/piayn.ts" "$BIN" || finish
  WANT_INSTALL=npm
  ok "unpacked at $PKG, this checkout's node_modules linked beside it (no network)"
elif [ "$GITHUB" -eq 1 ]; then
  SHA=$(git -C "$ROOT" rev-parse HEAD) || { fail "no git commit in $ROOT"; finish; }
  limit 600 "$BUN" add -g --ignore-scripts --no-progress "git+file://$ROOT#$SHA" > "$W/install.log" 2>&1 || { cat "$W/install.log" >&2; fail "bun add -g git+file://…#$SHA"; finish; }
  WANT_INSTALL=package
  ok "bun add -g git+file://$ROOT#$SHA"
else
  limit 600 "$BUN" add -g --ignore-scripts --no-progress "$TGZ" > "$W/install.log" 2>&1 || { cat "$W/install.log" >&2; fail "bun add -g $TGZ"; finish; }
  WANT_INSTALL=package
  ok "bun add -g $(basename "$TGZ")"
fi
[ -e "$BIN" ] || { fail "no $BIN after the install"; ls -la "$W/bun/bin" >&2; finish; }
[ -f "$PKG/package.json" ] || { fail "no $PKG/package.json after the install"; finish; }
if [ -e "$PKG/.git" ]; then fail "the installed piayn has a .git (it would be taken for a checkout)"; fi
# the marker: nothing in the installed folder may be newer than it after the server ran (E6: a package's server writes
# its web build and everything else under its home)
: > "$W/tmp/installed"
sleep 1

# 3. --version through the bin link (a link: bun resolves it, the root is the installed folder)
V=$(PATH="$(dirname "$BUN"):/usr/bin:/bin" limit 60 "$BIN" --version 2>&1) || fail "piayn --version: $V"
case "$V" in
  "piayn $VERSION ($WANT_INSTALL, bun $BV)") ok "--version: $V" ;;
  *) fail "--version said \"$V\", not \"piayn $VERSION ($WANT_INSTALL, bun $BV)\"" ;;
esac

# 4. the server. (Stage 11.4g) The port is free when probed, but another process may take it before serve binds it:
# serve then ends at once with 4 (port in use) and one more free port is tried.
start_server() {
  PORT=$("$BUN" -e 'const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); console.log(s.port); s.stop(true)') || return 1
  (
    export PIAYN_HOME="$W/ph" PIAYN_HOST_HOME="$W/home" PIAYN_STUB=1 PIAYN_STUB_TPS=0
    export PIAYN_GH=/nonexistent/piayn-test-gh GH_CONFIG_DIR=/nonexistent/piayn-test-gh-config
    export PIAYN_PRICES_URL=off PIAYN_CACHE_KEEPER=off PIAYN_UPDATE_SOURCE=off
    export PIAYN_MCP_NODE=/nonexistent/piayn-test-mcp-node PIAYN_MCP_NPM=/nonexistent/piayn-test-mcp-npm \
      PIAYN_MCP_UV=/nonexistent/piayn-test-mcp-uv PIAYN_MCP_DOCKER=/nonexistent/piayn-test-mcp-docker \
      PIAYN_MCP_NPX=/nonexistent/piayn-test-mcp-npx PIAYN_MCP_UVX=/nonexistent/piayn-test-mcp-uvx \
      PIAYN_MCP_NET=loopback PIAYN_MCP_REGISTRY=off
    export PIAYN_SSH=/nonexistent/piayn-test-ssh PIAYN_SFTP=/nonexistent/piayn-test-sftp
    export PIAYN_SYSTEMCTL=/nonexistent/piayn-smoke-no-sysctl PIAYN_JOURNALCTL=/nonexistent/piayn-smoke-no-jctl \
      PIAYN_LAUNCHCTL=/nonexistent/piayn-smoke-no-launchctl
    export PIAYN_ENDPOINT_NET=loopback PIAYN_AGY=/nonexistent/piayn-test-agy PIAYN_DEPS_INSTALL=off
    export PATH="$(dirname "$BUN"):/usr/bin:/bin"
    cd "$W/ph" && exec "$BIN" serve --home "$W/ph" --host 127.0.0.1 --port "$PORT" --code-mode off --no-supervise
  ) > "$W/serve.log" 2>&1 &
  SERVER=$!
  URL="http://127.0.0.1:$PORT"
}
up=0
for try in 1 2; do
  start_server || { fail "no free port"; finish; }
  # every 0.2 s, 120 s at most
  i=0
  while [ "$i" -lt 600 ]; do
    if ! kill -0 "$SERVER" 2>/dev/null; then break; fi
    if curl -fsS -m 5 "$URL/api/version" > "$W/version.json" 2>/dev/null; then up=1; break; fi
    sleep 0.2
    i=$((i + 1))
  done
  [ "$up" -eq 1 ] && break
  if kill -0 "$SERVER" 2>/dev/null; then break; fi
  wait "$SERVER" 2>/dev/null
  code=$?
  SERVER=""
  if [ "$code" -ne 4 ] || [ "$try" -eq 2 ]; then break; fi
  echo "package-smoke: port $PORT was taken before serve bound it: another one" >&2
done
if [ "$up" -eq 0 ]; then
  fail "the server did not answer on $URL within 120 s"
  tail -n 40 "$W/serve.log" >&2
  finish
fi
ok "the server answers on $URL after $((i / 5)) s"
# shellcheck disable=SC2016
J='const [f, ...want] = process.argv.slice(1); const j = JSON.parse(require("fs").readFileSync(f, "utf8"));
  const got = want.map((w) => { const [k, v] = w.split("="); const x = k.split(".").reduce((o, p) => (o == null ? o : o[p]), j); return String(x) === v ? "" : `${k} is ${JSON.stringify(x)}, not ${v}`; }).filter(Boolean);
  if (got.length) { console.log(got.join("; ")); process.exit(1); }'
if r=$("$BUN" -e "$J" "$W/version.json" "version=$VERSION" "install=$WANT_INSTALL" "bun=$BV"); then ok "GET /api/version: $VERSION, install $WANT_INSTALL"; else fail "GET /api/version: $r"; fi
if curl -fsS -m 10 "$URL/api/me" > "$W/me.json" 2>/dev/null; then
  if r=$("$BUN" -e "$J" "$W/me.json" "webBuild.ok=true"); then ok "GET /api/me: the web build is ok"; else fail "GET /api/me: $r"; fi
else
  fail "GET /api/me did not answer"
fi
if grep -q "of piayn's own packages found" "$W/serve.log"; then ok "the dependency check: $(grep -m 1 "of piayn's own packages found" "$W/serve.log" | sed 's/^.*dependencies:/dependencies:/')"
else fail "no package dependency line in the server's log (checkout-style check or install?)"; tail -n 40 "$W/serve.log" >&2; fi
if grep -q -- "--frozen-lockfile" "$W/serve.log"; then fail "the server's log names a bun install --frozen-lockfile"; fi

# stop it by its pid: SIGTERM, then at most 30 s
kill -TERM "$SERVER" 2>/dev/null
i=0
while kill -0 "$SERVER" 2>/dev/null && [ "$i" -lt 30 ]; do sleep 1; i=$((i + 1)); done
if kill -0 "$SERVER" 2>/dev/null; then fail "the server did not stop within 30 s of SIGTERM"; else ok "the server stopped (SIGTERM, ${i} s)"; fi
wait "$SERVER" 2>/dev/null
SERVER=""
sleep 1
n=$(left | wc -l | tr -d ' ')
if [ "$n" -eq 0 ]; then ok "no process left under the work folder"; else fail "$n process(es) left after the server stopped"; fi
NEW=$(find "$PKG/" -newer "$W/tmp/installed" 2>/dev/null | head -n 5)
if [ -z "$NEW" ]; then ok "nothing written into the installed folder"; else fail "written into the installed folder: $NEW"; fi
finish
