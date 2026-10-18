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
bun bin/piayn.ts serve --host 127.0.0.1 --port 8788      # or --host 100.101.102.103 (Tailscale)
```

Open `http://127.0.0.1:8788/` and chat: by default there is **no login** (`--auth off`); access is limited to
loopback and Tailscale addresses (see **Auth modes** below). To require a login token instead:

```bash
bun bin/piayn.ts token                    # prints a new login token ONCE (stored only as a SHA-256 hash)
bun bin/piayn.ts serve --auth token --host 100.101.102.103 --port 8788   # or PIAYN_AUTH=token; paste the token in the UI
```

To open it by its MagicDNS name, allow that Host: `--allowed-host my-box.example-tailnet.ts.net` (or
`PIAYN_ALLOWED_HOSTS=name[:port],…`). `bun link` makes the `piayn` command available (`package.json` → `bin.piayn`).

**Thinking level**: `serve --thinking off|low|medium|high` or `PIAYN_THINKING` (precedence: flag > env > default
`off`; any other value exits 2). It is sent as pi-ai's `reasoning` option (`off` sends none), applies to every session
(an existing session is switched on its next message) and is shown by `GET /api/me` and the startup log line. The
thinking guard below can still turn it off for the rest of one tool loop. pi-ai sends a thinking level only for models
declared with `"reasoning": true` in `models.json`; with `--thinking` other than `off` and a model without it, startup
logs a warning (the level would be silently ignored).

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
| `$PIAYN_HOME/logs/server.log`, `proxy.log` | server log and sandbox-proxy log (masked, 600; rotated at 10 MiB / 1 MiB, 2 old files kept: `.1`, `.2`) |
| `$PIAYN_HOME/sandbox-allowlist.txt` | host list for `--sandbox-net allowlist` (created deny-all with commented examples on first use) |
| `$PIAYN_HOME/workspace/` | the only directory tools can see (override: `PIAYN_WORKSPACE`; `$HOME`, an ancestor of it, or a directory containing a masked dir is refused) |

piayn never reads Pi's config directory at runtime and has no fallback to it. A missing `models.json` is a startup
error telling you to run `piayn init --import-pi`. That command is the only place Pi's file is read; it refuses to
overwrite an existing `models.json` unless `--force` is given, and replaces any literal `apiKey` with
`$CLIPROXYAPI_API_KEY` instead of copying it. Header values that look secret are not copied either: each becomes a
`$PIAYN_HDR_<NAME>` reference and the command prints only the variable names you must export. Claude models use `/v1/messages`; all others `/v1/chat/completions`.

## Security model

