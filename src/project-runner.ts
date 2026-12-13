// The projects' runner (src/project-sandbox.ts and ProjectSandboxes until Stage 6.6n, which renamed them alone). One
// entry per local project (Stage 6.4a, D351: every local project's tools run on this computer, the way a host-mode
// project's did since Stage 4.7c (D220) — the bwrap sandbox is gone, D348): its bash shell script (data/run/sh/<id>,
// 700: src/host-shell.ts hostShellScript — its own session, recorded under data/run/pgids/host/<id>, exactly hostToolEnv's
// environment and the server's marker, the server's umask — piayn sets none, D571) and run() / spawnLong() through that script (each command its
// own process group, killed as a whole). Every entry's file calls go to ONE pool of file helpers on this computer
// (Stage 6.4b, D351: ProjectRunners.fs, fs-pool.ts hostHelperPool, at most FS_HELPER_MAX = 8 helpers, 2 kept idle,
// each ending by itself when the server is gone, Stage 10.5b c2; before, every project had a pool of bwrap helpers that bound its root
// only, 32 pools of 4 under a budget of 16), shared with PiP's uploads and the Archify viewer. An entry unused for 10
// minutes is dropped, and at most 32 exist (the least recently used idle one goes first). HOME is the user's
// (PIAYN_HOST_HOME: another one, tests). release() (a project removed, an Archify session folder deleted) and stop() (the server stops) kill every
// session its shell still runs, the agent's bash commands and their background children too (reap.ts reapHostSessions).
// (The host mode's switch, route and rows are gone since Stage 6.5a, D353; projects.json's sandboxOff since 7.0d, D377.)
// run() / git() (below) run one argv-based command in a project's folder for the server itself (git status, branch,
// file lists): infrastructure for worktrees, the branch display and @ mentions.
import { chmodSync, closeSync, existsSync, fchmodSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import type { Subprocess } from "bun";
import { BackendError, type Located, type PathKind, type ProjectBackend } from "./backend.ts";
import { lspPackages, lspPackagesDir } from "./lsp/bundle.ts";
import { binaryRel, ensureBinary, lspBinDir, targetOf } from "./lsp/binaries.ts";
import { cwdInside, goneWorktree, workspaceConfiner } from "./confined-env.ts";
import { worktreeGoneText } from "./worktree-gone.ts";
import { FS_HELPER_MAX, hostHelperPool, type HelperPool } from "./fs-pool.ts";
import { GIT_SAFE_ARGS, GIT_SAFE_ENV } from "./git-safe.ts";
import { hostPidDir, hostShellScript, hostToolEnv, writeHostFiles } from "./host-shell.ts";
import { groupHasMembersAsync, psTableAsync, RUN_MARK, type ProcTable } from "./platform/proc.ts";
import { reapHostSessionsAsync } from "./reap-async.ts";
import { hostSessionFiles } from "./reap.ts";
import { RunMark } from "./run-mark.ts";
import { endTreeAsync } from "./ssh/remote-tree.ts";
import { SHELL_ENV_NAME as ENV_NAME } from "./ids.ts";

/**
 * host: an SSH remote project's (Stage 3.9b3): it does not run here, get() refuses it (its path is another machine's).
 */
export type RunnerProject = { id: string; path: string; host?: string };
/**
 * A local project's entry, which is also its ProjectBackend (src/backend.ts, Stage 3.9b2): run() in its folder, its
 * helper pool, the host's realpath checks of its root (localLocate, localPathKind, localRepoAbove). `env`: the whole
 * environment its commands get (host-shell.ts hostToolEnv); `homePath` their HOME. `running`: the kill functions of the
 * run() / spawnLong() commands in flight (killed when the entry goes).
 */
export type ProjectRunner = ProjectBackend & { kind: "local"; shellPath: string; shellScript: string; fs: HelperPool; homePath: string; env: Record<string, string>; running: Set<() => void> };

/** A local project's root, its session folder and its confiner (the host realpath walk; src/confined-env.ts workspaceConfiner). */
export async function localLocate(root: string, o: { cwd?: string; tilde?: boolean } = {}): Promise<Located> {
  let rootReal: string;
  try { rootReal = realpathSync(root); } catch { throw new BackendError("the project folder is gone"); }
  // (Stage 11.9p, D597) a session's worktree removed behind its back: not the root instead
  const gone = goneWorktree(root, o.cwd);
  if (gone) throw new BackendError(worktreeGoneText(gone));
  const cwdReal = cwdInside(rootReal, o.cwd);
  const { safe } = workspaceConfiner(root, { ...(o.tilde === false ? { tilde: false } : {}), cwd: cwdReal });
  return { rootReal, cwdReal, safe };
}
/** What is at a host path (lstat, or stat with `follow`). */
export async function localPathKind(path: string, o: { follow?: boolean } = {}): Promise<PathKind> {
  try {
    const st = o.follow ? statSync(path) : lstatSync(path);
    return st.isSymbolicLink() ? "link" : st.isDirectory() ? "dir" : st.isFile() ? "file" : "other";
  } catch { return "missing"; }
}
/** Whether a folder above `root` has a .git (stat only, on the host). */
export async function localRepoAbove(root: string): Promise<boolean> {
  for (let d = dirname(root); ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return true;
    if (dirname(d) === d) return false;
  }
}
/** The entry of a project, with its backend methods. */
function localRunner(root: string, parts: Pick<ProjectRunner, "shellPath" | "shellScript" | "fs" | "homePath" | "env" | "running">): ProjectRunner {
  const runner: ProjectRunner = {
    kind: "local", envId: "node:local", root, ...parts,
    run: (argv, opts) => run(runner, argv, opts),
    locate: (o) => localLocate(root, o),
    pathKind: localPathKind,
    repoAbove: () => localRepoAbove(root),
    realpath: async (p) => { try { return realpathSync(p); } catch { return undefined; } },
    spawn: (argv, opts) => spawnLong(runner, argv, opts),
    // the shipped language servers from their own folders, with the server's bun (Stage 6.4a: nothing is mounted)
    lspHost: async () => {
      const bundle = lspPackagesDir();
      if (!bundle) throw new Error("language servers are off (PIAYN_LSP_DIR=off)");
      // (Stage 10.9s) each package where node's lookup finds it (a bun global install: hoisted, maybe apart)
      const pkg = lspPackages();
      return { runtime: process.execPath, kind: "bun" as const, version: Bun.version, bundle, ...(pkg ? { pkg } : {}) };
    },
    lspBinary: async (name) => {
      const target = targetOf(process.platform, process.arch);
      if (!target) throw new Error(`no ${name} build for this computer (${process.platform} ${process.arch})`);
      const b = await ensureBinary(name, target);
      const dir = lspBinDir();
      if (!dir) throw new Error(`no folder for ${name}`);
      return `${dir}/${binaryRel(name, b.version, target)}/${b.file}`;
    },
  };
  return runner;
}
export type ProjectRunnersOptions = {
  runDir: string; pgids: string; helperJs: string;
  /**
   * `hostHome`: HOME of the commands (default the user's, os.homedir(); tests: a temporary folder); `hostEnv`: their
   * environment and the file helpers' (default host-shell.ts hostToolEnv(hostHome)).
   */
  hostHome?: string;
  hostEnv?: (home: string) => Record<string, string>;
  log?: (l: string) => void;
  /** The file helpers of the one pool (default FS_HELPER_MAX = 8) and the idle ones it keeps (default 2). */
  poolMax?: number; poolIdle?: number;
  /** An entry without use this long is dropped (default 10 min); at most maxPools entries (default 32). */
  idleMs?: number; maxPools?: number;
  timeoutMs?: number;
  /**
   * (Stage 10.5b, D512) The marker in every command's and helper's environment, PIAYN_RUN=<nonce> (the server's, which
   * its lifeline and next start sweep; default a new one per ProjectRunners): stop() ends what carries it. (Stage
   * 12.1k, D616) Given (RunMark.give) as an entry is made and as a file helper starts.
   */
  mark?: RunMark;
};

type Entry = { path: string; runner: ProjectRunner; written: string; lastUsed: number };

export class ProjectRunners {
  private entries = new Map<string, Entry>();
  /**
   * (Stage 6.4b, D351) The file helpers every entry, PiP's uploads (src/features/pip.ts) and the Archify viewer
   * (src/features/archify.ts) call: one pool on this computer (fs-pool.ts hostHelperPool, the commands' environment).
   */
  readonly fs: HelperPool;
  private hostHome: string;
  /** The commands' and helpers' environment without the marker (markedEnv adds it). */
  private baseEnv: Record<string, string>;
  /** The marker (RUN_MARK) of every command and helper. */
  readonly mark: RunMark;
  private timer: ReturnType<typeof setInterval>;
  private stopped = false;
  constructor(private o: ProjectRunnersOptions) {
    writeHostFiles(o.runDir, o.pgids);
    mkdirSync(join(o.runDir, "sh"), { recursive: true, mode: 0o700 });
    this.hostHome = o.hostHome ?? homedir();
    this.mark = o.mark ?? new RunMark();
    this.baseEnv = (o.hostEnv ?? hostToolEnv)(this.hostHome);
    this.fs = hostHelperPool(o.helperJs, { env: () => this.markedEnv(), log: (l) => o.log?.(l), ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}), max: o.poolMax ?? FS_HELPER_MAX, maxIdle: o.poolIdle ?? 2 });
    this.timer = setInterval(() => this.sweep(), 60_000);
    (this.timer as any).unref?.();
  }

  /** (Stage 12.1k, D616) The commands' and helpers' environment, the marker given from now on (stop() sweeps it). */
  private markedEnv(): Record<string, string> {
    return { ...this.baseEnv, [RUN_MARK]: this.mark.give() };
  }

  /** The project's entry, created on first use (its shell script; its file calls go to the one pool). */
  get(p: RunnerProject): ProjectRunner {
    if (this.stopped) throw new Error("project runners stopped");
    // fail-safe (D160): a remote project's path must never become this machine's folder of the same name
    if (p.host) throw new Error(`project ${p.id} is on an SSH host: it has no local runner`);
    const old = this.entries.get(p.id);
    if (old && old.path !== p.path) { stopRunner(old.runner); this.entries.delete(p.id); }
    let e = this.entries.get(p.id);
    if (!e) {
      if (this.entries.size >= (this.o.maxPools ?? 32)) this.evictOne();
      const shellPath = join(this.o.runDir, "sh", p.id);
      mkdirSync(hostPidDir(this.o.pgids, p.id), { recursive: true, mode: 0o700 });
      const env = this.markedEnv();
      const shellScript = hostShellScript(this.o.runDir, this.o.pgids, env, p.id);
      e = { path: p.path, runner: localRunner(p.path, { shellPath, shellScript, fs: this.fs, homePath: this.hostHome, env, running: new Set() }), written: "", lastUsed: Date.now() };
      this.entries.set(p.id, e);
    }
    e.lastUsed = Date.now();
    // (re)written when its content changes; compared with the file on disk, so a script deleted or edited behind our
    // back is restored (the bash tool runs it; run() and spawnLong() run its text, launchArgv below)
    const script = e.runner.shellScript;
    let onDisk = "";
    try { onDisk = e.written === script ? readFileSync(e.runner.shellPath, "utf8") : ""; } catch {}
    if (onDisk !== script) {
      writeFileSync(e.runner.shellPath, script, { mode: 0o700 });
      chmodSync(e.runner.shellPath, 0o700);
      e.written = script;
    }
    // most recently used last (Map order) for the LRU eviction
    this.entries.delete(p.id);
    this.entries.set(p.id, e);
    return e.runner;
  }

  /**
   * run() in a project's folder: `target` is a project (its entry is created on first use, like get()), an id whose
   * entry exists or an entry that is still current (not released, replaced or stopped: stop()/release() could not
   * kill its commands any more). The output is raw (see run()). Every failure is a rejection, never a synchronous throw.
   */
  async run(target: RunnerProject | ProjectRunner | string, argv: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
    if (this.stopped) throw new Error("project runners stopped");
    let runner: ProjectRunner;
    if (typeof target === "string") {
      const e = this.entries.get(target);
      if (!e) throw new Error(`no runner for project ${target}`);
      runner = e.runner;
    } else if ("shellPath" in target) {
      if (![...this.entries.values()].some((e) => e.runner === target)) throw new Error("project runner released");
      runner = target;
    } else runner = this.get(target);
    return run(runner, argv, opts);
  }

  /** Drops the least recently used entry with no run() in flight. */
  private evictOne(): void {
    for (const [id, e] of this.entries) {
      if (e.runner.running.size === 0) { stopRunner(e.runner); this.entries.delete(id); return; }
    }
  }
  /** Drops entries unused for idleMs (their shell scripts stay: get() makes the entry again). */
  sweep(now = Date.now()): void {
    for (const [id, e] of [...this.entries]) {
      if (e.runner.running.size === 0 && now - e.lastUsed > (this.o.idleMs ?? 600_000)) { stopRunner(e.runner); this.entries.delete(id); }
    }
  }
  /**
   * A removed project (or a deleted session's Archify folder): its run() commands are killed and its shell script goes,
   * and every session its shell still runs on this computer is killed (the agent's bash commands and their children
   * too), even when its entry was already dropped for being idle. (Stage 10.5l) The reap runs off the event loop
   * (src/reap-async.ts: its synchronous ps in a worker); the promise ends with it.
   */
  async release(id: string): Promise<void> {
    const e = this.entries.get(id);
    if (e) { stopRunner(e.runner); this.entries.delete(id); }
    rmSync(join(this.o.runDir, "sh", id), { force: true });
    const r = await reapHostSessionsAsync(hostPidDir(this.o.pgids, id), { one: true });
    if (r.kept) this.o.log?.(r.kept);
  }
  get pools(): number { return this.entries.size; }
  /** Live file helpers. */
  get helpers(): number { return this.fs.helpers; }
  helperPids(): number[] { return this.fs.helperPids; }
  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    for (const e of this.entries.values()) stopRunner(e.runner);
    this.entries.clear();
    this.fs.stop();
    // every command the projects' shells still run ends with the server: their groups, what is below them, what carries
    // the marker (src/reap.ts; the lifeline would do it too once the server's pipe ends) — off the event loop (Stage
    // 10.5l, src/reap-async.ts). (Stage 10.5p) Their pidfiles are data/run/pgids/host/<project id>/<pid>: reapHostSessions
    // reads that layout (reapAll of pgids/host looked for pgids/host/host and found none — only the marker was swept, and
    // on macOS ps does not show a hardened program's environment: a `sleep &` whose shell had ended stayed).
    // (Stage 12.1k, D616) No reap when this run gave its marker to nothing (src/run-mark.ts: the only way to its value)
    // and no shell's pidfile is there: nothing can carry the marker or lead a group of ours — the worker and its ps of
    // every process' environment would find nothing (14-22% of a test server's CPU). The update's and the skills' git
    // and bun share the mark: once one of them started, the stop reaps as before.
    const root = join(this.o.pgids, "host"), nonces = this.mark.sweeps();
    if (!nonces.length && !hostSessionFiles(root).length) return;
    const r = await reapHostSessionsAsync(root, { nonces });
    if (r.kept) this.o.log?.(r.kept);
  }
  /** Whether an entry currently exists for the id (tests). */
  has(id: string): boolean { return this.entries.has(id); }
}

