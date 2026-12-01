// One entry per local project (Stage 6.4a, D351: every local project's tools run on this computer, the way a host-mode
// project's did since Stage 4.7c (D220) — the bwrap sandbox is gone, D348): its bash shell script (data/run/sh/<id>,
// 700: src/host-shell.ts hostShellScript — its own session, recorded under data/run/pgids/host/<id>, exactly hostToolEnv's
// environment, setpriv's parent-death signal, umask 022), its pool of file helpers (fs-helper.js started on this
// computer), and run() / spawnLong() through that script (each command its own process group, killed as a whole).
// All pools share one helper budget (FS_HELPER_MAX * 2 = 16); a pool unused for 10 minutes is stopped, and at most 32
// pools exist (the least recently used idle one is stopped first). HOME is the user's (PIAYN_HOST_HOME: another one,
// tests). release() (a project removed, an Archify session folder deleted) and stop() (the server stops) kill every
// session its shell still runs, the agent's bash commands and their background children too (reap.ts reapHostSessions).
// The host-mode switch and a project's setting (src/host-mode.ts) no longer change how anything runs (their routes and
// rows stay until wave 6.5).
// run() / git() (below) run one argv-based command in a project's folder for the server itself (git status, branch,
// file lists): infrastructure for worktrees, the branch display and @ mentions.
import { chmodSync, closeSync, existsSync, fchmodSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import type { Subprocess } from "bun";
import { BackendError, type Located, type PathKind, type ProjectBackend } from "./backend.ts";
import { hostToolEnv } from "./host-mode.ts";
import { lspPackagesDir } from "./lsp/bundle.ts";
import { binaryRel, ensureBinary, lspBinDir, targetOf } from "./lsp/binaries.ts";
import { cwdInside, workspaceConfiner } from "./confined-env.ts";
import { FS_CALL_TIMEOUT_MS, FS_HELPER_MAX, HelperBudget, HelperPool, type HelperProc } from "./fs-pool.ts";
import { hostPidDir, hostShellScript, writeHostFiles } from "./host-shell.ts";
import { groupHasMembers, reapHostSessions } from "./reap.ts";
import { SHELL_ENV_NAME as ENV_NAME } from "./ids.ts";

/**
 * host: an SSH remote project's (Stage 3.9b3): it does not run here, get() refuses it (its path is another machine's).
 * sandboxOff: the owner's host-mode setting (Stage 4.7c; Stage 6.4a: read and kept, no longer changes anything here).
 */
export type SandboxProject = { id: string; path: string; host?: string; sandboxOff?: number };
/**
 * A local project's entry, which is also its ProjectBackend (src/backend.ts, Stage 3.9b2): run() in its folder, its
 * helper pool, the host's realpath checks of its root (localLocate, localPathKind, localRepoAbove). `env`: the whole
 * environment its commands get (host-mode.ts hostToolEnv); `homePath` their HOME. `running`: the kill functions of the
 * run() / spawnLong() commands in flight (killed when the entry goes).
 */
export type ProjectSandbox = ProjectBackend & { kind: "local"; shellPath: string; shellScript: string; fs: HelperPool; homePath: string; env: Record<string, string>; running: Set<() => void> };

/** A local project's root, its session folder and its confiner (the host realpath walk; src/confined-env.ts workspaceConfiner). */
export async function localLocate(root: string, o: { cwd?: string; tilde?: boolean } = {}): Promise<Located> {
  let rootReal: string;
  try { rootReal = realpathSync(root); } catch { throw new BackendError("root_missing", "the project folder is gone"); }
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
function localSandbox(root: string, parts: Pick<ProjectSandbox, "shellPath" | "shellScript" | "fs" | "homePath" | "env" | "running">): ProjectSandbox {
  const sb: ProjectSandbox = {
    kind: "local", envId: "node:local", root, ...parts,
    run: (argv, opts) => run(sb, argv, opts),
    locate: (o) => localLocate(root, o),
    pathKind: localPathKind,
    repoAbove: () => localRepoAbove(root),
    realpath: async (p) => { try { return realpathSync(p); } catch { return undefined; } },
    spawn: (argv, opts) => spawnLong(sb, argv, opts),
    // the shipped language servers from their own folders, with the server's bun (Stage 6.4a: nothing is mounted)
    lspHost: async () => {
      const bundle = lspPackagesDir();
      if (!bundle) throw new Error("language servers are off (PIAYN_LSP_DIR=off)");
      return { runtime: process.execPath, bundle };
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
  return sb;
}
/**
 * A project's file helper (Stage 4.7c's host-mode helper; Stage 6.4a: every project's): fs-helper.js started on this
 * computer, with the host environment only (env -i), in the project's folder. It serves calls on any path (the file
 * tools are not confined: confined-env.ts createConfinedEnv `unconfined`); it is still a helper so a FIFO or a huge file
 * can only hang or fill it, never the server (the per-call timeout kills it).
 */
function hostHelper(helperJs: string, root: string, env: Record<string, string>): HelperProc {
  return Bun.spawn(["/usr/bin/env", "-i", ...Object.entries(env).map(([k, v]) => `${k}=${v}`), process.execPath, helperJs, root], {
    stdin: "pipe", stdout: "pipe", stderr: "ignore", cwd: root, env: {},
  }) as unknown as HelperProc;
}

export type ProjectSandboxesOptions = {
  runDir: string; pgids: string; helperJs: string;
  /**
   * `hostHome`: HOME of the commands (default the user's, os.homedir(); tests: a temporary folder); `hostEnv`: their
   * environment (default host-mode.ts hostToolEnv(hostHome)).
   */
  hostHome?: string;
  hostEnv?: (home: string) => Record<string, string>;
  log?: (l: string) => void;
  /** Helpers across every pool (default FS_HELPER_MAX * 2 = 16). */
  budget?: number;
  /** Helpers per pool (default 4) and idle helpers kept per pool (default 1). */
  poolMax?: number; poolIdle?: number;
  /** A pool without calls this long is stopped (default 10 min); at most maxPools pools (default 32). */
  idleMs?: number; maxPools?: number;
  timeoutMs?: number;
};

type Entry = { path: string; sb: ProjectSandbox; written: string };

export class ProjectSandboxes {
  private entries = new Map<string, Entry>();
  readonly budget: HelperBudget;
  private timer: ReturnType<typeof setInterval>;
  private stopped = false;
  constructor(private o: ProjectSandboxesOptions) {
    this.budget = new HelperBudget(o.budget ?? FS_HELPER_MAX * 2);
    writeHostFiles(o.runDir, o.pgids);
    mkdirSync(join(o.runDir, "sh"), { recursive: true, mode: 0o700 });
    rmSync(join(o.runDir, "sandbox-sh"), { force: true }); // the single shell of piayn before projects
    this.timer = setInterval(() => this.sweep(), 60_000);
    (this.timer as any).unref?.();
  }

  /** The project's entry, created on first use (its shell script, its helper pool). */
  get(p: SandboxProject): ProjectSandbox {
    if (this.stopped) throw new Error("sandboxes stopped");
    // fail-safe (D160): a remote project's path must never become this machine's folder of the same name
    if (p.host) throw new Error(`project ${p.id} is on an SSH host: it has no local sandbox`);
    const old = this.entries.get(p.id);
    if (old && old.path !== p.path) { stopSandbox(old.sb); this.entries.delete(p.id); }
    let e = this.entries.get(p.id);
    if (!e) {
      if (this.entries.size >= (this.o.maxPools ?? 32)) this.evictOne();
      const log = (l: string) => this.o.log?.(`[${p.id}] ${l}`);
      const pool = { max: this.o.poolMax ?? 4, maxIdle: this.o.poolIdle ?? 1, budget: this.budget };
      const shellPath = join(this.o.runDir, "sh", p.id);
      const hostHome = this.o.hostHome ?? homedir();
      const env = (this.o.hostEnv ?? hostToolEnv)(hostHome);
      const fs = new HelperPool(log, this.o.timeoutMs ?? FS_CALL_TIMEOUT_MS, { ...pool, spawn: async () => hostHelper(this.o.helperJs, p.path, env) });
      mkdirSync(hostPidDir(this.o.pgids, p.id), { recursive: true, mode: 0o700 });
      const shellScript = hostShellScript(this.o.runDir, this.o.pgids, env, p.id);
      e = { path: p.path, sb: localSandbox(p.path, { shellPath, shellScript, fs, homePath: hostHome, env, running: new Set() }), written: "" };
      this.entries.set(p.id, e);
    }
    // (re)written when its content changes; compared with the file on disk, so a script deleted or edited behind our
    // back is restored (the bash tool runs it; run() and spawnLong() run its text, src/project-sandbox.ts launchArgv)
    const script = e.sb.shellScript;
    let onDisk = "";
    try { onDisk = e.written === script ? readFileSync(e.sb.shellPath, "utf8") : ""; } catch {}
    if (onDisk !== script) {
      writeFileSync(e.sb.shellPath, script, { mode: 0o700 });
      chmodSync(e.sb.shellPath, 0o700);
      e.written = script;
    }
    // most recently used last (Map order) for the LRU eviction
    this.entries.delete(p.id);
    this.entries.set(p.id, e);
    return e.sb;
  }

  /**
   * run() in a project's folder: `target` is a project (its entry is created on first use, like get()), an id whose
   * entry exists or an entry that is still current (not released, replaced or stopped: stop()/release() could not
   * kill its commands any more). The output is raw (see run()). Every failure is a rejection, never a synchronous throw.
   */
  async run(target: SandboxProject | ProjectSandbox | string, argv: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
    if (this.stopped) throw new Error("sandboxes stopped");
    let sb: ProjectSandbox;
    if (typeof target === "string") {
      const e = this.entries.get(target);
      if (!e) throw new Error(`no sandbox for project ${target}`);
      sb = e.sb;
    } else if ("shellPath" in target) {
      if (![...this.entries.values()].some((e) => e.sb === target)) throw new Error("sandbox released");
      sb = target;
    } else sb = this.get(target);
    return run(sb, argv, opts);
  }

  /** Stops the least recently used pool with no call (and no run()) in flight. */
  private evictOne(): void {
    for (const [id, e] of this.entries) {
      if (e.sb.fs.active === 0 && e.sb.running.size === 0) { stopSandbox(e.sb); this.entries.delete(id); return; }
    }
  }
  /** Stops pools without calls for idleMs. */
  sweep(now = Date.now()): void {
    for (const [id, e] of [...this.entries]) {
      if (e.sb.fs.active === 0 && e.sb.running.size === 0 && now - e.sb.fs.lastUsed > (this.o.idleMs ?? 600_000)) { stopSandbox(e.sb); this.entries.delete(id); }
    }
  }
  /**
   * A removed project (or a deleted session's Archify folder): its pool stops and its shell script goes, and every
   * session its shell still runs on this computer is killed (the agent's bash commands and their children too, which
   * the pool does not hold), even when its pool was already stopped for being idle.
   */
  release(id: string): void {
    const e = this.entries.get(id);
    if (e) { stopSandbox(e.sb); this.entries.delete(id); }
    rmSync(join(this.o.runDir, "sh", id), { force: true });
    reapHostSessions(hostPidDir(this.o.pgids, id), { one: true });
  }
  get pools(): number { return this.entries.size; }
  /** Live helpers across every pool. */
  get helpers(): number { let n = 0; for (const e of this.entries.values()) n += e.sb.fs.helpers; return n; }
  helperPids(): number[] { return [...this.entries.values()].flatMap((e) => e.sb.fs.helperPids); }
  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
    for (const e of this.entries.values()) stopSandbox(e.sb);
    this.entries.clear();
    reapHostSessions(join(this.o.pgids, "host")); // every session the projects' shells still run ends with the server
  }
  /** Whether a pool currently exists for the id (tests). */
  has(id: string): boolean { return this.entries.has(id); }
}

/**
 * Stops a project's helper pool and kills its run() commands (an idle sweep too: the agent's bash commands, not in
 * the pool, keep running; release() kills those).
 */
function stopSandbox(sb: ProjectSandbox): void {
  sb.fs.stop();
  for (const kill of [...sb.running]) kill();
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
const launchArgv = (sb: ProjectSandbox, tag: string, operands: readonly string[]) => ["/bin/bash", "-c", sb.shellScript, sb.shellPath, "-c", 'exec "$@"', tag, ...operands];

/**
 * Runs argv in the project's folder on this computer, the way the agent's bash runs (the project's shell script: its
 * own session and process group, exactly the project's environment, umask 022, the parent-death signal) for the
 * server itself. argv is passed as it is (the script's `exec "$@"`): no shell ever parses it. The cwd is checked first
 * (realpath inside the project root, an existing folder). Timeout, abort and the entry stopping kill its whole process
 * group (killGroup: a background child it left too); a killed run waits at most RUN_KILL_GRACE_MS after the leader's
 * exit for the pipes' end of file (something that left the group still holding them), then drops the rest.
 *
 * The output is RAW: anything shown in the browser or written to a log must go through maskAll (display) or maskExec
 * first; never hand stdout/stderr to a log line as they are.
 */
export async function run(sb: ProjectSandbox, argv: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const extraEnv = checkLaunch(argv, opts.env, false);
  const real = await commandCwd(sb.root, opts.cwd);
  const env = envOperands(extraEnv);
  // env(1) reads NAME=VALUE operands up to the command: a command name containing "=" would be taken for one
  if (env.length && argv[0]!.includes("=")) throw new Error("invalid argv");
  const cmd = launchArgv(sb, "piayn-run", [...env, ...argv]);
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
    proc = Bun.spawn(cmd, { stdin, stdout: "pipe", stderr: "pipe", env: sb.env, cwd: real, detached: true });
  } catch (e) {
    if (sink !== undefined) closeSync(sink);
    throw e;
  }
  let timedOut = false, killed = false, onKilled = () => {};
  const killedP = new Promise<void>((r) => { onKilled = r; });
  const kill = () => { if (killed) return; killed = true; killGroup(proc); onKilled(); };
  sb.running.add(kill);
  const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
  const onAbort = () => kill();
  opts.signal?.addEventListener("abort", onAbort);
  let truncated = false;
  let sinkError: unknown;
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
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
    // (a child that left it: setsid, a daemon); never wait for it forever. A run that ended by itself never gets here.
    const late = Promise.all([killedP, proc.exited]).then(() => new Promise<"late">((r) => { grace = setTimeout(() => r("late"), RUN_KILL_GRACE_MS); }));
    if ((await Promise.race([output, late])) === "late") for (const r of readers) r.cancel().catch(() => {});
    const [stdout, stderr] = await output;
    if (sinkError !== undefined) throw sinkError;
    return { code: killed ? null : code, stdout, stderr, truncated, timedOut };
  } finally {
    clearTimeout(timer);
    clearTimeout(grace);
    opts.signal?.removeEventListener("abort", onAbort);
    sb.running.delete(kill);
    if (sink !== undefined) { try { closeSync(sink); } catch {} }
  }
}

/**
 * A long-lived process in the project's folder with its stdin, stdout and stderr as pipes (Stage 3.9p: a language
 * server, src/lsp/manager.ts; Stage 3.9v: a background task): the project's shell script as run() uses it (its own
 * session and process group, the project's environment plus `env`), argv exec'd as it is. It runs until kill(), the
 * entry stopping (ProjectSandboxes release / stop: it is one of sb.running) or its own exit; `exited` answers the exit
 * status (null: killed). `pid` is the leader's (the process tree a monitor reads). RAW output: mask before showing it.
 */
export type LongProc = {
  pid?: number;
  write(bytes: Uint8Array): void;
  end(): void;
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number | null>;
  kill(): void;
  /** The process tree's resident memory (MB), when the backend can read it remotely (Stage 3.9q: an SSH host's ps). */
  memoryMB?(): Promise<number | undefined>;
};
export async function spawnLong(sb: ProjectSandbox, argv: readonly string[], opts: { cwd?: string; env?: Record<string, string>; net?: boolean } = {}): Promise<LongProc> {
  const extraEnv = checkLaunch(argv, opts.env, true);
  const real = await commandCwd(sb.root, opts.cwd);
  const cmd = launchArgv(sb, "piayn-long", [...envOperands(extraEnv), ...argv]);
  const proc = Bun.spawn(cmd, { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: sb.env, cwd: real, detached: true });
  let killed = false;
  const kill = () => { if (killed) return; killed = true; killGroup(proc); };
  sb.running.add(kill);
  const exited = proc.exited.then((c) => { sb.running.delete(kill); return killed ? null : c; });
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
 * spawned detached, its shell script checks), also after the leader exited (a background child it left still holds
 * the output pipes: a run's timeout then ends it), then the process itself in case the group signal could not be sent.
 * A child that left the group (setsid, a daemon) is not reached (release() and stop() reach its session).
 */
export function killGroup(proc: Subprocess): void {
  // (a leader gone and its group empty: the number may lead an unrelated group by now; members keep it from reuse)
  const exited = proc.exitCode !== null || proc.signalCode !== null;
  if (!exited || groupHasMembers(proc.pid)) { try { process.kill(-proc.pid, "SIGKILL"); } catch {} }
  if (!exited) { try { proc.kill("SIGKILL"); } catch {} }
}

/**
 * Options git() always sets, before the caller's arguments. The project's own .git/config, hooks and attributes are
 * written by the agent: nothing in them may run a program the server did not ask for, or wait for input.
 * - core.fsmonitor=false: no fsmonitor hook program; core.hooksPath=/dev/null: no hooks (pre-commit, post-checkout...).
 * - --no-pager: never a pager. GIT_TERMINAL_PROMPT=0 and stdin at /dev/null: never a credential prompt.
 * - GIT_CONFIG_NOSYSTEM=1: no /etc/gitconfig; on this computer no global config either (gitSafeEnv below).
 * - GIT_OPTIONAL_LOCKS=0: a read (status) does not take index.lock, so it never races the agent's own git.
 * - GIT_LITERAL_PATHSPECS=1: pathspecs are plain paths (they may come from the browser): no globs, no ":(...)" magic.
 * Not set here: --no-ext-diff / --no-textconv; a caller of diff, log -p, show or blame passes them. A local git has
 * this computer's network, as the agent's own git has (Stage 6.4a; no protocol.allow=never: it would also refuse local
 * paths and file://, e.g. for a worktree or a local clone; an SSH host's git gets it, src/ssh/remote.ts). Every program
 * git might still start from the repository's config (a filter driver, a merge driver) runs with the project's
 * environment, as the agent's bash would run it.
 * - color.ui=false and the per-command color.* (which override color.ui): no ANSI escapes even when the repository's
 *   config says "always"; core.quotePath=true: non-ASCII paths quoted the default way.
 * Other output-format settings (status.short, diff.noprefix, ...) stay the agent's: callers parse only porcelain, -z
 * or --format output and treat it as untrusted text.
 * The output is RAW (see run()): mask it before it reaches the browser or a log.
 */
export const GIT_SAFE_ARGS: readonly string[] = [
  "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.quotePath=true",
  ...["ui", "advice", "branch", "diff", "grep", "interactive", "push", "remote", "showBranch", "status", "transport"].flatMap((k) => ["-c", `color.${k}=false`]),
  "--no-pager",
];
export const GIT_SAFE_ENV: Record<string, string> = { GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0", GIT_LITERAL_PATHSPECS: "1" };
/**
 * A local project's (Stage 4.7h, D220's remainder): GIT_CONFIG_GLOBAL=/dev/null, so the server's git reads no global
 * config (~/.gitconfig nor ~/.config/git/config). A local project's git has the user's real HOME, and a program its
 * global config names (a filter or merge driver: git starts one when it reads a changed file for diff, stash or
 * worktree add) would run whenever the server looks. The agent's own git (its bash) keeps the user's config; the global
 * attributes and ignore files are still read (they name no program: drivers come from config). Not on an SSH host: the
 * account's config is its own there (safe.directory on a shared machine) and nothing crosses a boundary (D159).
 */
export const GIT_LOCAL_ENV: Record<string, string> = { GIT_CONFIG_GLOBAL: "/dev/null" };
/** GIT_SAFE_ENV, with GIT_LOCAL_ENV unless the backend is an SSH host's: the environment of every git the server runs. */
export function gitSafeEnv(b: { kind?: ProjectBackend["kind"] }): Record<string, string> {
  return b.kind === "ssh" ? GIT_SAFE_ENV : { ...GIT_SAFE_ENV, ...GIT_LOCAL_ENV };
}

/** git <GIT_SAFE_ARGS> <args> in the project's folder (its backend's run()), in cwd (inside the project; default the root). */
export function git(b: Pick<ProjectBackend, "run"> & { kind?: ProjectBackend["kind"] }, cwd: string | undefined, args: readonly string[], opts: Omit<RunOptions, "cwd"> = {}): Promise<RunResult> {
  return b.run(["git", ...GIT_SAFE_ARGS, ...args], { ...opts, cwd, env: { ...gitSafeEnv(b), ...(opts.env ?? {}) } });
}