- **Auth modes** (`serve --auth off|token`, env `PIAYN_AUTH`; precedence flag > env > default `off`; `none` is an
  alias of `off`; any other value exits 2). The login-token code is unchanged and used only with `--auth token`.
  - **`off` (default): no login.** No login screen, no token (the server starts and works without ever running
    `piayn token`), no cookie, no 429 lockout; `/api/login` and `/api/logout` answer 404 and Bearer headers are ignored.
    Access control is by address instead: the **bind address** must be loopback (`127.0.0.0/8`, `::1`, `localhost`) or
    Tailscale (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`), and **every request's peer address** (the socket's remote IP,
    never a header) must be loopback or Tailscale too (IPv4-mapped `::ffff:…` spellings count as their IPv4 address),
    otherwise 403 `remote address not allowed`. This stops e.g. a LAN host that routes packets for 100.x through this
    box. Bind refusals exit non-zero with the reason: wildcards (`0.0.0.0`, `::`, …: "binds all interfaces"), private
    LAN (10/8, 172.16/12, 192.168/16), link-local (169.254/16, fe80::/10), unique-local fc00::/7 outside Tailscale's
    /48, IPv4-mapped IPv6, public addresses, and 100.x outside 100.64/10, each naming `--auth token` as the way to
    serve such an address. **Hostnames**: only IP literals and `localhost` are accepted; every other name is refused
    without a DNS lookup, even one that resolves to a Tailscale address (a name can resolve differently later; bind the
    Tailscale IP and add the name with `--allowed-host`). `PIAYN_ALLOW_HOST` cannot open other addresses in this mode.
    **Behind `tailscale serve`, Funnel or a reverse proxy, use `--auth token`** (such a hop connects from loopback, so
    every visitor would pass the peer-address check).
    **Who can reach it with auth off**: Tailscale is the only gate. Any other device on your tailnet, and nodes or
    users a machine was **shared** with (shared-in nodes/users), can open the UI and run the agent (which can run
    commands in the sandbox and edit the workspace) if your tailnet ACLs let them reach this port; with a loopback bind
    (127.0.0.1) every other process and user on this box can. Restrict it with Tailscale ACLs, or use `--auth token`.
  - **`token`**: exactly the 1.7 behavior described under **Auth** below (login token, cookie, Bearer, lockout), and the
    1.7 bind rule: only `127.0.0.1`, `::1`, `localhost` or the Tailscale IP `100.101.102.103`, plus one specific extra IP
    named by `PIAYN_ALLOW_HOST=<ip>` (the only way to serve a LAN address). Wildcard addresses (`0.0.0.0`, `::`, `0`,
    `0.0.0`, `0x0`, `*`, …) are refused in both modes, also when `PIAYN_ALLOW_HOST` names one.
  An unknown CLI command exits 2 before anything (including the home directory) is created.
- **Request checks (both modes, every request, in this order)**: (0) a missing or empty `Host` header gets **400**
  (never a 500). (1) **Host allowlist** (DNS-rebinding guard; static
  files, GET, SSE and API alike): the bound `host:port`; with a loopback bind also `localhost`, `127.0.0.1` and
  `[::1]` on that port; names from `--allowed-host` / `PIAYN_ALLOWED_HOSTS` (comma-separated, flag and env merged; a
  name without a port means the bound port; e.g. the MagicDNS name, which piayn does not detect on its own); hosts of
  `PIAYN_ALLOWED_ORIGINS`. Anything else gets **421** `unexpected Host header`. The allowed list is logged at startup.
  (2) Auth off only: the peer address rule above (**403**). (3) **Origin**: the allowed origins are `http://` and
  `https://` on every allowed host, plus `PIAYN_ALLOWED_ORIGINS`. A request that carries an `Origin` not on that list
  gets **403** `origin not allowed` (GET and SSE included); a state-changing request (any method but GET/HEAD/OPTIONS,
  and any request with an `Upgrade` header such as a WebSocket handshake) **without** `Origin` gets **403** `origin
  required`. There is no Referer fallback and no exception for non-browser clients: **CLI tools and scripts must send
  an Origin header for state-changing requests**, e.g. `-H "Origin: http://<host>:<port>"` (with `--auth token` this
  applies to Bearer requests too; 1.7 let them omit it).
  `--host` values with whitespace or an IPv6 zone (`%eth0`) are refused at startup. (4) **Content-Type**: state-changing `/api/*` requests must be `application/json` (parameters such as
  `; charset=utf-8` allowed), otherwise **415** `content-type must be application/json`: an HTML form or a CORS
  "simple" request (form-urlencoded, multipart, text/plain) cannot reach the API even with a forged Origin.
- **Auth** (`--auth token` only): every `/api/*` route including SSE needs a session cookie or `Authorization: Bearer <token>` (static files
  are public). Comparisons use `crypto.timingSafeEqual` on SHA-256 digests. Login (`POST /api/login`) exchanges the
  token for an `HttpOnly; SameSite=Strict` cookie. `Secure` is added when the bound origin is https or with
  `--secure-cookie` / `PIAYN_SECURE_COOKIE=1` (default off, because plain-http Tailscale/loopback would then drop the
  cookie). Tokens never go in URLs. Failed token checks (login form and Bearer header share the counter): after 5
  failures within 60 s from one IP, that IP is locked out until the window ends: every login/Bearer request gets 429
  **without the token being compared**, so even the correct token waits (no guessing oracle during lockout; lead's
  decision, reversing 1.2). Browser sessions that already hold a valid cookie keep working during the lockout.
  `PIAYN_RATE_WINDOW_MS` shortens the window for tests. `piayn token` rotates the token and
  takes effect immediately in a running server (it watches `auth.json`): the old token and every browser session stop
  working and open SSE streams are closed. SSE streams are also re-validated every 5 s and closed at once on logout.
  Request bodies are capped at 1 MiB (messages at 200 KB).
- **CSRF**: see **Request checks** above (Origin required on every state-changing request, JSON only); the cookie is
  also `SameSite=Strict`.
- **Secrets / masking: two levels.** The CLIProxyAPI key stays in the server process. Known values: the API key,
  every `$ENV`-referenced header value, registered secrets, and the login token. **With `--auth off`** the login-token
  hash scan below runs only if a token is stored (`data/auth.json`, e.g. from an earlier `--auth token` setup or a
  `piayn token` run while the server runs, picked up within 1 s): such a token is still masked and refused exactly as
  in token mode (it would log in once token mode is turned back on). Without a stored token there is nothing to
  compare against, so the sliding-window scan, its budget and its fail-closed `[UNSCANNED]` / HTTP 400 paths are
  skipped. A corrupt `auth.json` is only a warning with auth off. All other masking (known secrets, display patterns)
  is the same in both modes. The server stores only the token's
  SHA-256, so every base64url run of 43+ characters is scanned with a 43-character sliding window and each window is
  hashed and compared with it: the token is masked/refused even if this process never saw it (after a restart, with
  cookie-only sessions) and even when glued to other base64url characters (`abc<token>def`). Only an exact hash match
  masks, so nothing else can be hit (0 false positives over a 20 MiB random base64url corpus, ~5 M hashes). A token
  found once is then kept in memory as an exact known value. Cost bound (`src/mask.ts`): only windows whose last
  character can end a token are hashed (the token's last character carries 4 bits: 1/4 of random text). Runs of **any
  length** are scanned; the only limit is `TOKEN_SCAN_BUDGET` = 1.5 M hashes per masking call (≈ 6 MiB of dense random
  base64url; tool outputs are far smaller). Measured on this box: ~18 MiB/s on dense random base64url, a 10 MiB worst
  case (all windows hashed) stops at the budget after ≈ 0.35–0.4 s, a 50 KB single run ~3 ms (~11 ms when every window is hashed).
  **Fail closed when the budget runs out** (logged in `logs/server.log` with lengths and offset only, at most one
  line per second): the display *and* the execution/storage path replace the base64url run where scanning stopped and
  every later run of 43+ characters with `[UNSCANNED]`; the tool-call secret check answers "contains a secret" (the
  call is refused); a user message that cannot be fully scanned is **rejected** with HTTP 400 instead of being stored
  (practically unreachable: messages are capped at 200 KB, far below the budget). Other cases: streamed bash output
  with no whitespace for 64 KB is released except a held-back tail (≥ 42 characters, moved back before any token or
  known secret it would split; that check hashes only the 84 characters around the cut, so the streamed text is
  hashed once, by the masking scan itself), so a token prefix is never emitted; display masking handles at most 1 MiB per string
  (the cut moves back so it never splits a base64url run or an occurrence of a known secret; the rest is shown as
  `[... N more characters not shown]`). When the `read` tool cuts a line longer than 50 KB mid-line, the base64url
  run ending at the cut loses its last (up to) 42 characters to `[CUT-REDACTED]`, since they may be the start of a
  token whose rest was cut off; a tail that is the start of a known secret (any characters) is replaced too. The
  tool's hint `sed -n 'Np' file | tail -c +M` is moved back by the masked bytes, so continuing from it shows them again
  (the note says so). The masking path re-checks `auth.json` at most once per second (the server also watches it, so
  a rotation applies at once). A corrupt `auth.json` (invalid JSON, no valid `tokenSha256`) keeps the previous token
  active and logs one warning per version of the file (never its content); at startup it is refused with its own
  message (not "no login token yet"); `piayn token` writes a new one.
  **Limits**: a token split across lines or pieces is not recognized (unless this process already knows it); the
  *rest* of a cut line, read separately (e.g. the suggested `sed … | tail -c +M`), starts with the token's remaining
  characters, which no hash can recognize; at most 1 MiB of one string is shown in the UI/logs. **Minimum length 16**: exact-value masking and refusal apply only to known values of at least 16
  characters (shorter ones would match ordinary text); a shorter `$ENV` header value or key is not masked, and startup
  logs a warning naming where it came from (never the value).
  - **Execution level / storage** (`maskExec`): **only those exact known values** are replaced. Applied before
    anything is persisted to SQLite and to everything the model sees or tools execute: user messages (before
    `submit`), model output (a wrapper around the pi-ai `Models` object masks each streamed partial, the final message,
    errors and compaction summaries; pi-durable stores only those), tool-call arguments, every tool result incl.
    `read` (an `afterTool` hook) and streamed bash output. No patterns and no heuristics, so code and fixtures survive
    write/read/edit/bash byte-for-byte: `sk-folding-cube` CSS classes, `--sk-spinner-color`, an `sk-video-processing`
    package name, the jwt.io sample JWT, a test `-----BEGIN PRIVATE KEY-----` fixture, `AKIAIOSFODNN7EXAMPLE`,
    `ghp_xxxx…`, `const token = getToken();`, `password = input()`, `` Authorization: Bearer ${t} ``,
    `apiKey: process.env.OPENAI_API_KEY,`, `export GITHUB_TOKEN=$GH_TOKEN`; bash commands are never rewritten.
  - **Tool calls carrying a known secret are refused.** If the model puts an exact known secret into tool arguments
    (write/edit content, `oldText`/`newText`, a bash command), the stored call has it masked and the call is **not
    executed**: the model gets `Tool call blocked: refused: arguments contain a secret value`, and `logs/server.log`
    records the tool name, session and reason (never the value). Nothing is silently written as `[REDACTED]`. The
    check walks every string inside the arguments (not their JSON text), so a secret containing `"` or `\` is caught.
    Limitation: only the literal value is recognized; a bash command that assembles the secret from pieces (quote
    splitting, concatenation, `base64 -d`, reading it from a file) cannot be detected.
  - **Display level** (`maskAll`): exact values + vendor-prefix patterns (`sk-…`, `sk-ant-…`, `ghp_…`,
    `github_pat_…`, `xox…`, `AKIA…`, `AIza…`, `glpat-…`, JWTs) + `Bearer`/`Basic` credentials + secrets in URLs
    (`scheme://user:password@host`, `?token=`/`key=`/`password=`… query parameters). Vendor patterns match real key
    shapes only (2.0c), so package and identifier names stay visible: `sk-ant-` needs `sk-ant-<kind><2 digits>-<20+>`;
    `sk-…` (also `sk-proj-`/`sk-svcacct-`/`sk-admin-`) and `github_pat_…` need a 20+ letters-and-digits run containing
    a digit (or 40+ characters mixing upper case, lower case and digits); `xox…-` needs a 6+ digit id or such a run.
    So `npm i sk-slider-component-for-react-native`, `pip install sk-learn-utils-extra-tools`,
    `sk-ant-design-system-icons-pack`, `xoxb-my-slack-bot-name-here`, `github_pat_token_expiry_warning_message_text`
    and an `sk-ant-xxxx…` placeholder are shown. `ghp_`/`gho_`…, `AKIA`, `AIza` and `glpat-` are unchanged (fixed
    prefixes that do not occur in words). Limit: an `sk-` key whose payload has no digit at all is not recognized
    by the pattern (exact known secrets are always masked). There is **no key=value
    guessing** (removed in 2.0a): `credentials: "same-origin"`, `password = hunter2-like-value` or
    `OPENAI_API_KEY=abc123` are shown as they are unless the value itself is vendor-shaped or a known secret.
    Used for the browser state/SSE, session titles and logs (patterns also match right after a `\n`-style escape, as
    in file content shown inside a JSON tool call). Every display regex is linear (a regression test runs each one and `maskAll` on
    194 worst-case 1 MiB inputs, e.g. `eyJ-` repeated: each < 1 s, measured ≤ 20 ms per regex and ≤ 100 ms for
    `maskAll`). So a JWT is recognized only where a token starts (text
    start, after whitespace, `=`, `:`, a quote, a `\n` escape…). **Limit**: a JWT glued right after a base64url character, e.g.
    `x-eyJ…` or `id_eyJ…` (one run), is not recognized on the display level.
    **PEM private keys are not masked** (removed in 1.9, user's decision): a `-----BEGIN … PRIVATE KEY-----` block,
    an orphan body or a header-less base64 run is shown, stored and streamed as it is, like any other file content
    (unless it contains an exact known secret). The 1 MiB display cut only keeps base64url runs (a possible login
    token) and known-secret occurrences whole. Live texts (an answer still streaming, a running tool's output) get the
    same `maskAll` as finished ones, so live and final agree.
    **Streaming**: the production streams (`StreamMasker` for bash output, `StreamingPrefix` for model text) run at
    the execution level (`maskExec`) and hold back only what a known secret or the login token needs (below). Bash
    output with no whitespace for `STREAM_HOLD_MAX` = 64 KiB is released except a short tail (see the token section
    above), so a stream holds at most 64 KiB + one chunk and output keeps flowing (256 MiB of key-like lines with no
    END: held ≤ ~200 characters, RSS flat, ~0.5 s; 64 MiB without whitespace: held ≤ 64 KiB, first output after
    128 KiB). 1 MiB of prose in 64-character steps: ~0.7 s through `StreamingPrefix`, ~30-50 ms through `StreamMasker`.
  - Streamed text and thinking hold back up to the last 128 characters (cut at whitespace) until more arrives or the
    stream ends, so a known secret split across chunks is still caught. The hold-back is at least the longest known
    secret minus one, and the cut never falls inside a known secret, so secrets that contain whitespace (a `Bearer …`
    header value from `"$VAR"`, a passphrase) are never released in pieces (live partials and live bash output alike). Each streamed block is masked incrementally
    (only the newly released part; 1 MiB in 4 KB steps: ~3 ms instead of ~200 ms). Streaming partials carry **no tool-call
    arguments** (an empty object until the call is complete; partial JSON could hold a secret's prefix); the completed
    call and the final message are exact-masked. Spilled full bash output lives only in `data/run/spill/`
    (700) and is deleted when the tool call ends.
  - **Tradeoff**: the server's own secrets never reach SQLite/WAL, the UI or logs. Anything else that merely looks
    like a credential (a vendor-shaped key in a file the agent reads, `db_password = hunter2xyz`, a JWT) **is stored
    in SQLite and sent to the model as is**; the UI and logs hide the vendor-shaped ones (`db_password = hunter2xyz`
    is shown too: no name-based guessing) (private keys are not hidden
    anywhere since 1.9). Correct code and working edits were chosen over
    pattern-guessing on the execution path. Keep real third-party credentials out of the work folder, or register
    them as known secrets, or use `--sandbox-net allowlist` (below).
- **bash sandbox** (bubblewrap): only `/usr`, a few `/etc` files and the workspace are visible; private
  pid/ipc/uts/user/cgroup **and network** namespaces; environment cleared to `PATH HOME LANG TERM TZ` (`HOME` =
  workspace) plus the proxy variables below. An empty tmpfs is mounted over each directory in the runtime mask list (the
  resolved `$PIAYN_HOME`, `~/.pi`, `~/.piayn`; missing ones skipped). Masks that contain the workspace are mounted
  before the workspace bind, all others after it, so a bind can never re-expose a mask. Timeout capped at 120 s, output
  tail capped at 16 KB / 400 lines.
- **Sandbox network** (`--sandbox-net proxy|allowlist|off`, env `PIAYN_SANDBOX_NET`, default `proxy`): the sandbox has its own
  network namespace with only `lo`, so host services (Docker on 2375, Chrome DevTools, X11 abstract sockets,
  CLIProxyAPI, anything on 127.0.0.1 or a private IP) are unreachable directly. In `proxy` mode the server runs an
  HTTP/CONNECT proxy (`src/netproxy.ts`) that listens **only on a unix socket** (`data/run/proxy/proxy.sock`, dir 700),
  bind-mounted into the sandbox at `/run/piayn/proxy.sock`. A tiny forwarder started by the sandbox entry script listens
  on `127.0.0.1:3128` **inside the sandbox's netns** (never on the host) and relays to the socket; `HTTP(S)_PROXY`,
  `http(s)_proxy`, `npm_config_proxy`, `npm_config_https_proxy` point at it. The proxy resolves the hostname once,
  checks every resolved address, and connects to exactly the checked IP (no re-resolution, so no DNS rebinding). It
  allows CONNECT to port 443, plain `http://` only to port 80 (one request per connection), and, **in `proxy` mode only**,
  CONNECT to port 80 for clients that tunnel `http://`; it never follows
  redirects (a redirect the client follows is a new, re-checked request). Denied: 0/8, 10/8, 100.64/10 (incl.
  Tailscale), 127/8, 169.254/16, 172.16/12, 192.168/16, 192.0.0/24, documentation/benchmark ranges, 224/4 and above
  (multicast, reserved, broadcast), `::`, `::1`, fc00::/7, fe80::/10, fec0::/10, ff00::/8, IPv4-mapped/compatible,
  NAT64 64:ff9b::/96 and 6to4 with a denied embedded IPv4, 64:ff9b:1::/48, Teredo, and the box's own addresses (read
  from the local interfaces), plus IPv6 100::/64 (discard), 2001:10::/28 (ORCHID) and 3fff::/20 (documentation). A
  hostname is denied if any of its addresses is (e.g. `localhost`, `localtest.me`). Hardening: DNS lookups time out
  after 5 s; the request head must arrive within 10 s (absolute deadline) and is capped at 16 KB cumulative; bare LF or
  bare CR line endings, `Transfer-Encoding` (with or without `Content-Length`), and anything but a single numeric
  `Content-Length` are rejected (400); a forwarded plain-HTTP request gets `Host` rewritten to the URL's host,
  hop-by-hop and `Proxy-*` headers dropped and `Connection: close`; exactly `Content-Length` body bytes are relayed.
  Closing the client destroys the upstream connection (also during DNS/connect). Deny responses are generic
  (`piayn proxy: destination not allowed` / `… bad request`); the reason and resolved IPs go only to `logs/proxy.log`,
  and `logs/server.log` gets a one-line summary per denial (`sandbox proxy denied <target>: <reason>`, no addresses).
  In `allowlist` mode the hostname must also be listed in `$PIAYN_HOME/sandbox-allowlist.txt` (re-read when it
  changes). Format: one entry per line, `#` comments and blank lines ignored, case-insensitive; `example.com` matches
  exactly that host; `*.example.com` matches subdomains only (not `example.com` itself); IP literals match only when
  listed exactly; a trailing dot (`example.com.`) is ignored on both the entry and the request; lines that are not a
  hostname, `*.suffix` or IP literal are skipped with a warning in `logs/server.log` and `logs/proxy.log`. The IP
  deny rules still apply to listed hosts (listing `127.0.0.1` or `localtest.me` does not open
  them). The default mode stays `proxy` (the single line `DEFAULT_SANDBOX_NET` in `src/sandbox.ts`).
  **Recommendation**: use `allowlist` when the work folder will hold `.env` files, credentials or private code: in
  `proxy` mode anything the agent can read it can also send to any public host. Limitation: the allowlist checks the
  hostname the client asks for (CONNECT target / URL host). **CONNECT to port 80 is refused in `allowlist` mode**
  (`CONNECT :80 refused in allowlist mode` in the logs): inside an opaque tunnel the client could send any `Host` to
  the same shared CDN IP and reach a site that is not listed; plain `http://` goes through the forward path instead,
  where `Host` is rewritten to the checked hostname. The TLS SNI inside a CONNECT :443 tunnel is not inspected, so an
  allowed CDN-fronted host can still be used for domain fronting over https to another site behind the same CDN; list
  narrow hosts, not broad CDN wildcards. In `off` mode there is no
  socket and no proxy: no network at all. No server credential is involved.
  Node: the box's `/usr/bin/node` (v20) ignores `HTTPS_PROXY` for built-in `fetch`. In `proxy`/`allowlist` mode the
  sandbox sets `NODE_OPTIONS=--require /run/piayn/node-proxy.cjs`, a preload that installs undici's
  `EnvHttpProxyAgent({ proxyTunnel: false })` as fetch's global dispatcher, using the undici copy npm already ships
  (`/usr/local/lib/node_modules/npm/node_modules/undici`; nothing installed, no network on load; silently skipped if
  absent). `https://` is tunnelled with CONNECT :443; `http://` is sent as a plain absolute-form request through the
  forward path (Host forced to the URL's host, one request per connection, `Connection: close`), so node `fetch`
  reaches public `http://` and `https://` hosts in both `proxy` and `allowlist` mode. Elsewhere, use undici's `ProxyAgent` or Node ≥ 24
  with `NODE_USE_ENV_PROXY=1`.
- **read / write / edit**: every path is first resolved with `realpath` on the host and must stay inside the workspace
  (`../`, absolute paths, `~`, symlinks and dangling symlinks pointing out are refused, with clear errors). The actual
  I/O then runs in a long-lived helper (`src/fs-helper.ts`, bundled at start) inside the same bwrap sandbox (no
  network), so a symlink swapped in after the check (TOCTOU) resolves inside the sandbox's mount namespace where host
  files do not exist. The helper refuses to open non-regular files (FIFO, socket, device) for read/write/append, so a
  FIFO can't hang it: the helper opens the path with `O_NONBLOCK`, `fstat`s that descriptor and, for whole-file reads,
  reads from the same descriptor (no swap between check and read). **Size cap**: one constant, `MAX_FILE_BYTES` =
  10 MiB (`src/fs-helper.ts`), for whole-file reads (`edit`, which then diffs the file in the server process) and for any
  single read window (the `read` tool already reads files in truncated windows; images are capped too). It is checked
  with `fstat` before any content is read, so a 300 MB file fails in milliseconds with `file_too_large` (edit:
  `Could not edit file: … Error code: file_too_large.`) and the server never holds or diffs it. Whole-file reads then
  read at most `MAX_FILE_BYTES + 1` bytes from that descriptor, so a file that grows after the `fstat` still fails
  with `file_too_large` instead of being read in full. Limitation (FIFO TOCTOU): a path swapped for a FIFO between the
  host-side check and the helper's open is still refused by `O_NONBLOCK` + `fstat`; in the worst case a call blocks
  until its 30 s deadline, then that helper is killed and replaced. Helpers form a small pool and each serves one call at a time (up to 8 busy, 2 kept warm), so a
  call that hits its 30 s deadline, or a helper that prints a line that is not valid JSON, only fails that call: that
  helper is killed and replaced while other calls carry on. Abnormal helper deaths in the last minute delay the next
  start (100 ms, doubling, max 5 s); a slot is reserved during that delay (never more than 8 helpers), a pool stopped
  meanwhile starts nothing, a helper that is not ready within 10 s is killed, and each failure counts once. A `read`
  tool reader (open/info/read/scan/close) **leases one helper exclusively** for its lifetime, so readers of concurrent
  sessions never share or mix helper state; the helper is released on close and killed on error, timeout, or when the reader has not been used for
  60 s (measured from its last call; logged as `fs binary reader <n> idle for 60s, reclaimed`). Using a closed or
  reclaimed reader fails with `reader is closed`. The `__sleep` and `__fds` test RPCs exist only in test builds of the helper. Tool calls run one at a time (`toolExecution: "sequential"`). Temp-file prefixes are confined too.
- **Crash safety for processes**: each sandbox leads its own process group and records `pid pgid starttime` in
  `data/run/pgids/`. `--die-with-parent` plus the private pid namespace kill every child and grandchild (including
  `setsid nohup …`) when the server dies. On startup, leftover groups are SIGKILLed only if the leader still has the
  recorded pgid and start time (a reused PID is never hit). Interrupted tool calls are not rerun; the model and the UI
  see "interrupted" (the UI derives it from pi-durable's tool-result diagnostics codes `interrupted`/`abandoned`;
  `aborted` shows as aborted). Unhandled rejections are logged (masked); an uncaught exception is logged (masked) and
  the process exits 70 so a supervisor restarts it cleanly. bwrap is resolved in one place (`PIAYN_BWRAP` or `PATH`,
  then `realpath`).
- **Single instance**: `flock(LOCK_EX|LOCK_NB)` on `data/piayn.lock`; the kernel releases it when the process dies, so a
  restart after `kill -9` is never blocked and a reused PID can't fake a live owner. A second live instance exits 3.

Limits: `/usr` is visible read-only. **Thinking blocks**: the raw thinking text is stored in SQLite (and resent to the
provider verbatim with its signature); it is masked only for display. Exception: if it contains an exact known secret,
the text is masked and the signature dropped. pi-ai replays an unsigned block as plain text, and Anthropic rejects a
thinking-enabled tool loop whose continued assistant turn lacks a signed thinking block (400), so piayn then sends the
**next requests of that tool loop with thinking off** (until the loop ends with an assistant message without a tool
call; a user steer inserted after a tool result does not end it, and assistant messages that ended in error or were
aborted are skipped, as pi-ai drops them from the request); other APIs are untouched. Limitation: a model whose
`thinkingLevelMap` in `models.json` has `"off": null` declares that thinking cannot be disabled, and pi-ai then keeps
thinking on even when piayn asks for it off, so for such a model that tool loop can fail with the provider's 400 (the
error is shown; an error does not end the loop, so further messages in that session can hit the same 400; start a new
session). Leave `off` unset (or a value) for Anthropic models. The UI shows streamed text up to
~128 characters behind the model.

## Web UI

Plain HTML/CSS/JS in `public/` (no build step, no framework, no external CDN or fonts; CSP stays `'self'` with no inline
script or style). Korean UI text. `index.html` loads `theme.js` (applies the saved theme before first paint), `lib.js`
(pure helpers, unit-tested under bun with a tiny fake DOM) and `app.js`; all three are content-hashed `immutable` assets.

- **Theme**: dark by default; the sidebar toggle switches to light and is remembered in `localStorage` (`piayn-theme`).
- **Layout**: 272px sidebar on desktop (the panel button collapses it); below 900px it is a drawer (menu button,
  scrim, Esc). `viewport-fit=cover` plus `env(safe-area-inset-*)` paddings keep the composer clear of notches/home bars.
- **Sessions**: title (from the first message; "새 세션" until there is one) and relative time in local time ("방금",
  "N분 전", "N시간 전", "어제 오후 11:20", "10월 3일", older years "2025. 12. 31."), grouped 오늘 / 어제 / 지난 7일 / 이전.
  **Cmd+K** (macOS) / **Ctrl+K** focuses the session search (opening the drawer on mobile); Enter opens the first match,
  Esc clears it. The relative times refresh every minute by changing only their text (focus, selection and the
  search box are untouched). The URL `#<id>` reopens a session on reload, also one older than the list (the list
  holds the 200 most recent; an id outside it is checked with `GET /api/sessions/<id>/state`). Only a **404** drops
  the `#id` (the newest session opens instead, and no event stream is opened for it); a **401** keeps it and shows
  the login form (the session opens after signing in); any other failure (network, 5xx) keeps it and shows an error
  instead of silently switching. When the hash changes again while the list or that check is still loading (fast
  back/forward), only the latest hash is opened. The header title follows the session's title as soon as it is known
  (from the first message, then from the list).
- **Chat log**: updated in place by item key (tool call id + offset), so open/closed cards, text selection and the
  scroll position survive the full state the server sends on every change; auto-scroll only while at the bottom.
- **Answers** are rendered as a small markdown subset (headings, lists, quotes, bold/italic/strike, inline code, fenced
  code blocks, links, hr, GFM tables) built only with `createElement`/text nodes, never by parsing HTML; links are http(s) only and
  open with `rel="noopener noreferrer"`. Tables: a header row plus a `---` / `:---` / `---:` / `:---:` delimiter row
  (same cell count), outer pipes optional, `\|` for a literal pipe, inline markdown in cells, short/long rows
  padded/truncated to the header; shown in a horizontally scrollable box; linear on huge input (more than 128
  columns stays text); while streaming, a table appears once its delimiter row is complete. Masking happens on the server before rendering, so the renderer sees
  `[REDACTED]` as ordinary characters: it is shown as that text, brackets included, and markdown around it applies
  as usual (`**[REDACTED]**` is bold, inside backticks or a fenced block it is code). Like any `[label](url)`,
  `[REDACTED](https://…)` becomes a link labelled "REDACTED"; a bare URL containing a masked part (e.g.
  `https://user:[REDACTED]@host/`, `?token=[REDACTED]`) is linked with the masked text in its href, never the
  secret. A bare URL is linked up to 2048 characters after `https://` (the rest stays text); a `"` ends it. Code blocks have a
  copy button: `navigator.clipboard` in a secure context, else (plain http on the Tailscale IP) a hidden textarea +
  `document.execCommand("copy")`.
- **Tool cards** (Lucide icons, verb, target, `L10–20` chip for ranged reads, `+N −M` for edit/write, status badge):
  collapsed once done, expanded while running and on error/interrupted; a card you toggled keeps your choice.
  `edit`/`write` show a line diff (up to 400 lines per hunk).
- **Working state**: a "생각 중…" shimmer while the agent is busy without streaming text or a running tool; a
  suggestion screen for an empty session; Stop replaces Send while the agent works (Enter sends, Shift+Enter is a
  new line, IME composition never sends).

## HTTP

Static: `index.html` (`no-cache`, ETag/304, not compressed), `/assets/app.<hash>.js|css` (`immutable`, brotli or gzip,
Vary), `/favicon.svg` and `/favicon.ico` (the same SVG). Browsers advertise `br` only over https, so on plain-http
Tailscale/loopback they get gzip; curl with `Accept-Encoding: br` gets brotli.
API and SSE responses are `Cache-Control: private, no-store`; SSE is never compressed.

| Route | |
|---|---|
| `POST /api/login` `{token}` / `POST /api/logout` | cookie session (`--auth token`; 404 with auth off) |
| `GET /api/me` | `{ok, auth, model, thinking, sandboxNet}`; the UI skips the login screen when it answers (always with auth off) |
| `GET /api/sessions` / `POST /api/sessions` | list / create sessions |
| `GET /api/sessions/:id/events` | SSE: full UI state on every change (from pi-durable `viewState` + `pi.live`) |
| `GET /api/sessions/:id/state` | the same state once |
| `POST /api/sessions/:id/messages` `{text, requestId?}` | send (steers a busy session); same `requestId` = same message |
| `POST /api/sessions/:id/abort` | stop |

## Tests

```bash
bun test tests/unit.test.ts     # no model calls, passes offline: home rules, sandbox, network isolation, TOCTOU race,
                                # reaper, flock, masking levels + look-alike fixtures, thinking guard, fs-helper pool,
                                # proxy framing/allowlist/DNS timeout. Internet tests (public HTTPS, allowlist 200s,
                                # node fetch preload) run only with PIAYN_TEST_NET=1 (qa.sh sets it). Server tests listen on
                                # PIAYN_TEST_PORT, else on a free loopback port picked at start (no fixed port)
scripts/qa.sh                   # everything against throwaway PIAYN_HOMEs and a server on PIAYN_QA_HOST:PIAYN_QA_PORT
                                # (default host 100.101.102.103; port PIAYN_QA_PORT/PIAYN_TEST_PORT or a free one, also used
                                # by the unit tests in step 1), once per auth mode (QA_MODES, default "off token": the
                                # default no-login mode first, then --auth token): stub model for all HTTP tests
                                # (PIAYN_STUB=1, no model calls), then ONE short real-model turn in the first mode
                                # (QA_SKIP_REAL=1 skips it)
bun scripts/smoke.ts ab         # Stage 0 smoke test (project-local data/, unsandboxed; kept for reference)
```
