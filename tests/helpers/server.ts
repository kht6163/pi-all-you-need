// A real piayn server for HTTP tests (Stage 3.0a): `bin/piayn.ts serve` in a child process, PIAYN_STUB=1 by default,
// on a free loopback port. Replaces the per-file startServer / freePort copies.
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { LINUX_PATH } from "../../src/platform/path-env.ts";
import { reapHostSessions, type Reaped } from "../../src/reap.ts";
import { NO_AGY } from "./agy.ts";
import { ACCOUNT_DIR_VARS, ROOT, SESSION_VARS, STUB_FAST, trackServer, trackStop } from "./env.ts";
import { poll, tail } from "./poll.ts";
import { serverFaults, setupLog, startsInFlight } from "./setup-log.ts";

/**
 * A started server: its URL and port, its process id (Stage 6.0f: a test that pauses it with SIGSTOP), its stop and output.
 * (Stage 10.6ai) `before`: the output of the starts tried before it on the same home (exit 4, startServer) — each ran its
 * start-up work before its bind failed (the reap of what a dead server left: "startup: reaped N" is in that output).
 */
export type Srv = { base: string; port: number; pid: number; stop: () => Promise<void>; log: () => string; before?: readonly string[] };

/**
 * Waits until a server's log has `want` (a part of a line, or a pattern) and returns the log then (Stage 5.4i). The log
 * is the child's stdout, read in its own loop: a line the server writes before it answers can come after the answer
 * (code rules §1, Stage 4.7v), so a check after an answer polls (tests/helpers/poll.ts) instead of reading once; a
 * timeout (default 10 s) shows the log's end. `s`: a Srv, or anything with log() (a spawnServe Proc: { log: p.out }).
 */
export function waitLog(s: { log: () => string }, want: string | RegExp, ms = 10_000): Promise<string> {
  const has = (l: string) => (typeof want === "string" ? l.includes(want) : l.search(want) !== -1);
  return poll(`the log line ${want}`, () => { const l = s.log(); return has(l) && l; }, { ms, last: () => tail(s.log(), 1200) });
}

/** A free loopback port: bind port 0, read it, close. (Another process can take it before the server binds: see startServer.) */
export function freePort(): number {
  const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const p = l.port;
  l.stop(true);
  return p;
}

// There is no default project: a test home gets one project, TEST_PROJECT = <home>/workspace (seeded in
// data/projects.json unless the test wrote its own), and sessions are created in it.
export const TEST_PROJECT = "ptestproj01";
export function seedTestProject(home: string) {
  const file = join(home, "data", "projects.json");
  if (existsSync(file)) return;
  mkdirSync(join(home, "data"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, "workspace"), { recursive: true });
  writeFileSync(file, JSON.stringify({ v: 1, projects: [{ id: TEST_PROJECT, path: realpathSync(join(home, "workspace")), name: "", color: null, createdAt: 1, lastUsed: 1 }] }), { mode: 0o600 });
}

export type ServerOptions = {
  /** PIAYN_HOME (--home). */
  home: string;
  /**
   * Extra environment over serverEnv's (process.env, PATH TEST_PATH, PIAYN_STUB=1, NO_GH, NO_PRICES, NO_CACHE_KEEPER, NO_MCP, NO_PUSH,
   * NO_SSH, NO_SYSTEMCTL, NO_SESSION, NO_LSP, hostHomeEnv(home), NO_ENDPOINTS, NO_PI_DIR, NO_AGY, NO_DEPS_INSTALL, NO_UPDATE, NO_SKILLS, NO_WEB); undefined unsets a variable. HOME is <home>/test-host-home unless
   * given (Stage 6.3a).
   */
  env?: Record<string, string | undefined>;
  /** Extra serve arguments (after --home/--host/--port). */
  args?: string[];
  /**
   * (Stage 10.9l, D547) serve runs supervised by default (a supervisor, the server its child). A test server is the one
   * process: --no-supervise is added (its pid is the server's, a signal reaches the server, no supervisor's lines)
   * unless `args` has --supervise or --no-supervise, or this is "default": no flag, serve's own default.
   */
  supervise?: "default";
  host?: string;
  /** A fixed port: no retry when it is in use. Without it a free port is picked (and picked again on exit 4). */
  port?: number;
  /** The bun binary to run bin/piayn.ts with. */
  bin?: string;
  /** (Stage 9.7a) spawnServe's bin/piayn.ts (default the checkout's): a copy in a stand-in checkout (tests/deps.test.ts). */
  script?: string;
  /** (Stage 7.4f) spawnServe's working folder (default this process's: the checkout). */
  cwd?: string;
  /** Seed TEST_PROJECT in the home before the start (seedTestProject). */
  seedProject?: boolean;
  /** (Stage 11.9l) spawnServe resolves at this line instead of "piayn listening" ("piayn port open": the port answers "starting"). */
  readyLine?: string;
  timeoutMs?: number;
  /**
   * How a port is picked when `port` is not given (default freePort; tests/helpers.test.ts hands out a busy one; Stage
   * 10.6ai: given freePort, tests/lifeline.test.ts learns the first try's port to take it during that try).
   */
  pickPort?: (free: () => number) => number;
  /**
   * (Stage 4.8b) Preload tests/helpers/lag-probe.ts: every event-loop stall of 200 ms or more is a `piayn-lag <ms> ms at
   * <time>` line in log() (the browser e2e servers: a failing step says whether its server stalled).
   */
  lagProbe?: boolean;
  /**
   * (Stage 11.6o) A test that makes a durable task fault or a promise go unhandled on purpose: its server's log may have
   * such lines (else the file fails at its end, serverFaults).
   */
  allowFaults?: boolean;
};

