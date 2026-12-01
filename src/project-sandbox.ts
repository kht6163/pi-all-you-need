// One sandbox per project: its bash shell script (data/run/sh/<projectId>, 700) and its own pool of file helpers.
// A pool's helpers bind ONLY that project's root: the TOCTOU defence of fs-helper.ts relies on the mount namespace
// holding nothing but this root, so helpers are never shared between projects. All pools share one helper budget
// (FS_HELPER_MAX * 2 = 16); a pool unused for 10 minutes is stopped, and at most 32 pools exist (the least recently
// used idle one is stopped first). The shared in-sandbox files (fwd.py, entry.sh, node-proxy.cjs), the pidfile dir,
// the reaper and the proxy socket are the same for every project.
// run() / git() (below) run one argv-based command in a project's sandbox for the server itself (git status, branch,
// file lists): infrastructure for worktrees, the branch display and @ mentions.
// A host-mode project (Stage 4.7c, D220, src/host-mode.ts: the owner turned its sandbox off and the switch is on) gets
// the same object without bwrap: its shell script runs commands on this computer (host-shell.ts hostShellScript), its
// file helpers are the same helper started on the host, run() / spawnLong() go through that script (its own process
// group, killed as a whole), HOME is the user's. get() decides the mode on every call (hostMode) and replaces the
// project's entry when it changed (as release() does): its helpers and its run() / spawnLong() commands in flight are
// killed with the old entry (a language server or a background task stops); leaving host mode (and release(), the
// kill switch) also kills every session its shell still runs on this computer, the agent's bash commands too
// (reap.ts reapHostSessions).
import { chmodSync, closeSync, existsSync, fchmodSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import type { Subprocess } from "bun";
import { BackendError, type Located, type PathKind, type ProjectBackend } from "./backend.ts";
import { hostToolEnv } from "./host-mode.ts";
import { LSP_MOUNT, lspPackagesDir } from "./lsp/bundle.ts";
import { binaryRel, ensureBinary, LSP_BIN_MOUNT, lspBinDir, targetOf } from "./lsp/binaries.ts";
import { bwrapPath, commandBwrapArgs, SandboxFs, SCRATCH_HOME, sandboxShellScript, writeSandboxFiles, type SandboxLayout, type SandboxNet } from "./sandbox.ts";
import { cwdInside, workspaceConfiner } from "./confined-env.ts";
import { FS_CALL_TIMEOUT_MS, FS_HELPER_MAX, HelperBudget, type HelperProc } from "./fs-pool.ts";
import { hostPidDir, hostShellScript, pdeathPrefix, toolEnv } from "./host-shell.ts";
import { groupHasMembers, reapHostSessions } from "./reap.ts";
import { SHELL_ENV_NAME as ENV_NAME } from "./ids.ts";
import { mapInto, POSIX_PATHS } from "./path-flavor.ts";

/**
 * host: an SSH remote project's (Stage 3.9b3): it has no sandbox here, get() refuses it (its path is another machine's).
 * sandboxOff: the owner's host-mode setting (Stage 4.7c; whether it applies is ProjectSandboxesOptions.hostMode's call).
 */
export type SandboxProject = { id: string; path: string; host?: string; sandboxOff?: number };
/**
 * A local project's sandbox, which is also its ProjectBackend (src/backend.ts, Stage 3.9b2): run() in it, its helper
 * pool, the host's realpath checks of its root (localLocate, localPathKind, localRepoAbove — what the server did
 * before the seam). `running`: the kill functions of the run() commands in flight (killed when the sandbox goes).
 * `unsandboxed` (Stage 4.7c): a host-mode project's, with the environment its commands get (host-mode.ts hostToolEnv).
 */
export type ProjectSandbox = ProjectBackend & { kind: "local"; layout: SandboxLayout; shellPath: string; fs: SandboxFs; homePath: string; running: Set<() => void>; unsandboxed?: { env: Record<string, string> } };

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
/** The sandbox object of a project, with its backend methods. */
function localSandbox(root: string, parts: Pick<ProjectSandbox, "layout" | "shellPath" | "fs" | "homePath" | "running" | "unsandboxed">): ProjectSandbox {
  const host = parts.unsandboxed !== undefined;
  const sb: ProjectSandbox = {
    kind: "local", envId: "node:local", root, ...parts,
    run: (argv, opts) => run(sb, argv, opts),
    locate: (o) => localLocate(root, o),
    pathKind: localPathKind,
    repoAbove: () => localRepoAbove(root),
    realpath: async (p) => { try { return realpathSync(p); } catch { return undefined; } },
    spawn: (argv, opts) => spawnLong(sb, argv, opts),
    // (a host-mode project, Stage 4.7c: the folders themselves, nothing is mounted)
    lspHost: async () => {
      const bundle = host ? lspPackagesDir() : LSP_MOUNT;
      if (!bundle) throw new Error("language servers are off (PIAYN_LSP_DIR=off)");
      return { runtime: "/usr/local/bin/bun", bundle };
    },
    lspBinary: async (name) => {
      const target = targetOf(process.platform, process.arch);
      if (!target) throw new Error(`no ${name} build for this computer (${process.platform} ${process.arch})`);
      const b = await ensureBinary(name, target);
      const dir = host ? lspBinDir() : LSP_BIN_MOUNT;
      if (!dir) throw new Error(`no folder for ${name}`);
      return `${dir}/${binaryRel(name, b.version, target)}/${b.file}`;
    },
  };
  return sb;
}
/**
 * A host-mode project's file helper (Stage 4.7c): fs-helper.js started on this computer (no bwrap), with the host
 * environment only (env -i), in the project's folder. It serves calls on any path: a host-mode project's file tools are
 * not confined (confined-env.ts createConfinedEnv `unconfined`); it is still a helper so a FIFO or a huge file can only hang
 * or fill it, never the server (the per-call timeout kills it).
 */
function hostHelper(helperJs: string, root: string, env: Record<string, string>): HelperProc {
  return Bun.spawn(["/usr/bin/env", "-i", ...Object.entries(env).map(([k, v]) => `${k}=${v}`), process.execPath, helperJs, root], {
    stdin: "pipe", stdout: "pipe", stderr: "ignore", cwd: root, env: {},
  }) as unknown as HelperProc;
}

export type ProjectSandboxesOptions = {
  runDir: string; pgids: string; helperJs: string; net: SandboxNet; proxySocket?: string;
  /** $PIAYN_HOME/homes: the scratch HOME of each project (homes/<id>, 700, created on first use). */
  homesDir: string;
  /**
   * Stage 4.7c (D220): whether a project runs without the sandbox now (src/host-mode.ts createHostModes active; absent:
   * never). Asked on every get(). `hostHome`: HOME of host-mode commands (default the user's, os.homedir(); tests: a
   * temporary folder); `hostEnv`: their environment (default host-mode.ts hostToolEnv(hostHome)).
   */
  hostMode?: (p: SandboxProject) => boolean;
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

type Entry = { path: string; host: boolean; sb: ProjectSandbox; script: string };

export class ProjectSandboxes {
  private entries = new Map<string, Entry>();
  readonly budget: HelperBudget;
  private timer: ReturnType<typeof setInterval>;
  private stopped = false;
  constructor(private o: ProjectSandboxesOptions) {
    this.budget = new HelperBudget(o.budget ?? FS_HELPER_MAX * 2);
    writeSandboxFiles(o.runDir, o.pgids);
    mkdirSync(join(o.runDir, "sh"), { recursive: true, mode: 0o700 });
    rmSync(join(o.runDir, "sandbox-sh"), { force: true }); // the single shell of piayn before projects
    this.timer = setInterval(() => this.sweep(), 60_000);
    (this.timer as any).unref?.();
  }

  /** The project's sandbox, created on first use (its HOME directory, its shell script, its helper pool). */
  get(p: SandboxProject): ProjectSandbox {
    if (this.stopped) throw new Error("sandboxes stopped");
    // fail-safe (D160): a remote project's path must never become a bwrap bind of this machine's folder of the same name
    if (p.host) throw new Error(`project ${p.id} is on an SSH host: it has no local sandbox`);
    // (Stage 4.7c) the project's mode now: a change replaces its entry, as a moved path does
    const host = this.o.hostMode?.(p) === true;
    const old = this.entries.get(p.id);
    if (old && (old.path !== p.path || old.host !== host)) {
      stopSandbox(old.sb);
      this.entries.delete(p.id);
      // (leaving host mode: what it still runs on this computer, the agent's bash too, goes with it)
      if (old.host) { reapHostSessions(hostPidDir(this.o.pgids, p.id), { one: true }); this.o.log?.(`[${p.id}] runs in its sandbox again`); }
    }
    let e = this.entries.get(p.id);
    if (!e) {
      if (this.entries.size >= (this.o.maxPools ?? 32)) this.evictOne();
      const src = join(this.o.homesDir, p.id);
      mkdirSync(src, { recursive: true, mode: 0o700 });
      const home = { src, dst: SCRATCH_HOME };
      const layout: SandboxLayout = { workspace: p.path, net: this.o.net, proxySocket: this.o.net !== "off" ? this.o.proxySocket : undefined, runDir: this.o.runDir, home };
      const log = (l: string) => this.o.log?.(`[${p.id}] ${l}`);
      const pool = { max: this.o.poolMax ?? 4, maxIdle: this.o.poolIdle ?? 1, budget: this.budget };
      const shellPath = join(this.o.runDir, "sh", p.id);
      if (host) {
        const hostHome = this.o.hostHome ?? homedir();
        const env = (this.o.hostEnv ?? hostToolEnv)(hostHome);
        const fs = new SandboxFs(this.o.helperJs, undefined, log, this.o.timeoutMs ?? FS_CALL_TIMEOUT_MS, { ...pool, spawn: async () => hostHelper(this.o.helperJs, p.path, env) });
        mkdirSync(hostPidDir(this.o.pgids, p.id), { recursive: true, mode: 0o700 });
        e = { path: p.path, host, sb: localSandbox(p.path, { layout, shellPath, fs, homePath: hostHome, running: new Set(), unsandboxed: { env } }), script: "" };
        log("runs without the sandbox (host mode): its tools run on this computer");
      } else {
        const fs = new SandboxFs(this.o.helperJs, layout, log, this.o.timeoutMs ?? FS_CALL_TIMEOUT_MS, pool);
        e = { path: p.path, host, sb: localSandbox(p.path, { layout, shellPath, fs, homePath: SCRATCH_HOME, running: new Set() }), script: "" };
      }
      this.entries.set(p.id, e);
    }
    // (re)written when its content changes (e.g. the bwrap binary moved); compared with the file on disk, so a
    // script deleted or edited behind our back is restored
    const script = e.sb.unsandboxed ? hostShellScript(this.o.runDir, this.o.pgids, e.sb.unsandboxed.env, p.id) : sandboxShellScript(this.o.runDir, this.o.pgids, e.sb.layout);
    let onDisk = "";
    try { onDisk = e.script === script ? readFileSync(e.sb.shellPath, "utf8") : ""; } catch {}
    if (onDisk !== script) {
      writeFileSync(e.sb.shellPath, script, { mode: 0o700 });
      chmodSync(e.sb.shellPath, 0o700);
      e.script = script;
    }
    // most recently used last (Map order) for the LRU eviction
    this.entries.delete(p.id);
    this.entries.set(p.id, e);
    return e.sb;
  }

  /**
   * run() in a project's sandbox: `target` is a project (its sandbox is created on first use, like get()), an id whose
   * sandbox exists or a sandbox that is still current (not released, replaced or stopped: stop()/release() could not
   * kill its commands any more). The output is raw (see run()). Every failure is a rejection, never a synchronous throw.
   */
  async run(target: SandboxProject | ProjectSandbox | string, argv: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
    if (this.stopped) throw new Error("sandboxes stopped");
    let sb: ProjectSandbox;
    if (typeof target === "string") {
      const e = this.entries.get(target);
      if (!e) throw new Error(`no sandbox for project ${target}`);
      sb = e.sb;
    } else if ("layout" in target) {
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
   * A removed project: its pool stops and its shell script goes. Its HOME directory (homes/<id>) stays on disk, like
   * every other file a project leaves behind. Also the host-mode kill switch (Stage 4.7c: the switch, the project's
   * setting, a guard): every session its shell still runs on this computer is killed (the agent's bash commands and
   * their children too, which the pool does not hold), even when its pool was already stopped for being idle.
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
    reapHostSessions(join(this.o.pgids, "host")); // (Stage 4.7c) as the sandboxes' commands end with the server
  }
  /** Whether a pool currently exists for the id (tests). */
  has(id: string): boolean { return this.entries.has(id); }
}

/**
 * Stops a project's helper pool and kills its run() commands (an idle sweep too: a host-mode project's bash commands,
 * not in the pool, keep running; the kill switch is release()).
 */
function stopSandbox(sb: ProjectSandbox): void {
  sb.fs.stop();
  for (const kill of [...sb.running]) kill();
}

export type RunOptions = {
  /** Working directory: absolute or relative to the project root, must be an existing folder inside it (default the root). */
  cwd?: string;
  /** Killed (the whole sandbox) after this long (default RUN_TIMEOUT_MS); the result then has timedOut and code null. */
  timeoutMs?: number;
  /** Bytes kept of stdout and of stderr, each (default RUN_MAX_BYTES); the rest is read and dropped (truncated). */
  maxBytes?: number;
  /** Keep the last maxBytes of each stream instead of the first (a check's failures are at its end; goals.ts). */
  keepTail?: boolean;
  /**
   * A host file stdout is written to instead (Stage 3.5c: push's bundle): an absolute path whose last component must
   * not exist yet (O_CREAT|O_EXCL: a file or a link there, a dangling one included, is refused, not followed; mode 600;
   * refused before anything runs). Links in the parent folders are followed: the caller picks a server-owned folder no
   * project can reach (push: data/push/tmp under the D117 guard). The bytes go there as they are (result.stdout is "").
   * At most maxBytes are written: the first byte past them kills the command, the file then holds exactly maxBytes and
   * truncated is set (code null, not timedOut). With a sink, truncated means only that the file was cut: stderr is
   * collected as without it but keeps at most min(maxBytes, RUN_MAX_BYTES) (maxBytes is the file's cap, maybe hundreds
   * of MiB, not memory to hold) and is cut silently. The file stays whatever happens, the caller removes it. Not with
   * keepTail.
   */
  stdoutTo?: string;
  /** Written to the command's stdin, which is otherwise /dev/null (a prompt never waits for input). */
  stdin?: string | Uint8Array;
  /** Extra environment variables (names [A-Za-z_][A-Za-z0-9_]*), set over the sandbox's allowlisted environment. */
  env?: Record<string, string>;
  /** true: the project's network mode (the egress proxy when it has one). Default false: no network at all. */
  net?: boolean;
  /**
   * Host folders bound read-only at their own paths besides the root (Stage 3.9m, SandboxLayout.readOnly: an Archify
   * finalize's repository): absolute, real, never "/" and never one that holds the root (refused before anything runs).
   */
  readOnly?: readonly string[];
  signal?: AbortSignal;
};
/** code: the exit status, null when the command was killed (timeout, abort, the sandbox stopped). */
export type RunResult = { code: number | null; stdout: string; stderr: string; truncated: boolean; timedOut: boolean };

export const RUN_TIMEOUT_MS = 10_000;
export const RUN_MAX_BYTES = 1024 * 1024;
/** A killed run waits this long after bwrap's exit for its output's end of file, then drops the rest (killSandbox). */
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
 * The cwd inside the sandbox for `real` (the host realpath the confiner gave, inside the root): an existing folder,
 * mapped onto layout.workspace, where the root is bound (the same unless the root's path has a symlink).
 */
function sandboxCwd(l: SandboxLayout, rootReal: string, real: string, asked: string | undefined): string {
  let isDir = false;
  try { isDir = statSync(real).isDirectory(); } catch {}
  if (!isDir) throw new Error(`not a folder in the project: ${asked}`);
  return mapInto(POSIX_PATHS, rootReal, l.workspace)(real);
}
/** env(1) and the NAME=VALUE operands before the command, or nothing. */
const envOperands = (extraEnv: [string, string][]) => (extraEnv.length ? ["/usr/bin/env", ...extraEnv.map(([k, v]) => `${k}=${v}`)] : []);
/**
 * The command line: a host-mode project's shell script (Stage 4.7c: pidfile, env -i, entry-host.sh, in the real folder)
 * or bwrap with the layout, entry.sh (umask 022) and `exec "$@"` (no shell parses argv); `tag` is $0. bwrap under
 * setpriv --pdeathsig KILL when there is one (Stage 5.8g: dies with the server from the start, host-shell.ts pdeathPrefix).
 */
const launchArgv = (sb: ProjectSandbox, layout: SandboxLayout, cwd: string, tag: string, operands: readonly string[]) => sb.unsandboxed
  ? [sb.shellPath, "-c", 'exec "$@"', tag, ...operands]
  : [...pdeathPrefix(), "/usr/bin/env", "-i", bwrapPath(), ...commandBwrapArgs(sb.layout.runDir, layout, cwd), "/bin/bash", "/run/piayn/entry.sh", "-c", 'exec "$@"', tag, ...operands];

/**
 * Runs argv in the project's sandbox, the same layout as the agent's bash (the project root read-write, the project's
 * scratch HOME, the allowlisted environment, private namespaces, entry.sh so umask is 022) but with no network unless
 * opts.net. argv is passed as it is (bwrap -> entry.sh -> `exec "$@"`): no shell ever parses it. The cwd is checked on
 * the host (realpath inside the project root, an existing folder) and passed to bwrap's --chdir.
 * The command runs under bwrap (this process's child) and its child, the sandbox's pid 1. Timeout, abort and the
 * sandbox stopping all kill through killSandbox(): the outer bwrap and its child, so the whole pid namespace goes even
 * while bwrap is still setting up (before --die-with-parent is armed); no pidfile is needed. A killed run waits at most
 * RUN_KILL_GRACE_MS after bwrap's exit for the pipes' end of file, then drops the rest of the output.
 *
 * The output is RAW: anything shown in the browser or written to a log must go through maskAll (display) or maskExec
 * first; never hand stdout/stderr to a log line as they are.
 */
export async function run(sb: ProjectSandbox, argv: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const extraEnv = checkLaunch(argv, opts.env, false);
  const l = sb.layout;
  // host-side confinement (clear errors); inside the sandbox only the project root exists anyway
  const { rootReal, safe } = workspaceConfiner(l.workspace, { tilde: false });
  const real = opts.cwd === undefined ? rootReal : await safe(opts.cwd);
  const cwd = sandboxCwd(l, rootReal, real, opts.cwd);

  const ro = opts.readOnly ?? [];
  for (const p of ro) {
    if (typeof p !== "string" || !isAbsolute(p) || hasNul(p) || p === "/" || !relative(p, rootReal).startsWith("..")) throw new Error(`invalid read-only folder: ${p}`);
  }
  const base: SandboxLayout = ro.length ? { ...l, readOnly: ro } : l;
  const layout: SandboxLayout = opts.net ? base : { ...base, net: "off", proxySocket: undefined };
  const env = envOperands(extraEnv);
  // env(1) reads NAME=VALUE operands up to the command: a command name containing "=" would be taken for one
  if (env.length && argv[0]!.includes("=")) throw new Error("invalid argv");
  // a host-mode project (Stage 4.7c): its shell script in the real folder, its own process group (detached), the
  // host's network whatever opts.net says
  const host = sb.unsandboxed;
  const cmd = launchArgv(sb, layout, cwd, "piayn-run", [...env, ...argv]);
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
    proc = host
      ? Bun.spawn(cmd, { stdin, stdout: "pipe", stderr: "pipe", env: host.env, cwd: real, detached: true })
      : Bun.spawn(cmd, { stdin, stdout: "pipe", stderr: "pipe", env: toolEnv(sb.homePath) });
  } catch (e) {
    if (sink !== undefined) closeSync(sink);
    throw e;
  }
  let timedOut = false, killed = false, onKilled = () => {};
  const killedP = new Promise<void>((r) => { onKilled = r; });
  const kill = () => { if (killed) return; killed = true; if (host) killGroup(proc); else killSandbox(proc); onKilled(); };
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
    // killed and bwrap gone: the pipes close at once unless something outside the killed tree still holds them (a
    // bwrap child bwrap's own kill missed); never wait for it forever. A run that ended by itself never gets here.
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
 * A long-lived process in the project's sandbox with its stdin, stdout and stderr as pipes (Stage 3.9p: a language
 * server, src/lsp/manager.ts): the layout run() uses (the root read-write, the scratch HOME, entry.sh, the allowlisted
 * environment plus `env`), never the network, argv exec'd as it is. It runs until kill(), the sandbox stopping
 * (ProjectSandboxes release / stop: it is one of sb.running) or its own exit; `exited` answers the exit status (null:
 * killed). `pid` is the outer bwrap's (the process tree a monitor reads). RAW output: mask before showing it.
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
  const l = sb.layout;
  const { rootReal, safe } = workspaceConfiner(l.workspace, { tilde: false });
  const real = opts.cwd === undefined ? rootReal : await safe(opts.cwd);
  const cwd = sandboxCwd(l, rootReal, real, opts.cwd);
  // (net: the project's network mode, as run() with net and the agent's bash have it; Stage 3.9v background tasks)
  const layout: SandboxLayout = opts.net ? l : { ...l, net: "off", proxySocket: undefined };
  // a host-mode project (Stage 4.7c): as run() has it (its shell script, its own process group, the real folder)
  const host = sb.unsandboxed;
  const cmd = launchArgv(sb, layout, cwd, "piayn-long", [...envOperands(extraEnv), ...argv]);
  const proc = host
    ? Bun.spawn(cmd, { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: host.env, cwd: real, detached: true })
    : Bun.spawn(cmd, { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: toolEnv(sb.homePath) });
  let killed = false;
  const kill = () => { if (killed) return; killed = true; if (host) killGroup(proc); else killSandbox(proc); };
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
 * Kills a run()'s sandbox: the outer bwrap and every child of it. Killing the outer bwrap alone is not enough while it
 * is still setting up (the first few ms after spawn, longer under load): its child, already pid 1 of the new pid
 * namespace and leading its own session (bwrap's --new-session, so not in the outer's process group), has not armed
 * --die-with-parent yet and would be left with PPID 1, holding the stdout/stderr pipes, waiting forever for the dead
 * parent or running the command (and fwd.py). So: SIGSTOP the outer bwrap, wait until it has really stopped
 * (waitStopped), read its children, SIGKILL them, then SIGKILL it. The wait matters: since Linux 5.0 only a fatal
 * signal aborts a clone() in progress, so a bwrap inside its clone() when the SIGSTOP comes finishes it (the new child
 * attaches to its children list) and only stops on the way back to user mode; a list read before that could miss the
 * child. A stopped task is not inside clone(), so the list read after the stop is complete, and a stopped bwrap reaps
 * nothing, so a child's pid is not reused under us. Killing that child (pid 1) ends everything in the namespace.
 * Only while the outer bwrap has not been reaped (Bun's kill() checks that; the raw process.kill() below only runs
 * after the same check).
 * Exported (Stage 3.5c) for a bwrap the server spawns itself with --new-session (push's jail), killed the same way.
 */
export function killSandbox(proc: Subprocess): void {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  try { proc.kill("SIGSTOP"); } catch {}
  if (proc.exitCode === null && proc.signalCode === null) {
    waitStopped(proc.pid);
    for (const pid of childPids(proc.pid)) { try { process.kill(pid, "SIGKILL"); } catch {} }
  }
  try { proc.kill("SIGKILL"); } catch {}
}
/**
 * killSandbox() for a bwrap that is not this process's child (Stage 5.8h: an orphan a dead server left,
 * src/sandbox-orphans.ts), by pid: SIGSTOP it, then `same()` again (still the process the caller checked: its start
 * time; a pid that came round between the check and the stop is someone else's: sent SIGCONT and left), wait until it
 * has stopped, SIGKILL its children (under an outer bwrap: the sandbox's pid 1), then it. False when it was not killed.
 */
export function killSandboxPid(pid: number, same: () => boolean): boolean {
  try { process.kill(pid, "SIGSTOP"); } catch { return false; }
  if (!same()) { try { process.kill(pid, "SIGCONT"); } catch {} return false; }
  waitStopped(pid);
  for (const c of childPids(pid)) { try { process.kill(c, "SIGKILL"); } catch {} }
  try { process.kill(pid, "SIGKILL"); } catch {}
  return true;
}
/**
 * Kills a host-mode command (Stage 4.7c): its whole process group (it leads one: spawned detached, its shell script
 * checks), also after the leader exited (a background child it left still holds the output pipes: a run's timeout
 * then ends it), then the process itself in case the group signal could not be sent. A child that left the group
 * (setsid, a daemon) is not reached.
 */
export function killGroup(proc: Subprocess): void {
  // (a leader gone and its group empty: the number may lead an unrelated group by now; members keep it from reuse)
  const exited = proc.exitCode !== null || proc.signalCode !== null;
  if (!exited || groupHasMembers(proc.pid)) { try { process.kill(-proc.pid, "SIGKILL"); } catch {} }
  if (!exited) { try { proc.kill("SIGKILL"); } catch {} }
}
/**
 * How long killSandbox() waits for the SIGSTOPped bwrap to stop before it reads the children anyway (blocking: the
 * stop normally lands within a millisecond; the cap only bounds a task stuck in the kernel, e.g. uninterruptible
 * sleep). Past it a child cloned meanwhile can be missed: the run still ends (RUN_KILL_GRACE_MS), that child leaks.
 */
const KILL_STOP_WAIT_MS = 100;
/** Blocks until every thread of pid is stopped (state T or t), a zombie or gone; at most KILL_STOP_WAIT_MS. */
function waitStopped(pid: number): void {
  const until = performance.now() + KILL_STOP_WAIT_MS;
  for (let i = 0; !isStopped(pid) && performance.now() < until; i++) if (i >= 20) Bun.sleepSync(1);
}
function isStopped(pid: number): boolean {
  let tids: string[];
  try { tids = readdirSync(`/proc/${pid}/task`); } catch { return true; }
  for (const tid of tids) {
    let stat: string;
    try { stat = readFileSync(`/proc/${pid}/task/${tid}/stat`, "utf8"); } catch { continue; } // that thread is gone
    if (!/^[TtZX]$/.test(stat.charAt(stat.lastIndexOf(")") + 2))) return false;
  }
  return true;
}
/** The children of pid (every thread's /proc/<pid>/task/<tid>/children); [] when they cannot be read. */
function childPids(pid: number): number[] {
  const out: number[] = [];
  try {
    for (const tid of readdirSync(`/proc/${pid}/task`)) {
      try { for (const c of readFileSync(`/proc/${pid}/task/${tid}/children`, "utf8").split(" ")) if (/^\d+$/.test(c)) out.push(Number(c)); } catch {}
    }
  } catch {}
  return out;
}

/**
 * Options git() always sets, before the caller's arguments. The project's own .git/config, hooks and attributes are
 * written by the agent: nothing in them may run a program the server did not ask for, or wait for input.
 * - core.fsmonitor=false: no fsmonitor hook program; core.hooksPath=/dev/null: no hooks (pre-commit, post-checkout...).
 * - --no-pager: never a pager. GIT_TERMINAL_PROMPT=0 and stdin at /dev/null: never a credential prompt.
 * - GIT_CONFIG_NOSYSTEM=1: no /etc/gitconfig; on this computer no global config either (gitSafeEnv below).
 * - GIT_OPTIONAL_LOCKS=0: a read (status) does not take index.lock, so it never races the agent's own git.
 * - GIT_LITERAL_PATHSPECS=1: pathspecs are plain paths (they may come from the browser): no globs, no ":(...)" magic.
 * Not set here: --no-ext-diff / --no-textconv; a caller of diff, log -p, show or blame passes them. Network: none,
 * unless opts.net (run()'s default), which is what keeps fetch/clone/submodule offline (no protocol.allow=never: it
 * would also refuse local paths and file://, e.g. for a worktree or a local clone). Every program git might still
 * start from the repository's config (a filter driver, a merge driver) runs inside the same sandbox as the agent's bash.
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
 * config (~/.gitconfig nor ~/.config/git/config). In the sandbox that is the project's scratch HOME, the agent's to
 * write like .git/config; a host-mode project's git has the user's real HOME, and a program its global config names (a
 * filter or merge driver: git starts one when it reads a changed file for diff, stash or worktree add) would run on
 * this computer whenever the server looks — written there by the user's tools, or by a sandboxed project inside
 * ~/.config. The agent's own git (its bash) keeps the user's config; the global attributes and ignore files are still
 * read (they name no program: drivers come from config). Not on an SSH host: the account's config is its own there
 * (safe.directory on a shared machine) and nothing crosses a boundary (D159).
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
