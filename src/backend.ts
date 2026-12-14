// What the server does with a project's folder, behind one seam (Stage 3.9b2, D164; the wiki's SSH remote projects design
// §7.1): run a command there, call the file helper there, find the root's real path and confine a path to it, tell what
// is at a path. A local project's backend is its ProjectRunner (src/project-runner.ts: its commands on this computer
// since Stage 6.4a, the helper pool, host realpath checks); an SSH remote project's (3.9e) does the same on its
// host. Code that works on a project's files takes a ProjectBackend, never a runner or a host path check of its own, so
// a remote project goes through the same lines. Types only here, plus Backends (the one place a project gets its backend).
import { ProjectError, type Project } from "./projects.ts";
import type { BinaryName } from "./lsp/binaries.ts";
import type { LspPackage } from "./lsp/bundle.ts";
import type { LongProc, ProjectRunners, RunOptions, RunResult } from "./project-runner.ts";
import type { HelperPool } from "./fs-pool.ts";
import type { PathFlavor } from "./path-flavor.ts";
import type { SshWorktreeStep } from "./ssh/types.ts";
import { refuse } from "./refusal.ts";
import type { HostTmpFolder } from "./session-tmp.ts";

/** What is at a path (lstat: a symbolic link is "link", whatever it points to, unless followed; "missing": nothing there). */
export type PathKind = "file" | "dir" | "link" | "other" | "missing";

/** The project's file helper pool (the tools' env, the viewer, uploads, the branch display). */
export type FsCalls = Pick<HelperPool, "call" | "openReader">;

/**
 * A project folder's checks before a file call: the root's real path, the session folder (`cwd` when it is an existing
 * folder inside the root, else the root: a worktree removed behind the session's back) and `safe`, which confines a
 * path (relative ones against that folder) to the root by real path and answers its real path, or throws
 * "path outside the project: ..." / an fs error. `tilde: false` refuses "~" (the project's HOME is a scratch folder the
 * file tools cannot see).
 */
export type Located = { rootReal: string; cwdReal: string; safe: (p: string) => Promise<string> };