/**
 * (Stage 11.6o) The lines of a server's log that fail its test file: a piayn durable task that faulted (src/agent.ts
 * reportLine through onReport: a phase threw) or a promise nobody handled (src/server.ts installCrashHandlers). The
 * server logs both and goes on, so a test that went through such a path was green.
 */
export const FAULT_LINE = /^.*(?:pi-durable: task_faulted:.*\bpiayn\.|unhandledRejection:).*$/gm;
function noteFaults(o: Pick<ServerOptions, "home" | "allowFaults">, out: string): void {
  if (o.allowFaults) return;
  const lines = out.match(FAULT_LINE);
  if (lines) serverFaults.push(`server of home ${o.home}:\n${lines.join("\n")}`);
}

const ATTEMPTS = 3;

/** (Stage 10.9l, D547) The serve arguments a test gives, with --no-supervise unless it chose (ServerOptions.supervise). */
export function serveArgs(o: Pick<ServerOptions, "args" | "supervise">): string[] {
  const a = o.args ?? [];
  return o.supervise === "default" || a.includes("--supervise") || a.includes("--no-supervise") ? a : [...a, "--no-supervise"];
}

/**
 * (Stage 6.4g) In front of every test server: util-linux setpriv arms the parent-death signal, so a server goes (SIGTERM:
 * it stops as it would, its projects' sessions with it) when the test process that started it ends however it ends.
 * A test that failed before its own stop() (one that starts the server in its first test and stops it in its last)
 * left the server running for good, PPID 1, its home already removed (two such servers of tests/server-projects-http,
 * an hour old, Stage 6.4a's development). The same process (setpriv execs the server), so `pid` and signals are as before.
 */
const WITH_TEST: readonly string[] = existsSync("/usr/bin/setpriv") ? ["/usr/bin/setpriv", "--pdeathsig", "TERM", "--"] : [];

/**
 * (Stage 6.3c, wave 6.3 T0) Once a test server has exited, however it ended (stop(), a test's own kill, a crash, a
 * failed start): the sessions its projects' shells left running (src/host-shell.ts hostShellScript: a background child
 * once its command's shell has ended), recorded in <home>/data/run/pgids/host/<project id>/<pid>. The server kills them
 * when it stops (ProjectRunners.stop) and its next start does (src/reap.ts reapProcessGroups), but not a server that
 * died outright (SIGKILL, a crash), and a test home is never started again: reapHostSessions kills them here as that
 * next start would (never this test process's own session or group). Registered right after the spawn, so it runs
 * before stop() (or any later await of `exited`) goes on. (Stage 5.8i's sandboxes left with PPID 1 went with the
 * sandboxes, Stage 6.4a.)
 * (Stage 10.8b) When ps could not be used (it ran past its time on a loaded machine, or printed a partial table) the
 * reap decides nothing and keeps the pidfiles (`kept`): that is said on stderr in one line (the home and why), and it
 * reads again `waits` apart (1 s, 1 s; the lifeline's again-reads, Stage 10.7b, D533) with a second line for how that
 * ended — a later failure (a leftover process, a TMPDIR not empty) then says why. stop() waits for those reads. Only
 * this helper's reap: the server's own start reap is as designed (it keeps and leaves them to the next start).
 */