/**
 * Kills an entry's run() and spawnLong() commands (an idle sweep too: the agent's bash commands keep running; release()
 * kills those). The file helpers are the pool's, shared.
 */
function stopRunner(runner: ProjectRunner): void {
  for (const kill of [...runner.running]) kill();
}

export type RunOptions = {
  /** Working directory: absolute or relative to the project root, must be an existing folder inside it (default the root). */
  cwd?: string;
  /** Killed (its whole process group) after this long (default RUN_TIMEOUT_MS); the result then has timedOut and code null. */
  timeoutMs?: number;
  /** Bytes kept of stdout and of stderr, each (default RUN_MAX_BYTES); the rest is read and dropped (truncated). */
  maxBytes?: number;
  /** Keep the last maxBytes of each stream instead of the first (a check's failures are at its end; goals.ts). */
  keepTail?: boolean;
  /**
   * A host file stdout is written to instead (Stage 3.5c: push's bundle): an absolute path whose last component must
   * not exist yet (O_CREAT|O_EXCL: a file or a link there, a dangling one included, is refused, not followed; mode 600;
   * refused before anything runs). Links in the parent folders are followed: the caller picks a server-owned folder
   * (push: data/push/tmp). The bytes go there as they are (result.stdout is "").
   * At most maxBytes are written: the first byte past them kills the command, the file then holds exactly maxBytes and
   * truncated is set (code null, not timedOut). With a sink, truncated means only that the file was cut: stderr is
   * collected as without it but keeps at most min(maxBytes, RUN_MAX_BYTES) (maxBytes is the file's cap, maybe hundreds
   * of MiB, not memory to hold) and is cut silently. The file stays whatever happens, the caller removes it. Not with
   * keepTail.
   */
  stdoutTo?: string;
  /** Written to the command's stdin, which is otherwise /dev/null (a prompt never waits for input). */
  stdin?: string | Uint8Array;
  /** Extra environment variables (names [A-Za-z_][A-Za-z0-9_]*), set over the project's environment. */
  env?: Record<string, string>;
  /**
   * An SSH host's git only (src/ssh/remote.ts: without it git is asked not to use the network there). A local command
   * has this computer's network whatever it says (Stage 6.4a: there is no network mode any more).
   */
  net?: boolean;
  /**
   * (Stage 7.1m, D380) The user's own command (!cmd, a goal's check; spawnLong's: a background task), not the server's:
   * on an SSH host it keeps the account's login PATH as it is (D351), where the server's own commands get its absolute
   * entries only (src/ssh/remote-run.ts runCommand, src/search-path.ts ownCommandEnv). A local command's PATH is
   * HOST_PATH either way (src/host-shell.ts: absolute entries only — the server's own, then the OS' list, D573).
   */
  userCommand?: boolean;
  signal?: AbortSignal;
};
/** code: the exit status, null when the command was killed (timeout, abort, the entry stopped). */
export type RunResult = { code: number | null; stdout: string; stderr: string; truncated: boolean; timedOut: boolean };

