# Pi All You Need (`piayn`)

A small web coding harness on **Bun** + [@earendil-works/pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable):
a browser chat that streams answers and shows every `read` / `write` / `edit` / `bash` tool call, with sessions that
survive `kill -9` (conversation, tool calls and queued messages live in SQLite and resume on restart).

Pinned: `@earendil-works/pi-durable@1.3.0`, `@earendil-works/pi-ai@1.3.0`, `@earendil-works/chord@1.3.0`. No native modules
(SQLite is `node:sqlite`, which Bun 1.4 provides).

## Quick start

```bash
bun install --frozen-lockfile
export CLIPROXYAPI_API_KEY=...            # must be in the server's environment; never written anywhere by piayn
bun bin/piayn.ts init --import-pi         # creates ~/.piayn (700) and copies Pi's models.json once (600)
bun bin/piayn.ts token                    # prints a new login token ONCE (stored only as a SHA-256 hash)
bun bin/piayn.ts serve --host 127.0.0.1 --port 8788      # or --host 100.101.102.103 (Tailscale)
```

Open `http://127.0.0.1:8788/`, paste the token, chat. `bun link` makes the `piayn` command available
(`package.json` → `bin.piayn`).

For supervision (systemd, scripts that send signals), run the **real** Bun binary, not `/usr/local/bin/bun`
(on this box that is a pnpm `/bin/sh` shim that does not `exec`, so signals would hit the shim):

```bash
exec "$(bun -e 'console.log(process.execPath)')" bin/piayn.ts serve --host 100.101.102.103 --port 8788
```

## PIAYN_HOME: all runtime state

Precedence: `--home DIR` > `$PIAYN_HOME` > `~/.piayn` (an empty `PIAYN_HOME` counts as unset; an empty `--home` is an
error). The path is normalized at startup (`~` expanded, relative paths resolved, created with mode 700, then
`realpath`). An existing directory you point `--home` at keeps its mode; piayn's own state dirs (`data/`, `data/run/…`,
`logs/`) and the workspace (after `realpath`) are always set to 700.

| Path | What |
|---|---|
| `$PIAYN_HOME/models.json` | model config, same schema as Pi's `models.json`, provider `cliproxyapi`. `apiKey` **must** be an env reference such as `"$CLIPROXYAPI_API_KEY"`; plaintext keys are refused. `headers` values that look secret (Authorization, `*key*`, `*token*`, … or a value matching a secret pattern) must be `"$ENV"` references too. Override the file with `PIAYN_MODELS_JSON`. |
| `$PIAYN_HOME/data/piayn.sqlite` (+`-wal`/`-shm`) | all sessions (600) |
| `$PIAYN_HOME/data/auth.json`, `sessions.json` | SHA-256 of the login token and of browser session cookies (600) |
| `$PIAYN_HOME/data/piayn.lock` | single-instance lock (`flock`; the file holds `pid starttime` for messages only) |
| `$PIAYN_HOME/data/run/` | generated sandbox shell + entry script + forwarder, file helper bundle, pidfiles, `proxy/proxy.sock` (700), `spill/` (700) |
| `$PIAYN_HOME/logs/server.log` | server log (masked) |
| `$PIAYN_HOME/workspace/` | the only directory tools can see (override: `PIAYN_WORKSPACE`; `$HOME`, an ancestor of it, or a directory containing a masked dir is refused) |

piayn never reads Pi's config directory at runtime and has no fallback to it. A missing `models.json` is a startup
error telling you to run `piayn init --import-pi`. That command is the only place Pi's file is read; it refuses to
overwrite an existing `models.json` unless `--force` is given, and replaces any literal `apiKey` with
`$CLIPROXYAPI_API_KEY` instead of copying it. Claude models use `/v1/messages`; all others `/v1/chat/completions`.

## Security model

- **Bind**: only `127.0.0.1`, `::1` or the Tailscale IP `100.101.102.103`; `0.0.0.0`/`::` are refused. Requests whose
  `Host` header is not the bound origin get 421 (DNS-rebinding guard).
- **Auth**: every `/api/*` route including SSE needs a session cookie or `Authorization: Bearer <token>` (static files
  are public). Comparisons use `crypto.timingSafeEqual` on SHA-256 digests. Login (`POST /api/login`) exchanges the
  token for an `HttpOnly; SameSite=Strict` cookie (`Secure` on https). Tokens never go in URLs. Failed token checks
  (login form and Bearer header share the counter): 5 per minute per IP, then 429. `piayn token` rotates the token and
  takes effect immediately in a running server (it watches `auth.json`): the old token and every browser session stop
  working and open SSE streams are closed. SSE streams are also re-validated every 5 s and closed at once on logout.
  Request bodies are capped at 1 MiB (messages at 200 KB).
- **CSRF**: every state-changing request must carry an `Origin` from the allowlist (bound origin, plus
  `PIAYN_ALLOWED_ORIGINS`). A request without an `Origin` header is accepted only with a Bearer token (not from a browser).