export const REAP_AGAIN_MS: readonly number[] = [1000, 1000];
export function reapAfterExit(p: { exited: Promise<unknown> }, home: string, o: {
  reap?: (root: string) => Reaped; waits?: readonly number[]; write?: (line: string) => void;
} = {}): Promise<void> {
  const reap = o.reap ?? ((root: string) => reapHostSessions(root));
  const write = o.write ?? ((line: string) => { process.stderr.write(`${line}\n`); });
  const once = (root: string): Reaped | undefined => { try { return reap(root); } catch { return undefined; } };
  return p.exited.then(async () => {
    let real = resolve(home);
    try { real = realpathSync(home); } catch {} // (the server's own: resolvePaths realpaths the home)
    const root = join(real, "data", "run", "pgids", "host");
    let r = once(root); // (at once, before stop() or a later await of `exited` goes on)
    if (!r?.kept) return;
    const waits = o.waits ?? REAP_AGAIN_MS;
    write(`piayn-test reap after a test server's exit (home ${home}): ${r.kept} — its sessions' processes not looked at; reading again ${waits.length} time(s)`);
    let n = 0;
    for (const ms of waits) {
      await Bun.sleep(ms);
      n++;
      r = once(root);
      if (!r?.kept) break;
    }
    write(r?.kept
      ? `piayn-test reap after a test server's exit (home ${home}): still ${r.kept} after ${n} more read(s) — what its sessions left may still run`
      : `piayn-test reap after a test server's exit (home ${home}): read on try ${n + 1} — killed ${r?.killed.length ?? 0}, pruned ${r?.pruned ?? 0}`);
  });
}

/**
 * Every test server's gh unless the test gives its own (Stage 3.3j): none (PR watch answers prw_gh_missing), and a gh
 * config folder that does not exist. A test server never reaches GitHub with the developer's signed-in gh, whatever
 * switches a test turns on; the PR watch tests pass the fake (tests/fixtures/fake-gh).
 */
export const NO_GH = { PIAYN_GH: "/nonexistent/piayn-test-gh", GH_CONFIG_DIR: "/nonexistent/piayn-test-gh-config" } as const;
/**
 * (Stage 6.4t, D352) Every test server's Pi folder unless the test gives its own: <HOME>/.pi/agent of its HOME (the
 * test home's test-host-home), never one PI_CODING_AGENT_DIR names in the developer's shell: the server reads that
 * folder's files for the masking (src/host-keys.ts).
 */
export const NO_PI_DIR = { PI_CODING_AGENT_DIR: undefined } as const;
/**
 * (Stage 6.4t–6.4u, D352) The Pi folder and the gh of a CLI run (piaynCli) unless the test gives its own: none. A CLI
 * run keeps the developer's HOME, so a `serve` that got as far as reading Pi's files and asking gh for its token (the
 * masking, src/host-keys.ts) would read the developer's and ask the developer's gh.
 */
export const NO_PI_DIR_CLI = { PI_CODING_AGENT_DIR: "/nonexistent/piayn-test-pi-agent", ...NO_GH } as const;
/**
 * Every test server's price list unless the test gives its own (Stage 3.4f): none (PIAYN_PRICES_URL set to off). A test server
 * never fetches models.dev; the price tests serve tests/fixtures/models-dev-mini.json from a loopback Bun.serve.
 */
export const NO_PRICES = { PIAYN_PRICES_URL: "off" } as const;
/**
 * Every test server's prompt cache warming unless the test gives its own (Stage 3.9w, D181, src/cache-keeper.ts): off
 * (PIAYN_CACHE_KEEPER=off). tests/cache-keeper.test.ts turns it on with the stub-cache model.
 */
export const NO_CACHE_KEEPER = { PIAYN_CACHE_KEEPER: "off" } as const;
/**
 * Every test server's MCP host side unless the test gives its own (Stage 3.7a, D143; docs/mcp-design.md §7.1): runtime
 * binaries that do not exist (no host node / npm / uv / docker is ever run), remote MCP limited to loopback (public
 * addresses refused), no registry lookup. Install tests name the committed fakes (tests/fixtures/fake-*) and
 * /usr/local/bin/bun; tests/helpers.test.ts checks every value a test gives.
 */