export const RUN_TIMEOUT_MS = 10_000;
export const RUN_MAX_BYTES = 1024 * 1024;
/** A killed run waits this long after its leader's exit for its output's end of file, then drops the rest. */
export const RUN_KILL_GRACE_MS = 1000;
const hasNul = (s: string) => s.includes("\0");

// ---- what run() and spawnLong() check and build alike (Stage 5.5h: one copy; each keeps its own order of the rest)

/**
 * argv and the extra environment: strings without NUL, a command name that is not empty and does not start with "-"
 * (bash's exec builtin would read it as an option: -c an empty environment, -a argv0), with `equals` not one with "="
 * either (env(1) reads NAME=VALUE operands up to the command); env names NAME-shaped. The env's entries.
 */
function checkLaunch(argv: readonly string[], env: Record<string, string> | undefined, equals: boolean): [string, string][] {
  if (!Array.isArray(argv) || argv.length === 0 || argv.some((a) => typeof a !== "string" || hasNul(a)) || argv[0] === "" || argv[0]!.startsWith("-") || (equals && argv[0]!.includes("="))) throw new Error("invalid argv");
  const extraEnv = Object.entries(env ?? {});
  for (const [k, v] of extraEnv) if (!ENV_NAME.test(k) || typeof v !== "string" || hasNul(v)) throw new Error(`invalid environment variable: ${k}`);
  return extraEnv;
}
/**
 * The working folder of a command: the cwd asked (inside the project root by real path, see workspaceConfiner) or the
 * root, which must be an existing folder.
 */
