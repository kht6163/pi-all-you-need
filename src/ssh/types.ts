/**
 * SSH remote projects: the contract (Stage 3.9a, D159, D167; the wiki's SSH remote projects design, §2, §4, §5, §6) that
 * every later SSH stage builds on — host ids and the stored host (`data/ssh/hosts.json`), the destination / user / port
 * rules, the host states and their reasons, the fixed limits, the full list of error codes (`SSH_ERRORS`, i18n
 * `err.<code>`; a host reason is the code `ssh_<reason>`, and `deny.ssh_<reason>` on a project row), the remote helper's
 * modes and frame types, the channel interface the transport (3.9c) gives the helper client (3.9d), and the SSE payloads.
 *
 * Types and constants only: no runtime code and no import. Later stages use only the codes listed here; a new one goes
 * through log-pending and the integrator, together with its texts in the four dictionaries (public/i18n/*.js, section
 * "ssh"), so that no track edits the dictionaries on its own (review I12).
 */

// ---- environment (tests and the owner's overrides; §5.1, §10)

/**
 * The server's environment variables for SSH. `bin` / `sftp`: an absolute path to the ssh / sftp client (the owner's
 * pick, or the test fakes; unset: the first one on PATH). `config`: an absolute path given to every call that reads a
 * config (`-F`). `self`: "allow" lets a host be this machine (the fake ssh and the private sshd are; tests only — the
 * CLI never documents it, tests/helpers.test.ts keeps it out of bin/ and public/).
 */
export const SSH_ENV = { bin: "PIAYN_SSH", sftp: "PIAYN_SFTP", config: "PIAYN_SSH_CONFIG", self: "PIAYN_SSH_SELF" } as const;

// ---- files (§4.1, §4.1b, §4.2; under $PIAYN_HOME)

export const SSH_PATHS = {
  /** the hosts (600, its folder 700) */
  hosts: "data/ssh/hosts.json",
  /** the remote projects (600): a second file of ProjectStore, so an older binary never reads them as local folders */
  projects: "data/ssh/projects.json",
  /** the host keys the owner trusted in the UI (600; Q8) */
  knownHosts: "data/ssh/known_hosts",
  /** control sockets, pidfiles, askpass, scan temp files (700, cwd of every ssh spawn) */
  run: "data/run/ssh",
} as const;
/** The remote account's folder for piayn (relative to its home: sshd starts commands there on every OS). */
export const SSH_REMOTE_CACHE = ".cache/piayn";

// ---- ids, names and the destination (§4.1, §4.3)

/** A host's immutable id ("h" + 10 of [a-z0-9], the shape of PROJECT_ID / MCP_ID): file names, socket names, keys. */
export const SSH_HOST_ID = /^h[a-z0-9]{10}$/;
/** A host's display name: 1-40 characters, no control characters (checked with SSH_HOST_NAME_MAX). */
export const SSH_HOST_NAME_MAX = 40;
/**
 * A destination: an alias of ~/.ssh/config or a host name / address, with at most one "user@" (1-255 characters, not
 * starting with "-"). No "%" (ssh expands tokens in it; T6), no blank, control character, "/", quote, "$", backtick,
 * "\" or "!": it goes into a ProxyCommand string unquoted (the ProxyJump chain, §5.3). IPv6 literals go through a
 * config's HostName.
 */
export const SSH_DEST = /^[A-Za-z0-9_][A-Za-z0-9._@:+-]*$/;
export const SSH_DEST_MAX = 255;
/** An optional login name (`-l`): Windows' DOMAIN\user and user@domain go through a config's User. */
export const SSH_USER = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;
/**
 * A runtime the owner names (`runtime`): an absolute posix or Windows path of plain characters (§6.2). The posix one
 * goes unquoted into /bin/sh's for-list (probeCommand), inside double quotes (helperCommand) and single quotes (the
 * env-dump line) for sh, bash, zsh, fish and tcsh: none of its characters is special in any of them. "@" (Stage 10.6j,
 * D525: Homebrew's .../Cellar/node@24/24.22.3_2/bin/node) is special only after "$" or before "(", both refused.
 */
export const SSH_RUNTIME_POSIX = /^\/[A-Za-z0-9/._+@-]{1,255}$/;
export const SSH_RUNTIME_WIN32 = /^[A-Za-z]:\\[A-Za-z0-9\\ ._()+-]{1,255}$/;

// ---- the stored host (data/ssh/hosts.json, §4.1)