export const NO_MCP = {
  PIAYN_MCP_NODE: "/nonexistent/piayn-test-mcp-node",
  PIAYN_MCP_NPM: "/nonexistent/piayn-test-mcp-npm",
  PIAYN_MCP_UV: "/nonexistent/piayn-test-mcp-uv",
  PIAYN_MCP_DOCKER: "/nonexistent/piayn-test-mcp-docker",
  // (Stage 10.4c, D500) an npm / PyPI server without an exact version runs npx / uvx: never the host's
  PIAYN_MCP_NPX: "/nonexistent/piayn-test-mcp-npx",
  PIAYN_MCP_UVX: "/nonexistent/piayn-test-mcp-uvx",
  PIAYN_MCP_NET: "loopback",
  PIAYN_MCP_REGISTRY: "off",
} as const;
/**
 * Every test server's push remote unless the test gives its own (Stage 3.5e, D116): PIAYN_PUSH_REMOTE unset (a value
 * from the caller's shell is dropped). The push switch is off by default and NO_GH leaves the server no gh to sign a
 * push in, so a test server never pushes anywhere; a push test names a loopback git-http-backend
 * (tests/helpers/git-remote.ts) written out in full, `http://127.0.0.1:<port>/` (src/git-host.ts gitRemote takes nothing
 * else), and tests/helpers.test.ts checks every value a test gives.
 */
export const NO_PUSH = { PIAYN_PUSH_REMOTE: undefined } as const;
/**
 * Every test server's ssh unless the test gives its own (Stage 3.9a, D167): an ssh and an sftp that do not exist (no
 * host ssh ever runs: every SSH host is client_missing), no ssh config of the caller's, PIAYN_SSH_SELF unset, and no
 * SSH_AUTH_SOCK (the developer's agent never reaches a test server). An SSH test takes sshEnv(target) from
 * tests/helpers/ssh.ts (the fake ssh's wrapper or the private sshd); tests/helpers.test.ts checks that no other test
 * file gives these variables a value.
 */
/**
 * Every test server's language servers unless the test gives its own (Stage 3.9p, D176): none (PIAYN_LSP_DIR=off: no
 * server starts, the lsp tools answer that none is available, an edit gets no check). The LSP tests name a fixture of
 * fake servers (tests/helpers/lsp.ts lspFixture); a real typescript-language-server, basedpyright or rust-analyzer never
 * runs in a test.
 */
export const NO_LSP = { PIAYN_LSP_DIR: "off" } as const;
/** (Stage 6.3a) The folder of a test home that is its server's HOME and its host-mode commands' (hostHomeEnv). */
export const TEST_HOST_HOME = "test-host-home";
/** (Stage 6.3a) <home>/test-host-home (`home` resolved as the server's --home is). */
export const hostHomeOf = (home: string) => join(resolve(home), TEST_HOST_HOME);
/**
 * Every test server's HOME and the HOME of its host-mode projects' commands (PIAYN_HOST_HOME) unless the test gives its
 * own (Stage 4.7c, D220; Stage 6.3a, wave 6.3 T0): <home>/test-host-home, made here (700, the home too when it is
 * not there yet), so neither the server (os.homedir(): the folder picker's "~", fs-browse, MCP's protected paths, a
 * typed "~/x") nor a command run on this computer (its $HOME, "~", the file tools' "~/x", dotfiles a tool writes)
 * ever reaches the developer's HOME, and what a command writes there is the test home's, removed with it. Inside the
 * home: a project that holds it holds $PIAYN_HOME too, so no project guard (once host-mode.ts's, MCP's home folders) sees it
 * where it did not before. A test's own HOME replaces only the server's; tests/host-mode.test.ts names its own
 * PIAYN_HOST_HOME.
 */
export function hostHomeEnv(home: string): { HOME: string; PIAYN_HOST_HOME: string } {
  const h = hostHomeOf(home);
  mkdirSync(resolve(home), { recursive: true, mode: 0o700 });
  mkdirSync(h, { recursive: true, mode: 0o700 });
  return { HOME: h, PIAYN_HOST_HOME: h };
}
/**
 * Every test server's OpenAI-compatible endpoints unless the test gives its own (Stage 4.7q, D229, src/endpoints.ts):
 * loopback addresses only (a public or LAN endpoint is refused), so a test never reaches a model server on the
 * internet; the endpoint tests run a fake OpenAI server on 127.0.0.1 (Bun.serve).
 */