async function commandCwd(root: string, asked: string | undefined): Promise<string> {
  // (Stage 11.9p, D597) a session's worktree removed behind its back: the "!" command, goal check and background task say so
  const gone = goneWorktree(root, asked);
  if (gone) throw new Error(worktreeGoneText(gone));
  const { rootReal, safe } = workspaceConfiner(root, { tilde: false });
  const real = asked === undefined ? rootReal : await safe(asked);
  let isDir = false;
  try { isDir = statSync(real).isDirectory(); } catch {}
  if (!isDir) throw new Error(`not a folder in the project: ${asked}`);
  return real;
}
/** env(1) and the NAME=VALUE operands before the command, or nothing. */
const envOperands = (extraEnv: [string, string][]) => (extraEnv.length ? ["/usr/bin/env", ...extraEnv.map(([k, v]) => `${k}=${v}`)] : []);
/**
 * The command line: the project's shell script (pidfile, env -i, entry-host.sh) and `exec "$@"` (no shell parses argv);
 * `tag` is $0. The script's text is run (bash -c), not its file: a command in flight when the project is removed
 * (release() deletes the file) still starts, as it did in a sandbox, instead of failing with ENOENT (Stage 6.4a).
 */
const launchArgv = (runner: ProjectRunner, tag: string, operands: readonly string[]) => ["/bin/bash", "-c", runner.shellScript, runner.shellPath, "-c", 'exec "$@"', tag, ...operands];

