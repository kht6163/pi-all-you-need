// `piayn --help`, `piayn help [command]` and `piayn <command> --help` (Stage 2.5v): one text per command, every option
// and the environment variables that stand in for them. A leaf module (bin/piayn.ts prints these before anything touches
// the filesystem). tests/cli.test.ts checks that every option bin/piayn.ts reads is listed under its command.

export const COMMANDS = ["serve", "init", "token", "import-pi-auth", "service", "version", "help"] as const;
export type Command = (typeof COMMANDS)[number];

const GLOBAL = `Global options:
  --home DIR      piayn's home (precedence: --home > $PIAYN_HOME > ~/.piayn); give it after the command
  -h, --help      show help (piayn help <command>, piayn <command> --help)
  -V, --version   print the version (package.json + git commit) and exit`;

const SERVE = `piayn serve [options]   (the default command)
  Start the web UI and API server.

Options:
  --host ADDR           bind address (default 127.0.0.1; env PIAYN_HOST). Loopback or a Tailscale address
                        (100.64.0.0/10, fd7a:115c:a1e0::/48), or PIAYN_ALLOW_HOST=<ip>; never a wildcard
  --port N              port (default 8788; env PIAYN_PORT). In use by another program: exit 4
  --auth off|token      off (default; env PIAYN_AUTH, alias "none"): no login, loopback/Tailscale peers only.
                        token: a login token is required (run \`piayn token\` first)
  --model REF           pin the model for every session: PROVIDER/ID, or a CLIProxyAPI model id (env PIAYN_MODEL;
                        default: the saved default)
  --thinking LEVEL      default reasoning level: off|minimal|low|medium|high|xhigh|max (env PIAYN_THINKING; default off;
                        each request uses the nearest level its model supports)
  --code-mode MODE      off|on|only|auto: overrides the saved code mode for this process (env PIAYN_CODE_MODE)
  --allowed-host LIST   extra Host header names to accept, NAME[:PORT][,...] (merged with env PIAYN_ALLOWED_HOSTS);
                        a name without a port means the bound port. A foreign Host gets 421
  --secure-cookie       mark the login cookie Secure (behind an HTTPS proxy; env PIAYN_SECURE_COOKIE=1)
  --no-supervise        run the server in this process only. By default serve is supervised: the server runs as
                        a child of this process, which starts it again on request (exit 75: Settings > General >
                        Restart server, POST /api/restart, SIGUSR2) or after a crash (backoff 1 s ... 30 s), and
                        stops with it on 0, 2, 3 or 4 or when its first start fails; as piayn's service (piayn
                        help service) it first stops what the old server left. Settings > General > Restart server
                        first checks that the new process could start (bun install when the dependencies changed);
                        if not, it says why. --supervise says the default again (the service units give it)

Dependencies: before it starts, serve compares this checkout's node_modules with its bun.lock and, when they
differ, runs bun install --frozen-lockfile here (not again for 10 minutes after one that failed; env
PIAYN_DEPS_INSTALL=off: never); when they still differ it exits 1 saying which packages. Installed with bun install -g
(npm or GitHub), it only looks for its own packages and never installs them: when one is missing it exits 1 with the
command that installs piayn again.
Signals: SIGINT, SIGTERM and SIGHUP stop the server gracefully (exit 0; supervised, the supervisor passes them on
and exits once the server has); SIGUSR2 restarts it (supervised only). Supervised, bun reads the .env files of the
folder you start in once, in the supervisor; the server gets that environment and reads none itself, so a restart
keeps it: after changing .env or serve's options, stop piayn (Ctrl+C) and start it again (the supervisor's log names
the .env keys that changed). With --no-supervise the server reads them itself.
Exit codes: 0 stopped, 1 error, 2 bad option, 3 the home is in use by another piayn, 4 the port is in use.
Environment: PIAYN_ALLOWED_ORIGINS (extra Origins, comma-separated), PIAYN_MODELS_JSON (a models.json managed
outside piayn), PIAYN_SESSION_CACHE=off (browsers keep opened sessions in each tab's memory only, not on the
device, and delete what they stored there).`;

const INIT = `piayn init [--import-pi [--force]]
  Create the home directory (700).

Options:
  --import-pi     copy Pi's ~/.pi/agent/models.json once (600). A literal apiKey is never copied: it becomes the
                  $CLIPROXYAPI_API_KEY reference; secret-looking header values become $PIAYN_HDR_<NAME> references
  --force         with --import-pi: overwrite an existing models.json`;

const TOKEN = `piayn token
  Create a new login token (printed once, stored hashed) and sign out every session. Only needed for --auth token.`;