export type SshOs = "linux" | "darwin" | "windows";
export const SSH_OSES = ["linux", "darwin", "windows"] as const satisfies readonly SshOs[];
/** How the server handles the host's path strings (§7.8): posix for Linux and macOS, win32 for Windows. */
export type SshFlavor = "posix" | "win32";
/** The account's login shell kind, which picks the remote command templates (§6.2). */
export type SshShellFamily = "posix" | "cmd" | "powershell";
/** Windows only (Q13): the shell of the bash tool and "!cmd"; auto = Git for Windows bash, else pwsh 7, else Windows PowerShell 5.1. */
export type SshShellChoice = "auto" | "bash" | "pwsh" | "powershell";
export const SSH_SHELL_CHOICES = ["auto", "bash", "pwsh", "powershell"] as const satisfies readonly SshShellChoice[];
export type SshRuntimeKind = "bun" | "node";

/** The last probe of a host (for display and the ssh_host section; it never decides what is safe). */
export type SshPlatform = {
  os: SshOs;
  arch: string;
  flavor: SshFlavor;
  /** the remote account's home (posix or Windows path) */
  home: string;
  family: SshShellFamily;
  /** the shell the bash tool runs: "bash", "sh", "pwsh" or "powershell" */
  shell: string;
  runtime: { kind: SshRuntimeKind; path: string; version: string };
};

export type SshHost = {
  id: string;
  name: string;
  /** an alias or host name (SSH_DEST); immutable: a new destination is a new host (the confirm dialog's summary changes) */
  dest: string;
  /** -l (only when dest has no "user@") */
  user?: string;
  /** -p */
  port?: number;
  /** an absolute runtime path: no search when set */
  runtime?: string;
  /** the channel budget (SSH_LIMITS.channels), default 8 (sshd's MaxSessions 10 - 2) */
  channels?: number;
  /** minutes a master with no channel stays up (SSH_LIMITS.idleMin), default 10 */
  idleMin?: number;
  /** Windows only (Q13) */
  shell?: SshShellChoice;
  /**
   * (Stage 10.6r, D527) macOS only: false — no keychain question when a person first uses a connection whose login
   * keychain is locked (the card's button stays); absent: asked
   */
  keychainAsk?: false;
  /** the last probe's platform (display; the path flavor) */
  platform?: SshPlatform;
  /**
   * (Stage 10.6v, D529) the OS the host was first seen as (set by the first probe; a file from before has its stored
   * platform's OS): the keychain's features are a host's pinned darwin alone. A probe that says another OS keeps it (and
   * drops keychainTrust); the owner moves it in the edit (acceptOs).
   */
  osPin?: SshOs;
  /**
   * (Stage 10.6v, D529) the owner said they trust this host's account with the Mac's password (its keychain dialog's box,
   * saved once an answer that carried it unlocked): `at` then, `target` the account it was for (src/ssh/hosts.ts
   * trustTarget: an approve that changes it, or another OS, drops it; the edit turns it off).
   */
  keychainTrust?: { at: number; target: string };
  /** the `ssh -G` summary hash the owner approved (§5.3: a master compares it every time it starts) */
  approved: string;
  createdAt: number;
  /** the peer address that added it (logged; auth off has no user) */
  addedBy: string;
};
export type SshHostsDoc = { v: 1; serverId: string; hosts: SshHost[] };

// ---- states and reasons (§5.5)

export const SSH_HOST_STATES = ["off", "idle", "connecting", "auth", "ready", "failed", "latched"] as const;
export type SshHostState = (typeof SSH_HOST_STATES)[number];
/** Reasons of `failed`: retried after a backoff (2 s, 4 s ... 60 s) on the next request. */
export const SSH_FAILED_REASONS = ["unreachable", "timeout", "dns", "helper_failed"] as const;
/** Reasons of `latched`: the owner has to act (the settings tab says what to do). */
export const SSH_LATCHED_REASONS = [
  "auth_failed", "host_key_unknown", "host_key_changed", "config_error", "config_changed", "client_missing", "client_too_old",
  "runtime_missing", "runtime_too_old", "os_unsupported", "socket_path_long", "remote_is_server", "auth_needed",
  "sftp_unavailable",
] as const;
export type SshReason = (typeof SSH_FAILED_REASONS)[number] | (typeof SSH_LATCHED_REASONS)[number];
export const SSH_REASONS = [...SSH_FAILED_REASONS, ...SSH_LATCHED_REASONS] as const;
/** The code of a host reason (an operation's error, a project row's reason, i18n `err.<code>` / `deny.<code>`). */
export type SshReasonCode = `ssh_${SshReason}`;
/** A remote project row's reasons besides its host's (the switch is off; its host was removed). project_missing / project_replaced are the local ones. */
export const SSH_ROW_REASONS = ["ssh_off", "ssh_no_host"] as const;