/**
 * Runs argv in the project's folder on this computer, the way the agent's bash runs (the project's shell script: its
 * own session and process group, exactly the project's environment, the server's umask, the parent-death signal) for the
 * server itself. argv is passed as it is (the script's `exec "$@"`): no shell ever parses it. The cwd is checked first
 * (realpath inside the project root, an existing folder). Timeout, abort and the entry stopping kill its whole process
 * group (killGroup: a background child it left too); a killed run waits at most RUN_KILL_GRACE_MS after the leader's
 * exit for the pipes' end of file (something that left the group still holding them), then drops the rest.
 *
 * The output is RAW: anything shown in the browser or written to a log must go through maskAll (display) or maskExec
 * first; never hand stdout/stderr to a log line as they are.
 */
export async function run(runner: ProjectRunner, argv: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const extraEnv = checkLaunch(argv, opts.env, false);
  const real = await commandCwd(runner.root, opts.cwd);
  const env = envOperands(extraEnv);
  // env(1) reads NAME=VALUE operands up to the command: a command name containing "=" would be taken for one
  if (env.length && argv[0]!.includes("=")) throw new Error("invalid argv");
  const cmd = launchArgv(runner, "piayn-run", [...env, ...argv]);
  const timeoutMs = opts.timeoutMs ?? RUN_TIMEOUT_MS;
  const maxBytes = Math.max(0, opts.maxBytes ?? RUN_MAX_BYTES);
  const sinkPath = opts.stdoutTo;
  if (sinkPath !== undefined) {
    if (typeof sinkPath !== "string" || !isAbsolute(sinkPath) || hasNul(sinkPath)) throw new Error("invalid stdoutTo");
    if (opts.keepTail) throw new Error("stdoutTo with keepTail");
  }
  if (opts.signal?.aborted) throw new Error("aborted");
  const stdin = opts.stdin === undefined ? "ignore" : typeof opts.stdin === "string" ? new TextEncoder().encode(opts.stdin) : opts.stdin;
  // opened last, after every refusal above, so a refused run leaves no file; "wx": O_CREAT|O_EXCL, which also refuses
  // a link as the last component (a dangling one included) instead of following it
  const sink = sinkPath === undefined ? undefined : openSync(sinkPath, "wx", 0o600);
  let proc: Subprocess;
  try {
    if (sink !== undefined) fchmodSync(sink, 0o600); // whatever the umask
    proc = Bun.spawn(cmd, { stdin, stdout: "pipe", stderr: "pipe", env: runner.env, cwd: real, detached: true });
  } catch (e) {
    if (sink !== undefined) closeSync(sink);
    throw e;
  }
  let timedOut = false, killed = false, onKilled = () => {};
  const killedP = new Promise<void>((r) => { onKilled = r; });
  const kill = () => { if (killed) return; killed = true; killGroup(proc); onKilled(); };
  runner.running.add(kill);
  const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
  const onAbort = () => kill();
  opts.signal?.addEventListener("abort", onAbort);
  let truncated = false;
  let sinkError: unknown;
  const readers: Pick<ReadableStreamDefaultReader<Uint8Array>, "cancel">[] = [];
  /** stdout into the stdoutTo file: up to maxBytes, then the command is killed (the rest is read and dropped). */
  const toSink = (fd: number, chunk: Uint8Array, written: number): number => {
    if (written >= maxBytes || sinkError !== undefined) { if (chunk.length) { if (sinkError === undefined) truncated = true; kill(); } return written; }
    const take = Math.min(chunk.length, maxBytes - written);
    try {
      for (let off = 0; off < take;) {
        const n = writeSync(fd, chunk, off, take - off);
        if (n <= 0) throw new Error("short write");
        off += n;
      }
    } catch (e) {
      // a full disk: the command must not block on a full pipe until its timeout
      sinkError = e;
      kill();
      return written;
    }
    if (take < chunk.length) { truncated = true; kill(); }
    return written + take;
  };
  /** quiet: a cut does not set truncated (stderr beside a sink, where truncated is about the file alone). */
  const collect = async (stream: ReadableStream<Uint8Array>, fd?: number, cap = maxBytes, quiet = false) => {
    const parts: Uint8Array[] = [];
    let kept = 0;
    // a reader (not for-await) so a killed run can stop waiting for the end of file (reader.cancel(), below)
    const reader = stream.getReader();
    readers.push(reader);
    // keeps draining past the cap, so the command never blocks on a full pipe and its exit status stays meaningful
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      if (fd !== undefined) { kept = toSink(fd, chunk, kept); continue; }
      if (opts.keepTail) {
        // the newest chunks, dropping whole old ones while the rest still holds maxBytes (cut exactly below)
        parts.push(chunk);
        kept += chunk.length;
        while (parts.length > 1 && kept - parts[0]!.length >= maxBytes) { kept -= parts.shift()!.length; truncated = true; }
        continue;
      }
      if (kept >= cap) { if (chunk.length && !quiet) truncated = true; continue; }
      const take = Math.min(chunk.length, cap - kept);
      if (take < chunk.length && !quiet) truncated = true;
      parts.push(take === chunk.length ? chunk : chunk.subarray(0, take));
      kept += take;
    }
    let bytes = Buffer.concat(parts);
    if (opts.keepTail && bytes.length > maxBytes) { bytes = bytes.subarray(bytes.length - maxBytes); truncated = true; }
    // decoded once, from bytes: a cut multi-byte character becomes U+FFFD at the cut only
    return new TextDecoder().decode(bytes);
  };
  let grace: ReturnType<typeof setTimeout> | undefined;
  try {
    const output = Promise.all([collect(proc.stdout as ReadableStream<Uint8Array>, sink), collect(proc.stderr as ReadableStream<Uint8Array>, undefined, sink === undefined ? maxBytes : Math.min(maxBytes, RUN_MAX_BYTES), sink !== undefined)]);
    output.catch(() => {}); // awaited below; a read error must not be reported as unhandled meanwhile
    const code = await proc.exited;
    // killed and the leader gone: the pipes close at once unless something outside the killed group still holds them
    // (a child that left it: a session of its own, a daemon); never wait for it forever. A run that ended by itself never gets here.
    const late = Promise.all([killedP, proc.exited]).then(() => new Promise<"late">((r) => { grace = setTimeout(() => r("late"), RUN_KILL_GRACE_MS); }));
    if ((await Promise.race([output, late])) === "late") for (const r of readers) r.cancel().catch(() => {});
    const [stdout, stderr] = await output;
    if (sinkError !== undefined) throw sinkError;
    return { code: killed ? null : code, stdout, stderr, truncated, timedOut };
  } finally {
    clearTimeout(timer);
    clearTimeout(grace);
    opts.signal?.removeEventListener("abort", onAbort);
    runner.running.delete(kill);
    if (sink !== undefined) { try { closeSync(sink); } catch {} }
  }
}