export interface ProjectBackend {
  readonly kind: "local" | "ssh";
  /** The pi-durable mutation queue's key of the files it edits ("node:local" for every local project). */
  readonly envId: string;
  /** The project's stored path (a real path when it was added). */
  readonly root: string;
  readonly fs: FsCalls;
  /** An argv in the project's folder (src/project-runner.ts run(): its options and result). */
  run(argv: readonly string[], opts?: RunOptions): Promise<RunResult>;
  /** Throws a BackendError when the root is gone. */
  locate(o?: { cwd?: string; tilde?: boolean }): Promise<Located>;
  /** What is at an absolute path (inside the root or not: the worktree checks look at the root's .git); `follow`: stat, not lstat. */
  pathKind(path: string, o?: { follow?: boolean }): Promise<PathKind>;
  /** Whether a folder above the root has a .git (worktrees: not_toplevel against not_git). */
  repoAbove(): Promise<boolean>;
  /** The real path of an absolute path (links followed), undefined when it does not resolve (a team start's cwd check). */
  realpath(path: string): Promise<string | undefined>;
  /**
   * SSH remote projects only (Stage 3.9e1): the host ({hostId, name}); the argv of a shell command with its stderr in
   * its stdout ("!cmd", the goal check; locally `/bin/bash -c "exec 2>&1\n<cmd>"`, kept where the backend has none);
   * the helper's methods for the server's small bash scripts (worktrees, changes: a Windows host may have no bash).
   */
  readonly remote?: { hostId: string; name: string };
  /** How the server splits and joins the project's path strings (Stage 3.9e2, src/path-flavor.ts; none: posix, every local project's). */
  readonly path?: PathFlavor;
  shell?(command: string): string[];
  batch?: RemoteBatch;
  /**
   * A long-lived process in the project's folder with piped stdio (Stage 3.9p: a language server; local:
   * src/project-runner.ts spawnLong; an SSH host: the run mode, Stage 3.9q). Absent: the backend has none.
   */
  spawn?(argv: readonly string[], opts?: { cwd?: string; env?: Record<string, string>; net?: boolean; userCommand?: boolean }): Promise<LongProc>; // (net: Stage 3.9v; a local command has this computer's network whatever it says, Stage 6.4a; userCommand: RunOptions')
  /**
   * Where the language servers piayn ships are for this backend's processes (Stage 3.9p, src/lsp/bundle.ts): the
   * runtime that runs them and the folder holding the packages (local: the server's bun and the packages' folder; an SSH host:
   * its helper's runtime and the installed archive, made on the first call). Absent: no shipped servers there.
   * kind / version: the runtime's (Stage 7.2a, D381: src/lsp/servers.ts lspRuntime starts bun with no .env file).
   * pkg: (Stage 10.9s, D550) each package's own folder (local: node's lookup, apart in a bun global install).
   */
  lspHost?(): Promise<{ runtime: string; kind: "bun" | "node"; version: string; bundle: string; pkg?: Partial<Record<LspPackage, string>>; env?: Record<string, string> }>;
  /**
   * A native language server piayn installs on this backend's computer (Stage 3.9s, src/lsp/binaries.ts): its path
   * there, downloaded / uploaded on first use. Absent: none can be installed.
   */
  lspBinary?(name: BinaryName): Promise<string>;
  /** (Stage 12.3g, D627) An SSH project's session temporary folders on its host (its helper: src/session-tmp.ts hostTmp). */
  tmp?: HostTmp;
  /** (Stage 12.3m, D629) An SSH project's background tasks on its host (src/ssh/helper-bg.ts); a local project's: spawn. */
  bg?: RemoteBg;
}
/** (Stage 12.3m, D629) A host's background tasks: whether it can run them (Linux, macOS), and one started there. */
export type RemoteBg = {
  supported(): boolean;
  /** `bytes`: the host's log of it (the server's log size); its env over the host's login environment. */
  spawn(argv: readonly string[], opts: { cwd?: string; env?: Record<string, string>; bytes: number }): Promise<LongProc & { blind(): boolean }>;
  /** The host connected (not interactive): its probe kills what an earlier server run left there. Never throws. */
  sweep(): Promise<void>;
};
/** (Stage 12.3g, D627) A host's session temporary folders (src/ssh/remote.ts; a Windows host: none made, none listed). */
export type HostTmp = {
  /** The folder made (700), its TMPDIR, TMP and TEMP: the folder or its short alias ({}: none — a log line once). */
  env(id: string): Promise<Record<string, string>>;
  /** The folders there, a look at each within `ms` when asked. */
  list(look?: { ms: number }): Promise<{ folders: HostTmpFolder[]; more: boolean }>;
  remove(id: string): Promise<"done" | { left: string }>;
  /** Dangling aliases removed: how many. */
  prune(): Promise<number>;
};
/** What replaces the server's bash scripts on a remote project's host (src/ssh/remote-fs.ts copyNew / appendExclude / countNew). */
export type RemoteBatch = {
  copyNew(o: { from: string; into: string; files: string[]; max: number }): Promise<{ skipped: string[] }>;
  appendExclude(): Promise<void>;
  countNew(cwd: string, paths: string[]): Promise<({ path: string; added: number; removed: 0 } | { path: string; binary: true })[]>;
  /**
   * (Stage 6.8d, D364) src/worktrees.ts createWorktree's steps after its checks, on the host in one call
   * (src/ssh/remote-worktree.ts); undefined when the host cannot (not_supported: the steps one by one). Absent: none.
   * `claim` (Stage 6.9a, D368): the helper writes the make's claim before git makes anything (src/worktrees.ts claimPath).
   */
  worktreeAdd?(o: ({ source: string } | { from: string }) & { sessionId: string; max: number; claim?: string } & RemoteWorktreePlan): Promise<RemoteWorktreeAdd | undefined>;
  /**
   * (Stage 6.9a) Kills the steps a worktreeAdd with this claim left running on the host when its helper died (their
   * pidfiles: their nonces start with the claim), before src/worktrees.ts dropClaim removes what they made.
   */
  stopSteps?(claim: string): Promise<void>;
  /**
   * (Stage 6.8e) src/worktrees.ts checkWorktreeSupport's look on the host in one call: the root's .git kind, git's
   * rev-parse there (`r`, or `error`: its refusal as run() throws it), whether a folder above has a .git; undefined
   * when the host cannot (the calls one by one).
   */
  worktreeCheck?(): Promise<RemoteWorktreeCheck | undefined>;
};
/**
 * (Stage 10.3c) A remote worktreeAdd's plan beyond the defaults (absent: HEAD, the carry, nothing copied): `at` the
 * base's commit (an object id the server resolved), `carry` false (the source's changes stay), `include` the ignored
 * files copied into the new worktree (auto: the source's .worktreeinclude, else the env files; custom: these
 * gitignore patterns), never under a link or over a file there (src/ssh/remote-fs.ts copyInto). The answer echoes
 * them (`made.at`, `made.carry`, `made.include`): a helper that ignored one is not taken at its word.
 */