// ---- limits (§4, §5, §6; fixed)

export const SSH_LIMITS = {
  /** hosts in hosts.json */
  hosts: 32,
  /** a host's channel budget: default, range; 2 slots are kept for short work (fs helper starts, runs of <= 10 s) */
  channels: { default: 8, min: 1, max: 64 },
  shortSlots: 2,
  shortRunMs: 10_000,
  /** long runs (bash, !cmd, goal check) of one session at a time */
  longRunsPerSession: 3,
  /** waiting for a channel before the request fails with ssh_busy (the host state does not change) */
  channelWaitMs: 30_000,
  /** a "Session open refused by peer" lowers the host's working limit by one, down to this */
  channelsFloor: 3,
  /** master + probe + checks + helper install + env + reap */
  readyMs: 30_000,
  /** minutes a master without channels stays up: default, range (a password master may stay longer, §5.8) */
  idleMin: { default: 10, min: 1, max: 480 },
  /** failed: backoff from first to max, doubling */
  backoffMs: { first: 2_000, max: 60_000 },
  /** ProxyJump hops rebuilt as a ProxyCommand chain (§5.3) */
  hops: 4,
  /**
   * the runs of the owner's config requests cause a minute, together (Match exec included; S11): the routes' -G and
   * scans (resolve, add, approve, scan, install-key) and (Stage 6.6u, D359) every master start (src/ssh/transport.ts take)
   */
  resolvePerMin: 30,
  // (a socket path's length: src/platform/sun-path.ts since Stage 10.5g — a ControlPath 90 bytes on Linux, 86 on macOS)
  /** ssh's own stderr kept per spawn (masked, for classify only) */
  stderrBytes: 4096,
  /**
   * the static read of the config (src/ssh/config-read.ts, config-scan.ts until Stage 6.6s: the summary's Match exec, no check since Stage 6.6c, D358):
   * Include depth, files, bytes per file (also -G's output cap); GET /api/ssh/aliases reads this much of ~/.ssh/config
   */
  configRead: { depth: 16, files: 64, fileBytes: 262_144 },
  aliasBytes: 262_144,
  /** the helper protocol (§6.3): a frame's payload, a JSON line, the junk before the sync line, the probe's output */
  frameBytes: 16 * 1024 * 1024,
  lineBytes: 16 * 1024 * 1024,
  syncBytes: 65_536,
  probeBytes: 65_536,
  /** heartbeat every, helper exits after this long without input */
  heartbeatMs: 60_000,
  helperIdleMs: 180_000,
  /** after the main process ends, the run helper waits this long for output, then kills the group (§6.5; node.js EXIT_STDIO_GRACE_MS) */
  exitGraceMs: 100,
  /** the login environment capture (§6.8) */
  envMs: 10_000,
  envBytes: 262_144,
  /** fs helpers of one remote project (§7.2): at most, idle kept, ready within, a call within */
  fsHelpers: { max: 2, idle: 1, readyMs: 20_000, callMs: 30_000 },
  /**
   * (Stage 6.8d) the fs mode's worktreeAdd (src/ssh/remote-worktree.ts): the server's deadline for the call; the
   * helper's budget for its steps (the rest of the deadline is a failure's cleanup: its worktree remove 120 s, prune and
   * branch -D 10 s each); how long a helper that ends waits for that cleanup; a failed step's output kept in the answer
   * (its start, characters a stream); a message's cap (characters)
   */
  worktree: { callMs: 900_000, budgetMs: 660_000, endMs: 20_000, outputChars: 16_384, messageChars: 65_536 },
  /** auth relay (§5.8): questions per master attempt, the attempt's whole time, an answer's bytes */
  authPrompts: 5,
  authMs: 120_000,
  answerBytes: 1024,
  /** a question's text shown in the UI (characters, masked) */
  promptChars: 200,
  /** a scan's keys are kept this long for the trust request (§5.9) */
  scanKeepMs: 300_000,
  /**
   * (Stage 10.6r, D527) a macOS host's login keychain (src/ssh/keychain.ts): a question's life; an unlock's and a
   * probe's time; wrong passwords a host may get in wrongWindowMs; questions opened a host a minute; the output read
   * (and dropped) of a security call; the longest password the stdin form takes (security's getpass; longer: `-i`)
   */
  keychain: { askMs: 600_000, unlockMs: 15_000, probeMs: 10_000, wrong: 5, wrongWindowMs: 600_000, opensPerMin: 3, outBytes: 4096, stdinBytes: 128 },
} as const;