export const NO_ENDPOINTS = { PIAYN_ENDPOINT_NET: "loopback" } as const;
/**
 * (Stage 12.4g, D637) Every test server's web tools refuse every request (src/webtools/limits.ts webNet: "off" is a pin,
 * read without PIAYN_STUB), so a test never reaches the internet; the web tool tests open their loopback fixture's port
 * with PIAYN_WEB_NET=loopback:<port> (a tests' knob: PIAYN_STUB=1 only).
 */
export const NO_WEB = { PIAYN_WEB_NET: "off" } as const;
/**
 * (Stage 12.3g, D627) No short alias of a session's temporary folder (src/session-tmp.ts aliasBases): a test server never
 * makes links in the account's $XDG_RUNTIME_DIR or /tmp; a test that wants them gives its own folder.
 */
export const NO_TMP_ALIAS = { PIAYN_TMP_ALIAS_BASES: "" } as const;
export const NO_SSH = {
  PIAYN_SSH: "/nonexistent/piayn-test-ssh",
  PIAYN_SFTP: "/nonexistent/piayn-test-sftp",
  PIAYN_SSH_CONFIG: undefined,
  PIAYN_SSH_SELF: undefined,
  SSH_AUTH_SOCK: undefined,
} as const;
/**
 * Every test server's and CLI run's systemctl and journalctl unless the test gives its own (Stage 6.7a, D362;
 * src/service-ctl.ts): programs that do not exist (`piayn service ...` and a supervisor that would restart its unit get
 * "not there"), and no PIAYN_SERVICE_UNIT. A service test takes the fake's wrappers from tests/helpers/systemctl.ts
 * fakeSystemd; tests/service-ctl.test.ts checks that no other test file gives these variables a value. (Behind it:
 * NO_SESSION, so even the real systemctl could not reach the user manager.)
 */
export const NO_SYSTEMCTL = { PIAYN_SYSTEMCTL: "/nonexistent/piayn-test-systemctl", PIAYN_JOURNALCTL: "/nonexistent/piayn-test-journalctl", PIAYN_SERVICE_UNIT: undefined } as const;
/** (Stage 10.5i, D516) macOS's the same way: no launchctl (tests/helpers/launchctl.ts gives the fake's), no check's label or agents folder. */
export const NO_LAUNCHCTL = { PIAYN_LAUNCHCTL: "/nonexistent/piayn-test-launchctl", PIAYN_SERVICE_LABEL: undefined, PIAYN_LAUNCH_AGENTS_DIR: undefined } as const;
/**
 * (Stage 9.7a, D454) Every test server's and CLI run's dependency install unless the test gives its own: none (a start
 * or restart whose node_modules differ from bun.lock says so instead of running the real `bun install`). A test of the
 * install gives a fake program's absolute path (taken with PIAYN_STUB=1 only: src/deps.ts installCommand).
 */
export const NO_DEPS_INSTALL = { PIAYN_DEPS_INSTALL: "off" } as const;
/**
 * (Stage 10.9o, D548) Every test server's and CLI run's update check unless the test gives its own: none
 * (PIAYN_UPDATE_SOURCE set to off — no GitHub request, no update). A stub server with no value checks nothing either; the update
 * tests name tests/helpers/fake-github.ts's loopback URL (taken on a stub server only), and tests/helpers.test.ts checks
 * every value a test gives.
 */
export const NO_UPDATE = { PIAYN_UPDATE_SOURCE: "off" } as const;
/**
 * (Stage 11.1c, D560) Every test server's and CLI run's skill installs unless the test gives its own: git from loopback
 * addresses only (PIAYN_SKILLS_GIT=loopback, taken on a stub server only: tests/helpers/git-remote.ts's
 * git-http-backend on 127.0.0.1, http too), no automatic update check, no npx skills CLI (Stage 11.1d). Never GitHub;
 * tests/helpers.test.ts checks the values.
 */
export const NO_SKILLS = { PIAYN_SKILLS_GIT: "loopback", PIAYN_SKILLS_CHECK: "off", PIAYN_SKILLS_CLI: "off" } as const;