/**
 * A long-lived process in the project's folder with its stdin, stdout and stderr as pipes (Stage 3.9p: a language
 * server, src/lsp/manager.ts; Stage 3.9v: a background task): the project's shell script as run() uses it (its own
 * session and process group, the project's environment plus `env`), argv exec'd as it is. It runs until kill(), the
 * entry stopping (ProjectRunners release / stop: it is one of runner.running) or its own exit; `exited` answers the exit
 * status (null: killed). `pid` is the leader's (the process tree a monitor reads). RAW output: mask before showing it.
 */
export type LongProc = {
  pid?: number;
  write(bytes: Uint8Array): void;
  end(): void;
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number | null>;
  /**
   * Kills its process group. (Stage 9.5i, D451) `{signal: "SIGINT", graceMs}`: the group gets SIGINT first (a program
   * that saves its state on it: agy) and SIGKILL after graceMs unless it ended; a kill() without it while it waits kills
   * at once. A backend that cannot (an SSH host's) kills at once. Either way `exited` answers null.
   */
  kill(o?: LongKill): void;
  /** The process tree's resident memory (MB), when the backend can read it remotely (Stage 3.9q: an SSH host's ps). */
  memoryMB?(): Promise<number | undefined>;
};
export type LongKill = { signal: "SIGINT"; graceMs: number };
export async function spawnLong(runner: ProjectRunner, argv: readonly string[], opts: { cwd?: string; env?: Record<string, string>; net?: boolean; userCommand?: boolean } = {}): Promise<LongProc> {
  const extraEnv = checkLaunch(argv, opts.env, true);
  const real = await commandCwd(runner.root, opts.cwd);
  const cmd = launchArgv(runner, "piayn-long", [...envOperands(extraEnv), ...argv]);
  const proc = Bun.spawn(cmd, { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: runner.env, cwd: real, detached: true });
  let killed = false, interrupted = false, grace: ReturnType<typeof setTimeout> | undefined;
  const hard = () => { if (killed) return; killed = true; if (grace) clearTimeout(grace); killGroup(proc); };
  const kill = (o?: LongKill) => {
    if (killed) return;
    if (o?.signal !== "SIGINT" || interrupted || proc.exitCode !== null || proc.signalCode !== null) return hard();
    // (Stage 9.5i) SIGINT to the group (the leader leads it: spawned detached), SIGKILL after the grace
    interrupted = true;
    try { process.kill(-proc.pid, "SIGINT"); } catch { return hard(); }
    grace = setTimeout(hard, Math.max(0, o.graceMs));
  };
  runner.running.add(hard);
  // (an interrupted leader that ended: what it left in its group goes now, as a kill's would)
  const exited = proc.exited.then((c) => { runner.running.delete(hard); if (interrupted) hard(); return killed || interrupted ? null : c; });
  const stdin = proc.stdin as import("bun").FileSink;
  return {
    pid: proc.pid,
    write: (b) => { stdin.write(b); stdin.flush(); },
    end: () => { try { stdin.end(); } catch {} },
    stdout: proc.stdout as ReadableStream<Uint8Array>,
    stderr: proc.stderr as ReadableStream<Uint8Array>,
    exited,
    kill,
  };
}