/**
 * The oldest client and runtimes (§5.1, §5.2: the fixed options need OpenSSH 8.7; §6.1). (Stage 7.4b, D384) bun 1.2: no
 * bun 1.1 (1.1.0 to 1.1.45, the last) loads the helper bundle, whose node:fs/promises import names statfs (pi-durable's
 * env/node-watch.js, through src/ssh/remote-fs.ts): SyntaxError before its first line; bun 1.2.0 runs it (the SSH tests
 * with the real 1.2.0 as the fake host's bun). Refused at the probe, by name, rather than a helper that never answers.
 */
export const SSH_MIN_VERSIONS = { openssh: [8, 7], bun: [1, 2], node: [20, 0] } as const;

// ---- the remote helper (§6)

/**
 * The helper's modes (the last word of its command). env-dump is the login shell's own run of the helper (§6.8); mcp
 * (Stage 7.6c, D394) an MCP stdio server on the host and its ops (src/ssh/remote-mcp.ts).
 */
export const SSH_HELPER_MODES = ["fs", "run", "browse", "env", "env-dump", "reap", "hash", "mcp", "bg"] as const;
export type SshHelperMode = (typeof SSH_HELPER_MODES)[number];
/**
 * (Stage 7.6c, D394) The helper's mcp mode (src/ssh/remote-mcp.ts; the wave 7.6 design §4.1): a stderr line sent at
 * most (bytes; the rest of a longer line dropped) and the stderr bytes of a second, both counted in `s` frames; the
 * child's stdin the helper holds unwritten before it gives up on that server (killed: a server that reads nothing); the
 * first `k`'s SIGTERM before the kill (default, most); the tracker's looks (every `first` ms for `firstFor`, then every
 * `every`; at most `max` processes remembered); the names of a which, the files of a pin (and the largest), the
 * addresses a resolve answers and its time.
 */
export const SSH_MCP_LIMITS = {
  stderrLine: 8192, stderrPerSec: 65_536, stdinHeld: 32 * 1024 * 1024, termMs: { default: 2000, max: 30_000 },
  track: { first: 1000, firstFor: 10_000, every: 5000, max: 1024 }, names: 16, pinBytes: 512 * 1024 * 1024, addresses: 32, resolveMs: 5000,
} as const;
/** (Stage 7.6c) The session the mcp mode's long channels count against (SSH_LIMITS.longRunsPerSession: 3 servers a host). */
export const MCP_SSH_SESSION = "piayn-mcp";
/** (Stage 12.3m, D629) The session the bg mode's watch channel counts against (one a host: src/ssh/helper-bg.ts). */
export const BG_SSH_SESSION = "piayn-bg";
/**
 * The steps of the fs mode's worktreeAdd (Stage 6.8d, src/ssh/remote-worktree.ts): the one an answer names when it
 * failed — the order src/worktrees.ts createWorktree takes them in. (Stage 6.9a, D368) claim: the file that names the
 * folder and the branch picked, written before git makes them (src/worktrees.ts claimPath).
 */
export const SSH_WORKTREE_STEPS = ["source", "exclude", "prune", "branch", "folder", "claim", "add", "stash", "apply", "list", "copy"] as const;
export type SshWorktreeStep = (typeof SSH_WORKTREE_STEPS)[number];
/**
 * The binary frames of the run / browse / env / reap modes: [u8 type][u32 BE length][payload], payload <= frameBytes.
 * Server -> helper: params (the first frame, JSON), stdin bytes, stdin end, heartbeat, kill. Helper -> server: ready
 * (JSON: accepted or refused), stdout, stderr, skipped (JSON {stream, skipped}: what a window dropped), exit (JSON SshRunExit).
 */