/**
 * Every test server's login session unless the test gives its own (Stage 6.3b, wave 6.3 T0): none of the developer's
 * session variables (tests/helpers/env.ts SESSION_VARS: D-Bus and gh's keyring behind it, XDG_RUNTIME_DIR, an ssh or
 * gpg agent, a keyring, Kerberos, a display, tmux). A server passes XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS and
 * SSH_AUTH_SOCK on to its host-mode projects' commands (src/host-shell.ts HOST_ENV_PASS, the product's choice for the
 * owner's sign-ins): a test server has none to pass. piaynCli unsets them too.
 */
export const NO_SESSION: Readonly<Record<(typeof SESSION_VARS)[number], undefined>> = Object.freeze(Object.fromEntries(SESSION_VARS.map((k) => [k, undefined])) as Record<(typeof SESSION_VARS)[number], undefined>);
/** (Stage 10.6b) Every test server's and piaynCli's XDG base folders unless the test gives its own: none (tests/helpers/env.ts ACCOUNT_DIR_VARS). */
export const NO_ACCOUNT_DIRS: Readonly<Record<(typeof ACCOUNT_DIR_VARS)[number], undefined>> = Object.freeze(Object.fromEntries(ACCOUNT_DIR_VARS.map((k) => [k, undefined])) as Record<(typeof ACCOUNT_DIR_VARS)[number], undefined>);

/**
 * (Stage 7.8a, D408) Every test server's Bun transpiler cache unless the test gives its own: one folder of the checkout
 * (absolute: src/search-path.ts keeps the variable for piayn's own children only when it is), shared by all the test
 * servers of a run and the runs after it. Without it each server's HOME is its test home's test-host-home, so each
 * wrote a cold cache of its own (about 5.6 MB and 0.2 s of CPU at every start).
 */
export const TEST_TRANSPILER_CACHE = { BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(ROOT, "node_modules", ".cache", "piayn-test-transpiler") } as const;

/**
 * (Stage 8.1b, D414) Every test server's web build cache unless the test gives its own (or the run named one): one folder
 * of the checkout, shared by the run's servers (scripts/test-run.ts TEST_WEB_CACHE builds it once before the run; a file
 * run alone has its first server build it under the folder's lock, src/web-build.ts) and outside the run's TMPDIR.
 */
export const TEST_WEB_CACHE = { PIAYN_WEB_CACHE: process.env.PIAYN_WEB_CACHE || join(ROOT, "node_modules", ".cache", "piayn-web") } as const;
/**
 * (Stage 12.1k) Every test server skips its start's ps check (src/server.ts psProblem: a synchronous ps of every process
 * for a warning no test reads); a test of that warning gives `PIAYN_NO_PS_CHECK: undefined`.
 */
export const NO_PS_CHECK = { PIAYN_NO_PS_CHECK: "1" } as const;

/**
 * (Stage 11.6o) Every test server's and CLI run's PATH unless the test gives its own: the bun's folder, git's, then the
 * system's (Linux LINUX_PATH, macOS its base folders) — never the developer's or the runner's ~/.cargo/bin, ~/.local/bin,
 * nvm: a tool there changed what the server did (a runner's git-lfs, 10.6b; macOS /etc/profile, 10.6e; a runner's
 * cargo, 11.5a), seen only on CI. A test that needs a tool puts its folder (a fake's, or Bun.which's) in front.
 */
const gitBin = Bun.which("git");
export const TEST_PATH = [...new Set([dirname(process.execPath), ...(gitBin ? [dirname(gitBin)] : []),
  ...(process.platform === "darwin" ? "/usr/bin:/bin:/usr/sbin:/sbin" : LINUX_PATH).split(":")])].join(":");

/**
 * The environment of a test server (startServer, spawnServe): process.env, PATH TEST_PATH, PIAYN_STUB=1, the stub's speed (STUB_FAST:
 * at once, Stage 7.8a), the NO_* defaults (NO_PS_CHECK too), the shared transpiler cache and web build cache, then the test's `env` (undefined unsets a
 * variable).
 */