export type RemoteWorktreePlan = { at?: string; carry?: false; include?: { use: "auto" } | { use: "custom"; patterns: string[] } };
export type RemoteWorktreeCheck = { dotGit: PathKind; above: boolean; r?: RunResult; error?: Error };
/**
 * A remote worktreeAdd's answer: the worktree made (`source`: the folder it was made from, a fork's as git answered
 * it), or the step that failed with git's RAW result (`r`), the error its
 * refusal maps to (`error`: as run() would have thrown it) or a message (an fs step); a failure after git worktree add
 * removed the folder and the branch. `steps`: each step's time on the host; `carryMs`: the carry's there.
 */
export type RemoteWorktreeAdd = { steps: { what: string; ms: number }[]; carryMs: number } & (
  | { made: { path: string; branch: string; skipped: string[]; source: string; at?: string; carry?: false; include?: { copied: { path: string; size: number; mtimeMs: number }[]; skipped: number; more: boolean; failed?: string } } }
  | { failed: SshWorktreeStep; r?: RunResult; error?: Error; message?: string });
/** The argv of a shell command with stderr into stdout: the backend's, else a local project's bash. */
export const shellArgv = (b: Pick<ProjectBackend, "shell">, command: string): string[] => b.shell ? b.shell(command) : ["/bin/bash", "-c", `exec 2>&1\n${command}`];

/**
 * locate's "the project folder is gone". (Stage 11.8v, D590) Told by its class, with no code and no status: a route's
 * catch reads a refusal by its status (src/features/commit.ts, pr-create.ts codedError; changes.ts gitMayHaveDied), and
 * this one goes on as a failure of the request (500 git_failed, or goneMeanwhile's answer) as it did.
 */
export class BackendError extends Error {}

/**
 * An SSH remote project's backend (3.9e); without one a remote project is unavailable. `env`: the tools' environment
 * (src/ssh/env.ts createRemoteEnv), built without any remote work and never throwing for the host's state.
 */
export type RemoteBackends = {
  get(p: Project): ProjectBackend;
  env(p: Project, o: { cwd?: string; contextRoot?: string; session?: string }): unknown;
  release(id: string): void;
};

/**
 * The one place a project gets its backend. Every local project's is its ProjectRunner (created on first use); a remote
 * project's comes from the SSH feature (setRemote, 3.9e) — without it the remote project is refused (409
 * project_unavailable {reason: ssh_off}), never handed to a local ProjectRunner.
 */
export class Backends {
  private remote: RemoteBackends | undefined;
  constructor(private runners: ProjectRunners) {}
  setRemote(r: RemoteBackends | undefined): void { this.remote = r; }
  get(p: Pick<Project, "id" | "path" | "host">): ProjectBackend {
    if (!p.host) return this.runners.get(p);
    if (!this.remote) throw refuse(ProjectError, "project_unavailable", "the project is on an SSH host and SSH is off (ssh_off)", { status: 409, params: { reason: "ssh_off" } });
    return this.remote.get(p as Project);
  }
  /** A remote project's tools' environment (envFor); refused like get() without the SSH feature. */
  remoteEnv(p: Project, o: { cwd?: string; contextRoot?: string; session?: string }): unknown {
    if (!p.host) throw new Error("remoteEnv: a local project");
    if (!this.remote) throw refuse(ProjectError, "project_unavailable", "the project is on an SSH host and SSH is off (ssh_off)", { status: 409, params: { reason: "ssh_off" } });
    return this.remote.env(p, o);
  }
  /** A removed project: its remote pool goes (a local one goes with ProjectRunners.release). */
  release(id: string): void { this.remote?.release(id); }
}