export const SSH_FRAME = {
  params: "p", stdin: "i", stdinEnd: "I", heartbeat: "h", kill: "k",
  ready: "r", stdout: "o", stderr: "e", skipped: "s", exit: "x",
} as const;
export type SshFrameType = (typeof SSH_FRAME)[keyof typeof SSH_FRAME];
/** The line every helper and the probe write first; the client drops what comes before it (motd, .bashrc output; S8, I20). */
export const SSH_SYNC_PREFIX = "piayn-sync ";

/** The run mode's parameters (§6.5): the server's run() and the bash tool's exec. */
export type SshRunParams = {
  argv: string[];
  /** cwd candidates, the first existing folder inside the root wins ([cwd, contextRoot, root]) */
  cwd: string[];
  root: string;
  env?: Record<string, string>;
  stdin: boolean;
  timeoutMs: number;
  maxBytes: number;
  keepTail: boolean;
  /** the bash tool's output window (pi-durable tool.js): only its tail is sent */
  window?: { maxBytes: number; maxLines: number; minIntervalMs: number };
  nonce: string;
  /**
   * (Stage 7.1m, D380) the user's own command (RunOptions.userCommand: the bash tool, !cmd, a goal's check, a background
   * task): the login PATH as it is; without it the helper gives the command PATH's absolute entries only
   */
  user?: true;
};
export type SshRunExit = { code: number | null; signal: string | null; truncated: boolean; timedOut: boolean };

// ---- the channel interface (3.9c gives it, 3.9d's helper client uses it; §5.4)

/**
 * One request for a channel on a ready host. `short`: an fs helper start or a run of timeoutMs <= shortRunMs (the 2
 * reserved slots); `long`: anything else (counted per session against longRunsPerSession).
 */
export type SshChannelRequest = {
  /** the remote command string: one of the fixed templates of the host's shell family (§6.2) */
  command: string;
  kind: "short" | "long";
  /** the session a long run belongs to */
  session?: string;
  signal?: AbortSignal;
};
/** A mux client running one remote command. Closing stdin (end) or killing the client is the remote watchdog's signal. */
export interface SshChannel {
  readonly stdout: ReadableStream<Uint8Array>;
  /** ssh's own diagnostics (at most stderrBytes are read; the helper's stderr goes in frames) */
  readonly stderr: ReadableStream<Uint8Array>;
  write(bytes: Uint8Array): Promise<void>;
  end(): void;
  kill(): void;
  /** `signal`: its name, or its number for one without a name (a real-time signal: Bun's signalCode). */
  readonly exited: Promise<{ code: number | null; signal: string | number | null }>;
}
export interface SshChannels {
  /** Waits for the host to be ready and for a slot; throws an SshError (ssh_busy, ssh_<reason>, ssh_off, ssh_no_host). */
  open(hostId: string, req: SshChannelRequest): Promise<SshChannel>;
}

// ---- API views and SSE (§4.4)

/** POST /api/ssh/resolve: what `ssh -G` says about a destination (no connection). */
export type SshResolveSummary = {
  hostname: string;
  user: string;
  port: number;
  proxyJump: string[];
  proxyCommand: boolean;
  knownHostsCommand: boolean;
  pkcs11: boolean;
  matchExec: boolean;
  /** shown with ~ for the server user's home */
  identityFiles: string[];
  userKnownHostsFiles: string[];
  hash: string;
};
/** POST /api/ssh/hosts/:id/scan: a key the scan connection saw (§5.9). */
export type SshScanKey = { host: string; type: string; sha256: string; known: "no" | "same" | "changed" };
export type SshHostStatus = { id: string; state: SshHostState; reason?: SshReason; since: number; retryAt?: number } & SshKeychainView;
/**
 * (Stage 10.6r, D527) A macOS host's login keychain on its live master (src/ssh/keychain.ts; absent: not macOS, not
 * connected, or no login keychain): `keychainTimeout` its auto-lock seconds and `keychainSleep` its lock on sleep, as
 * show-keychain-info says once it is unlocked.
 */
export type SshKeychainView = {
  keychain?: "locked" | "unlocked" | "unknown"; keychainTimeout?: number; keychainSleep?: true;
  /** (Stage 10.6v) unlocked: since when (as piayn saw it) and when it was last looked at */
  keychainSince?: number; keychainChecked?: number;
  /**
   * (Stage 10.7h) an earlier connection to the host was last seen unlocked then (whatever this one's state): what was
   * started on it may still read the keychain, and [Lock again] here does not reach it (src/ssh/keychain.ts)
   */
  keychainEarlier?: number;
};
/**
 * `event: ssh` on both streams (a global event, like extensions). (Stage 6.6x, D361) A failed or latched host carries its
 * reason's params as GET /api/ssh has them (masked by the route): a card latched in the background says why at once.
 */