export function serverEnv(home: string, env: Record<string, string | undefined> = {}): Record<string, string> {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, PATH: TEST_PATH, PIAYN_STUB: "1", ...STUB_FAST, ...TEST_TRANSPILER_CACHE, ...TEST_WEB_CACHE, ...NO_PS_CHECK, ...NO_GH, ...NO_PRICES, ...NO_CACHE_KEEPER, ...NO_MCP, ...NO_PUSH, ...NO_SSH, ...NO_SYSTEMCTL, ...NO_LAUNCHCTL, ...NO_SESSION, ...NO_ACCOUNT_DIRS, ...NO_LSP, ...hostHomeEnv(home), ...NO_ENDPOINTS, ...NO_PI_DIR, ...NO_AGY, ...NO_DEPS_INSTALL, ...NO_UPDATE, ...NO_SKILLS, ...NO_TMP_ALIAS, ...NO_WEB, ...env })) if (v !== undefined) e[k] = v;
  return e;
}

/**
 * Starts `piayn serve` and waits for its "piayn listening" line. A picked port can be taken by another process
 * between freePort() and the server's bind: the server then exits 4 (PortInUse) and the start is tried again on a new
 * port. A fixed `port`, or PIAYN_TEST_PORT in the environment (scripts/qa.sh pins the port), is never swapped: exit 4
 * is an error then.
 * (Stage 10.7e) A start of a second or more is a `piayn-setup` line with PIAYN_TEST_SETUP_LOG=1 (tests/helpers/setup-log.ts);
 * one still waiting when its file ends (a setup hook's timeout) is named with its output so far, always.
 */
export async function startServer(o: ServerOptions): Promise<Srv> {
  const retry = o.port === undefined && !process.env.PIAYN_TEST_PORT;
  const before: string[] = [];
  const t0 = performance.now();
  for (let attempt = 1; ; attempt++) {
    const port = o.port ?? (o.pickPort ? o.pickPort(freePort) : freePort());
    const r = await startOnce(o, port);
    if ("srv" in r) {
      setupLog(`startServer${attempt > 1 ? ` (${attempt} tries)` : ""}`, performance.now() - t0);
      return before.length ? { ...r.srv, before } : r.srv;
    }
    if (r.code === 4 && retry && attempt < ATTEMPTS) { before.push(r.out); continue; }
    throw new Error(`server did not start (exit ${r.code}): ${r.out.slice(-600)} ${r.err.slice(0, 600)}`);
  }
}

async function startOnce(o: ServerOptions, port: number): Promise<{ srv: Srv } | { code: number | null; out: string; err: string }> {
  const host = o.host ?? "127.0.0.1";
  if (o.seedProject) seedTestProject(o.home);
  const e = serverEnv(o.home, o.env);
  const probe = o.lagProbe ? ["--preload", join(import.meta.dir, "lag-probe.ts")] : [];
  const p = Bun.spawn([...WITH_TEST, o.bin ?? process.execPath, ...probe, join(ROOT, "bin/piayn.ts"), "serve", "--home", o.home, "--host", host, "--port", String(port), ...serveArgs(o)],
    { env: e, stdout: "pipe", stderr: "pipe" });
  const tracked = trackServer(o.home, p);
  const reaped = reapAfterExit(p, o.home);
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + (o.timeoutMs ?? 30000);
  // one read at a time: a read left pending when the timer wins gets the next chunk, so it is awaited again,
  // never replaced (a new read() would drop that chunk: the "listening" line lost, the server alive but unseen)
  let pending: Promise<any> | undefined;
  let ended = false;
  // (Stage 10.7e) named at the file's end while it waits (tests/helpers/setup-log.ts startsLeft)
  const waiting = { what: "startServer", home: o.home, port, since: Date.now(), out: () => out };
  startsInFlight().add(waiting);
  try {
    while (!out.includes("piayn listening") && Date.now() < until) {
      const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
      if (got === null) continue;
      pending = undefined;
      const { value, done } = got;
      if (done) { ended = true; break; }
      if (value) out += dec.decode(value);
    }
  } finally {
    startsInFlight().delete(waiting);
  }
  if (!out.includes("piayn listening")) {
    if (!ended) p.kill("SIGKILL");
    // stdout closed: the server is exiting (wait for its code; kill it if it lingers)
    const code = await Promise.race([p.exited, Bun.sleep(5000).then(() => { p.kill("SIGKILL"); return p.exited; })]);
    const err = await new Response(p.stderr as any).text().catch(() => "");
    return { code: ended ? code : null, out, err };
  }
  // (Stage 11.6o) its whole output read: its fault lines noted (however it ended); stop() waits for it
  const read = (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} noteFaults(o, out); })();
  const base = `http://${host.includes(":") ? `[${host}]` : host}:${port}`;
  // (stop: SIGCONT first, Stage 6.0f: a server a test left stopped with SIGSTOP would never take the SIGTERM)
  return { srv: { base, port, pid: p.pid, log: () => out, stop: () => trackStop(tracked, async () => { try { p.kill("SIGCONT"); } catch {} p.kill("SIGTERM"); await p.exited; await reaped; await Promise.race([read, Bun.sleep(5000)]); }) } };
}