/**
 * Kills a command started through a project's shell script (Stage 4.7c): its whole process group (it leads one:
 * spawned detached), also after the leader exited (a background child it left still holds the output pipes: a run's
 * timeout then ends it), and (Stage 10.5b, D512) everything below the leader that left the group (`timeout 600 sleep`,
 * a child in a session of its own whose parent still runs): the group is stopped at once (SIGSTOP: nothing in it forks
 * or exits, the leader keeps its children), then (Stage 10.5b c2) src/ssh/remote-tree.ts endTree on this computer's ps
 * — asynchronous, a look shared by the kills of the same moment (a ps is ~20-50 ms, and many runs killed together must
 * not hold the event loop): what is below the leader is stopped, looked at again until nothing new turns up (a loop
 * that keeps forking outside the group leaves nothing), and SIGKILLed with the group and the process itself. A leader
 * that already exited: its group while a member keeps its id (groupHasMembersAsync, Stage 10.5l: no synchronous ps). A child that left both the group and
 * its parent is the marker's (release() and stop() of the runners, the lifeline, the next start). `look`: tests.
 */
export function killGroup(proc: Subprocess, look: () => Promise<ProcTable | undefined> = sharedTable): void {
  const pid = proc.pid;
  const kill = (p: number) => { try { process.kill(p, "SIGKILL"); } catch {} };
  if (proc.exitCode !== null || proc.signalCode !== null) { void groupHasMembersAsync(pid).then((m) => { if (m) kill(-pid); }, () => {}); return; }
  try { process.kill(-pid, "SIGSTOP"); } catch {}
  const last = () => { kill(-pid); try { proc.kill("SIGKILL"); } catch {} };
  void (async () => {
    const first = await look().catch(() => undefined);
    const start = first?.get(pid)?.start;
    // our child, not reaped yet: the PID and the group are its (the first look is endTree's first)
    if (first && start) {
      let given = false;
      await endTreeAsync({ table: async () => (given ? look().catch(() => undefined) : ((given = true), first)) }, { pgid: pid, leader: { pid, start } });
    }
  })().catch(() => {}).finally(last);
}
let tableBatch: Promise<ProcTable | undefined> | undefined;
/** One ps table for the kills asked before it starts (a macrotask later). */
function sharedTable(): Promise<ProcTable | undefined> {
  return (tableBatch ??= new Promise<void>((r) => setTimeout(r, 0)).then(() => { tableBatch = undefined; return psTableOrNone(); }));
}
/** src/platform/proc.ts psTableAsync: undefined when it cannot be read (5 s at most). */
async function psTableOrNone(): Promise<ProcTable | undefined> {
  const r = await psTableAsync();
  return "table" in r ? r.table : undefined;
}