export type SshEvent = { hosts: (SshHostStatus & { params?: Record<string, unknown> })[]; rev: number; boot: string };
/** `event: ssh-auth` on both streams: a login question (answered once, by any tab) and its end. The answer never comes back. */
export type SshAuthEvent = { id: string; hostId: string; prompt: string; echo: boolean; expires: number; kind?: "keychain" } | { id: string; done: true };

// ---- error codes (§4.6)

type E = { status: 400 | 404 | 409 | 429 | 502 | 503; group: "reason" | "row" | "request"; params: readonly string[] };
const reason = (...params: string[]): E => ({ status: 503, group: "reason", params });
const c400 = (...params: string[]): E => ({ status: 400, group: "request", params });
const c409 = (...params: string[]): E => ({ status: 409, group: "request", params });

/**
 * Every SSH error code with its HTTP status (a reason code: 503 when a request fails on that host state; it is also a
 * project row's reason) and its params. Texts: i18n `err.<code>` for every code, `deny.<code>` for the reason and row
 * codes (a project row's "why it cannot be used").
 */
export const SSH_ERRORS = {
  // host reasons: ssh_<reason> (SSH_REASONS, same order)
  ssh_unreachable: reason(),
  ssh_timeout: reason(),
  ssh_dns: reason(),
  ssh_helper_failed: reason(),
  ssh_auth_failed: reason(),
  ssh_host_key_unknown: reason(),
  ssh_host_key_changed: reason(),
  // (Stage 6.6u, D359) a ProxyJump piayn cannot rebuild: jump "hops" (hops, max) or "form"; ssh's own errors: none
  ssh_config_error: reason("jump", "hops", "max"),
  ssh_config_changed: reason(),
  ssh_client_missing: reason(),
  ssh_client_too_old: reason("version", "min"),
  ssh_runtime_missing: reason(),
  ssh_runtime_too_old: reason("runtime", "min"),
  ssh_os_unsupported: reason("os"),
  ssh_socket_path_long: reason(),
  ssh_remote_is_server: reason(),
  ssh_auth_needed: reason(),
  ssh_sftp_unavailable: reason(),
  // a remote project row's own reasons
  ssh_off: { status: 409, group: "row", params: [] },
  ssh_no_host: { status: 409, group: "row", params: [] },
  // request errors
  ssh_unreadable: { status: 503, group: "request", params: [] },
  no_such_host: { status: 404, group: "request", params: [] },
  no_such_prompt: { status: 404, group: "request", params: [] },
  host_exists: c409("id", "name"),
  host_in_use: c409("count"),
  too_many_hosts: c409("max"),
  bad_dest: c400(),
  bad_host_name: c400("max"),
  bad_user: c400(),
  bad_port: c400(),
  bad_runtime: c400(),
  bad_channels: c400("min", "max"),
  bad_idle: c400("min", "max"),
  bad_host_shell: c400(),
  ssh_stale: c409(),
  ssh_busy: { status: 503, group: "request", params: [] },
  remote_unsupported: c409("feature"),
  resolve_rate: { status: 429, group: "request", params: ["retryInSec"] },
  key_install_failed: { status: 502, group: "request", params: [] },
  admin_authorized_keys: c409(),
  no_public_key: c409(),
  // (Stage 10.6r, D527) a macOS host's login keychain (src/ssh/keychain.ts)
  keychain_unsupported: c409(),
  keychain_not_connected: c409(),
  keychain_not_locked: c409(),
  keychain_bad_password: c400(),
  keychain_wrong_password: c409("left"),
  keychain_rate: { status: 429, group: "request", params: ["retryInSec"] },
  keychain_stale: c409(),
  keychain_failed: { status: 502, group: "request", params: ["code"] },
  bad_keychain_ask: c400(),
  // (Stage 10.6v, D529) the owner's trust in the host's account; the OS pin
  keychain_trust_needed: c400(),
  bad_keychain_trust: c400(),
  bad_accept_os: c400(),
} as const satisfies Record<string, E>;
export type SshErrorCode = keyof typeof SSH_ERRORS;
/** The features a remote project turns off (Q6, §8): remote_unsupported {feature}. */
export const SSH_REMOTE_OFF = ["push"] as const; // (archify: on since Stage 3.9m, D175 — it runs on this server)