export type Proc = { p: ReturnType<typeof Bun.spawn>; port: number; base: string; out: () => string };

/**
 * `piayn serve` (PIAYN_STUB=1) as a raw child process, for tests that signal it, read its exit code or run --supervise
 * (or serve's default, supervised: `supervise: "default"`; else --no-supervise, ServerOptions.supervise):
 * stdout and stderr together in out(). Resolves once it printed "piayn listening" or exited (or after `timeoutMs`;
 * the caller's own wait then fails). Like startServer, a picked port that another process (a parallel test worker)
 * takes before the bind (exit 4) is picked again; a fixed `port` (or PIAYN_TEST_PORT in the environment) is not.
 */
export async function spawnServe(o: Omit<ServerOptions, "host" | "seedProject">): Promise<Proc> {
  const retry = o.port === undefined && !process.env.PIAYN_TEST_PORT;
  for (let attempt = 1; ; attempt++) {
    const port = o.port ?? (o.pickPort ? o.pickPort(freePort) : freePort());
    const e = serverEnv(o.home, o.env);
    const p = Bun.spawn([...WITH_TEST, o.bin ?? process.execPath, o.script ?? join(ROOT, "bin/piayn.ts"), "serve", "--home", o.home, "--host", "127.0.0.1", "--port", String(port), ...serveArgs(o)],
      { env: e, stdout: "pipe", stderr: "pipe", ...(o.cwd ? { cwd: o.cwd } : {}) });
    trackServer(o.home, p);
    void reapAfterExit(p, o.home);
    let out = "";
    const dec = new TextDecoder();
    for (const s of [p.stdout, p.stderr]) (async () => { try { for await (const c of s as ReadableStream<Uint8Array>) out += dec.decode(c); } catch {} })();
    let code: number | null = null;
    p.exited.then((c) => { code = c; });
    const until = Date.now() + (o.timeoutMs ?? 30000);
    while (code === null && !out.includes(o.readyLine ?? "piayn listening") && Date.now() < until) await Bun.sleep(20);
    if (code === 4 && retry && attempt < ATTEMPTS) continue;
    return { p, port, base: `http://127.0.0.1:${port}`, out: () => out };
  }
}

/**
 * Runs `bin/piayn.ts <args>` to completion (Stage 3.0q): `env` over process.env (undefined unsets; PIAYN_STUB is not
 * added; Stage 6.3b: NO_SESSION; Stage 6.4t: NO_PI_DIR_CLI; Stage 6.7a: NO_SYSTEMCTL; Stage 11.6o: PATH TEST_PATH), in `cwd`. Returns the exit code,
 * stdout + stderr, and stderr alone.
 */
export function piaynCli(args: string[], env: Record<string, string | undefined> = {}, cwd?: string): { code: number | null; out: string; err: string } {
  const r = Bun.spawnSync([process.execPath, join(ROOT, "bin/piayn.ts"), ...args], { env: cliEnv(env), cwd });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString(), err: r.stderr.toString() };
}
/** piaynCli without blocking (Stage 11.4g: unit-auth's copy): several CLI runs can go at once. */
export async function piaynCliAsync(args: string[], env: Record<string, string | undefined> = {}, cwd?: string): Promise<{ code: number | null; out: string; err: string }> {
  const p = Bun.spawn([process.execPath, join(ROOT, "bin/piayn.ts"), ...args], { env: cliEnv(env), cwd, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out: out + err, err };
}
function cliEnv(env: Record<string, string | undefined>): Record<string, string> {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, PATH: TEST_PATH, ...NO_SESSION, ...NO_ACCOUNT_DIRS, ...NO_PI_DIR_CLI, ...NO_SYSTEMCTL, ...NO_LAUNCHCTL, ...NO_DEPS_INSTALL, ...NO_UPDATE, ...NO_SKILLS, ...env })) if (v !== undefined) e[k] = v;
  return e;
}