/**
 * Options git() always sets, before the caller's arguments, and its environment: src/git-safe.ts (Stage 6.8d: a leaf
 * module the SSH remote helper bundles too), re-exported here for the server's callers.
 */
export { GIT_SAFE_ARGS, GIT_SAFE_ENV };
/**
 * A local project's (Stage 4.7h, D220's remainder): GIT_CONFIG_GLOBAL=/dev/null, so the server's git reads no global
 * config (~/.gitconfig nor ~/.config/git/config). A local project's git has the user's real HOME, and a program its
 * global config names (a filter or merge driver: git starts one when it reads a changed file for diff, stash or
 * worktree add) would run whenever the server looks. The agent's own git (its bash) keeps the user's config; the global
 * attributes and ignore files are still read (they name no program: drivers come from config). Not on an SSH host: the
 * account's config is its own there (safe.directory on a shared machine) and nothing crosses a boundary (D159).
 * (Stage 6.4i, D351) GIT_NO_LAZY_FETCH=1: a local project's git has this computer's network since 6.4a; in a partial
 * clone a status, diff or worktree add the server runs would fetch a missing object from the remote the agent's config
 * names (its transport, an upload-pack command) and wait for it. In the sandbox it had no network; an SSH host's git
 * gets the same (src/ssh/remote.ts). The agent's own git keeps its lazy fetches.
 */
export const GIT_LOCAL_ENV: Record<string, string> = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_NO_LAZY_FETCH: "1" };
/** GIT_SAFE_ENV, with GIT_LOCAL_ENV unless the backend is an SSH host's: the environment of every git the server runs. */
export function gitSafeEnv(b: { kind?: ProjectBackend["kind"] }): Record<string, string> {
  return b.kind === "ssh" ? GIT_SAFE_ENV : { ...GIT_SAFE_ENV, ...GIT_LOCAL_ENV };
}

/** git <GIT_SAFE_ARGS> <args> in the project's folder (its backend's run()), in cwd (inside the project; default the root). */
export function git(b: Pick<ProjectBackend, "run"> & { kind?: ProjectBackend["kind"] }, cwd: string | undefined, args: readonly string[], opts: Omit<RunOptions, "cwd"> = {}): Promise<RunResult> {
  return b.run(["git", ...GIT_SAFE_ARGS, ...args], { ...opts, cwd, env: { ...gitSafeEnv(b), ...(opts.env ?? {}) } });
}