const IMPORT = `piayn import-pi-auth [--providers ID,...] [--include-oauth] [--force]
  Copy entries of built-in providers from Pi's ~/.pi/agent/auth.json into data/credentials.json (600). Values are
  never printed. The server must be stopped (exit 3 while it runs).

Options:
  --providers ID,...  only these provider ids
  --include-oauth     also OAuth sign-ins: the refresh token is then SHARED with Pi, and whichever side refreshes first
                      makes the other sign in again
  --force             replace entries that are already stored`;

const SERVICE = `piayn service install [--force] [serve options]
piayn service start | stop | restart | status
piayn service logs [-f] [-n N]
piayn service uninstall [--force]
piayn service print [serve options]
  Run the server as a systemd user service (src/service.ts): the unit file piayn.service in
  $XDG_CONFIG_HOME/systemd/user (default ~/.config/systemd/user) starts
  \`<this bun> <this checkout>/bin/piayn.ts serve --supervise <serve options>\` in this checkout, with
  KillMode=mixed (every process the server started ends with the service: a stop's SIGTERM goes to serve --supervise,
  which stops the server and then what is left in its cgroup, as it does before it starts the server again, so a
  command you add to the unit, such as ExecStartPost=, is stopped then too; systemd SIGKILLs anything still there)
  and Restart=on-failure.
  It gets this shell's PATH and the PIAYN_* settings set here (no key: give those with systemctl --user edit piayn).
  As a service, the app's restart (Settings > General > Restart server) restarts the whole service, the supervisor too.
  bun link (once, in the checkout) gives the piayn command; it runs on the first bun on PATH, whose path the unit
  records (to have /usr/local/bin/bun there: /usr/local/bin/bun bin/piayn.ts service install ...).

  install     one command to a running service: refused while another piayn uses the same home (stop it
              first); writes the unit (one piayn wrote is replaced and the changed lines shown; another file
              only with --force), runs systemctl --user daemon-reload and systemctl --user enable --now piayn
              (enable and restart when it runs), and waits up to 30 s for the address to answer (else
              systemd's status and the last 30 log lines, exit 1). Run it again to change the options
  start       systemctl --user start piayn, then wait for the address as install does
  stop        systemctl --user stop piayn (it starts again at login, or boot, while it is enabled)
  restart     systemctl --user restart piayn, the supervisor too (after git pull and bun install), then wait
  status      systemctl --user status piayn, and whether its address answers
  logs        journalctl --user -u piayn: the last 200 lines (-n N), then what comes (-f)
              (start, stop, restart, status and logs pass systemctl's or journalctl's exit code on; a
              service that is not installed: exit 1)
  print       print the unit, write nothing
  uninstall   one command back: systemctl --user disable --now piayn, removes the unit (one piayn did not
              write only with --force), systemctl --user daemon-reload (and reset-failed when it had failed)

Serve options passed on (checked as serve checks them): --host ADDR, --port N, --auth off|token, --model REF,
  --thinking LEVEL, --code-mode MODE, --allowed-host LIST, --home DIR (made absolute), --secure-cookie;
  --supervise is always there. See piayn help serve.`;

const VERSION = `piayn version   (also: piayn --version, piayn -V)
  Print the version: package.json's version, the git commit of this checkout (when there is one; a GitHub install:
  the commit bun installed, with "github"; an npm install: "npm") and Bun's version.`;

const HELP = `piayn help [command]
  Show this help, or one command's.`;

const TEXT: Record<Command, string> = { serve: SERVE, init: INIT, token: TOKEN, "import-pi-auth": IMPORT, service: SERVICE, version: VERSION, help: HELP };

/** The help for one command, or the overview (every command, then the global options). */
export function helpText(cmd?: string): string {
  if (cmd && (COMMANDS as readonly string[]).includes(cmd)) return `${TEXT[cmd as Command]}\n\n${GLOBAL}\n`;
  const lines = [
    "piayn: Pi All You Need, a web coding harness for one person.",
    "",
    "Usage: piayn <command> [options]",
    "",
    "Commands:",
    "  serve            start the server (the default when no command is given)",
    "  init             create the home directory; --import-pi copies Pi's models.json",
    "  token            create a login token (for --auth token)",
    "  import-pi-auth   copy Pi's built-in provider sign-ins into piayn",
    "  service          run the server as a systemd user service (install, start, stop, restart, status, logs, uninstall)",
    "  version          print the version",
    "  help [command]   show help",
    "",
    GLOBAL,
    "",
    "Run `piayn help <command>` for a command's options.",
  ];
  return `${lines.join("\n")}\n`;
}

/** What argv asks for before any command runs: help (for a command or overall), the version, or nothing. */
export function earlyRequest(argv: readonly string[]): { help: string | undefined } | { version: true } | undefined {
  const first = argv[0];
  if (first === "help") return { help: argv[1] };
  if (first === "version" || first === "--version" || first === "-V") return { version: true };
  if (argv.includes("--help") || argv.includes("-h")) return { help: first && !first.startsWith("-") ? first : undefined };
  if (argv.includes("--version")) return { version: true };
  return undefined;
}
