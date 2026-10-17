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

Precedence: `--home DIR` > `$PIAYN_HOME` > `~/.piayn`. The path is normalized at startup (`~` expanded, relative paths
resolved, created with mode 700, then `realpath`).

| Path | What |
|---|---|
| `$PIAYN_HOME/models.json` | model config, same schema as Pi's `models.json`, provider `cliproxyapi`. `apiKey` **must** be an env reference such as `"$CLIPROXYAPI_API_KEY"`; plaintext keys are refused. Override the file with `PIAYN_MODELS_JSON`. |
| `$PIAYN_HOME/data/piayn.sqlite` (+`-wal`/`-shm`) | all sessions (600) |
| `$PIAYN_HOME/data/auth.json`, `sessions.json` | SHA-256 of the login token and of browser session cookies (600) |
| `$PIAYN_HOME/data/piayn.lock` | single-instance lock (`pid starttime`) |
| `$PIAYN_HOME/data/run/` | generated sandbox shell and per-command pidfiles |
| `$PIAYN_HOME/logs/server.log` | server log (masked; never contains tokens or keys) |
| `$PIAYN_HOME/workspace/` | the only directory tools can see (override: `PIAYN_WORKSPACE`) |

piayn never reads Pi's config directory at runtime and has no fallback to it. A missing `models.json` is a startup
error telling you to run `piayn init --import-pi`. That command is the only place Pi's file is read; it refuses to
overwrite an existing `models.json` unless `--force` is given, and replaces any literal `apiKey` with
`$CLIPROXYAPI_API_KEY` instead of copying it. Claude models use `/v1/messages`; all others `/v1/chat/completions`.

## Security model

- **Bind**: only `127.0.0.1` or the Tailscale IP `100.101.102.103`; `0.0.0.0`/`::` are refused. Requests whose `Host`
  header is not the bound origin get 421 (DNS-rebinding guard).
- **Auth**: every `/api/*` route including SSE needs a session cookie or `Authorization: Bearer <token>` (static files
  are public). Comparisons use `crypto.timingSafeEqual` on SHA-256 digests. Login (`POST /api/login`) exchanges the
  token for an `HttpOnly; SameSite=Strict` cookie (`Secure` on https). Tokens never go in URLs. 5 failed logins per
  minute per IP → 429. `piayn token` rotates the token and logs everyone out.
- **CSRF**: every state-changing request must carry an `Origin` from the allowlist (bound origin, plus
  `PIAYN_ALLOWED_ORIGINS`). A request without an `Origin` header is accepted only with a Bearer token (not from a browser).
- **Secrets**: the CLIProxyAPI key stays in the server process. Tool results are masked (`maskSecrets`, copied from
  pi-pocket's wiki, plus exact matches of the key and token) before they are stored or sent to the model; streamed bash
  output is masked as it is produced; everything sent to the browser is masked again.
- **bash sandbox** (bubblewrap, already installed on Debian 13): only `/usr`, a few `/etc` files and the workspace are
  visible; private pid/ipc/uts/user/cgroup namespaces (network shared); environment cleared to
  `PATH HOME LANG TERM TZ` (`HOME` = workspace). On top of that, an empty tmpfs is mounted over each directory in the
  runtime mask list: the resolved `$PIAYN_HOME`, `~/.pi`, `~/.piayn` (missing ones are skipped). Timeout capped at 120 s,
  output tail capped at 16 KB / 400 lines.
- **read / write / edit** go through a confined environment: every path is resolved with `realpath` and must stay inside
  the workspace (`../`, absolute paths, `~`, symlinks and dangling symlinks pointing out are refused).
- **Crash safety for processes**: each sandbox leads its own process group and records `pid pgid starttime` in
  `data/run/pgids/`. `--die-with-parent` plus the private pid namespace kill every child and grandchild (including
  `setsid nohup …`) when the server dies. On startup, leftover groups are SIGKILLed only if the leader still has the
  recorded pgid and start time (a reused PID is never hit). Interrupted tool calls are not rerun; the model and the UI
  see "interrupted".
- **Single instance**: `data/piayn.lock` is created with `O_EXCL`; a lock whose process is gone or whose PID was reused
  is taken over, so a restart after `kill -9` is never blocked. A second live instance exits with code 3.

Limits: the sandbox shares the host network (the CLIProxyAPI is reachable, but without the key); `/usr` is visible
read-only. maskSecrets is pattern-based (e.g. `PWD=…` is masked as a false positive; secrets split across stream chunks
may slip into live output before the stored result is masked).

## HTTP

Static: `index.html` (`no-cache`, ETag/304, not compressed), `/assets/app.<hash>.js|css` (`immutable`, gzip, Vary).
API responses are `Cache-Control: private, no-store`; SSE is `private, no-cache` and never compressed.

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
bun test tests/unit.test.ts     # no model calls: PIAYN_HOME rules, sandbox, path confinement, pgid reaper, lock, masking
scripts/qa.sh                   # everything, against a throwaway PIAYN_HOME and a server on :8788 (≈10 model requests)
bun scripts/smoke.ts ab         # Stage 0 smoke test (project-local data/, unsandboxed; kept for reference)
```