- **Secrets / masking**: the CLIProxyAPI key stays in the server process. Masking replaces exact known secret values
  first, then patterns (`maskSecrets`, from pi-pocket's wiki). Known values: the API key, every `$ENV`-referenced header
  value, and the login token once the server has seen it (a successful login or Bearer request; the server stores only
  its hash, so it cannot know it earlier). What is masked **before it is persisted to SQLite**:
  user messages (before `submit`), every model output (a wrapper around the pi-ai `Models` object masks each streamed
  partial, the final message and compaction summaries; pi-durable stores only those), every tool result (an `afterTool`
  hook) and streamed bash output. Streamed text holds back the last 128 characters (cut at whitespace) until more
  arrives or the stream ends, so a secret split across chunks is still caught. The browser state is masked again
  (mask first, then truncate). Spilled full bash output lives only in `data/run/spill/` (700) and is deleted when the
  tool call ends (and wiped at startup).
- **bash sandbox** (bubblewrap): only `/usr`, a few `/etc` files and the workspace are visible; private
  pid/ipc/uts/user/cgroup **and network** namespaces; environment cleared to `PATH HOME LANG TERM TZ` (`HOME` =
  workspace) plus the proxy variables below. An empty tmpfs is mounted over each directory in the runtime mask list (the
  resolved `$PIAYN_HOME`, `~/.pi`, `~/.piayn`; missing ones skipped). Masks that contain the workspace are mounted
  before the workspace bind, all others after it, so a bind can never re-expose a mask. Timeout capped at 120 s, output
  tail capped at 16 KB / 400 lines.
- **Sandbox network** (`--sandbox-net proxy|off`, env `PIAYN_SANDBOX_NET`, default `proxy`): the sandbox has its own
  network namespace with only `lo`, so host services (Docker on 2375, Chrome DevTools, X11 abstract sockets,
  CLIProxyAPI, anything on 127.0.0.1 or a private IP) are unreachable directly. In `proxy` mode the server runs an
  HTTP/CONNECT proxy (`src/netproxy.ts`) that listens **only on a unix socket** (`data/run/proxy/proxy.sock`, dir 700),
  bind-mounted into the sandbox at `/run/piayn/proxy.sock`. A tiny forwarder started by the sandbox entry script listens
  on `127.0.0.1:3128` **inside the sandbox's netns** (never on the host) and relays to the socket; `HTTP(S)_PROXY`,
  `http(s)_proxy`, `npm_config_proxy`, `npm_config_https_proxy` point at it. The proxy resolves the hostname once,
  checks every resolved address, and connects to exactly the checked IP (no re-resolution, so no DNS rebinding). It
  allows CONNECT only to port 443 and plain `http://` only to port 80, one request per connection, never follows
  redirects (a redirect the client follows is a new, re-checked request). Denied: 0/8, 10/8, 100.64/10 (incl.
  Tailscale), 127/8, 169.254/16, 172.16/12, 192.168/16, 192.0.0/24, documentation/benchmark ranges, 224/4 and above
  (multicast, reserved, broadcast), `::`, `::1`, fc00::/7, fe80::/10, fec0::/10, ff00::/8, IPv4-mapped/compatible,
  NAT64 64:ff9b::/96 and 6to4 with a denied embedded IPv4, 64:ff9b:1::/48, Teredo, and the box's own addresses (read
  from the local interfaces). A hostname is denied if any of its addresses is (e.g. `localhost`, `localtest.me`). In
  `off` mode there is no socket and no proxy: no network at all. No server credential is involved.
- **read / write / edit**: every path is first resolved with `realpath` on the host and must stay inside the workspace
  (`../`, absolute paths, `~`, symlinks and dangling symlinks pointing out are refused, with clear errors). The actual
  I/O then runs in a long-lived helper (`src/fs-helper.ts`, bundled at start) inside the same bwrap sandbox (no
  network), so a symlink swapped in after the check (TOCTOU) resolves inside the sandbox's mount namespace where host
  files do not exist. Tool calls run one at a time (`toolExecution: "sequential"`). Temp-file prefixes are confined too.
- **Crash safety for processes**: each sandbox leads its own process group and records `pid pgid starttime` in
  `data/run/pgids/`. `--die-with-parent` plus the private pid namespace kill every child and grandchild (including
  `setsid nohup …`) when the server dies. On startup, leftover groups are SIGKILLed only if the leader still has the
  recorded pgid and start time (a reused PID is never hit). Interrupted tool calls are not rerun; the model and the UI
  see "interrupted". Unhandled rejections and exceptions are logged (masked).
- **Single instance**: `flock(LOCK_EX|LOCK_NB)` on `data/piayn.lock`; the kernel releases it when the process dies, so a
  restart after `kill -9` is never blocked and a reused PID can't fake a live owner. A second live instance exits 3.

Limits: `/usr` is visible read-only. maskSecrets is pattern-based. Thinking blocks that contain a secret are masked
too, which invalidates their signature for the provider (the next turn may then fail or drop that block); this is
the price of never storing the secret. The UI shows streamed text up to ~128 characters behind the model.

## HTTP

Static: `index.html` (`no-cache`, ETag/304, not compressed), `/assets/app.<hash>.js|css` (`immutable`, gzip, Vary).
API and SSE responses are `Cache-Control: private, no-store`; SSE is never compressed.

| Route | |
|---|---|
| `POST /api/login` `{token}` / `POST /api/logout` | cookie session |
| `GET /api/sessions` / `POST /api/sessions` | list / create sessions |
| `GET /api/sessions/:id/events` | SSE: full UI state on every change (from pi-durable `viewState` + `pi.live`) |
| `GET /api/sessions/:id/state` | the same state once |
| `POST /api/sessions/:id/messages` `{text, requestId?}` | send (steers a busy session); same `requestId` = same message |
| `POST /api/sessions/:id/abort` | stop |

## Tests

```bash
bun test tests/unit.test.ts     # no model calls: home rules, sandbox, network isolation, TOCTOU race, reaper, flock, masking
scripts/qa.sh                   # everything against a throwaway PIAYN_HOME and a server on QA_HOST:QA_PORT
                                # (default 100.101.102.103:8791): stub model for all HTTP tests (PIAYN_STUB=1, no model
                                # calls), then ONE short real-model turn (QA_SKIP_REAL=1 skips it)
bun scripts/smoke.ts ab         # Stage 0 smoke test (project-local data/, unsandboxed; kept for reference)
```
