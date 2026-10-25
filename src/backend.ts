// What the server does with a project's folder, behind one seam (Stage 3.9b2, D164; the wiki's SSH remote projects design
// §7.1): run a command there, call the file helper there, find the root's real path and confine a path to it, tell what
// is at a path. A local project's backend is its ProjectSandbox (src/project-sandbox.ts: the bwrap sandbox, the helper
// pool, host realpath checks — exactly what the server did before); an SSH remote project's (3.9e) does the same on its
// host. Code that works on a project's files takes a ProjectBackend, never a sandbox or a host path check of its own, so
// a remote project goes through the same lines. Types only here, plus Backends (the one place a project gets its backend).
import { ProjectError, type Project } from "./projects.ts";
import type { ProjectSandboxes, RunOptions, RunResult } from "./project-sandbox.ts";
import type { SandboxFs } from "./sandbox.ts";

/** What is at a path (lstat: a symbolic link is "link", whatever it points to, unless followed; "missing": nothing there). */
export type PathKind = "file" | "dir" | "link" | "other" | "missing";

/** The project's file helper pool (the tools' env, the viewer, uploads, the branch display). */
export type FsCalls = Pick<SandboxFs, "call" | "openReader">;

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
  /** An argv in the project's folder (src/project-sandbox.ts run(): its options and result). */
  run(argv: readonly string[], opts?: RunOptions): Promise<RunResult>;
  /** Throws when the root is gone (an Error whose code is "root_missing"). */
  locate(o?: { cwd?: string; tilde?: boolean }): Promise<Located>;
  /** What is at an absolute path (inside the root or not: the worktree checks look at the root's .git); `follow`: stat, not lstat. */
  pathKind(path: string, o?: { follow?: boolean }): Promise<PathKind>;
  /** Whether a folder above the root has a .git (worktrees: not_toplevel against not_git). */
  repoAbove(): Promise<boolean>;
  /** The real path of an absolute path (links followed), undefined when it does not resolve (a team start's cwd check). */
  realpath(path: string): Promise<string | undefined>;
}

/** An Error with a code (locate's root_missing). */
export class BackendError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/** An SSH remote project's backend (3.9e); without one a remote project is unavailable. */
export type RemoteBackends = { get(p: Project): ProjectBackend };

/**
 * The one place a project gets its backend. Every local project's is its sandbox (created on first use); a remote
 * project's comes from the SSH feature (setRemote, 3.9e) — without it the remote project is refused (409
 * project_unavailable {reason: ssh_off}), never handed to a local sandbox.
 */
export class Backends {
  private remote: RemoteBackends | undefined;
  constructor(private sandboxes: ProjectSandboxes) {}
  setRemote(r: RemoteBackends | undefined): void { this.remote = r; }
  get(p: Pick<Project, "id" | "path" | "host">): ProjectBackend {
    if (!p.host) return this.sandboxes.get(p);
    if (!this.remote) throw new ProjectError(409, "project_unavailable", "the project is on an SSH host and SSH is off (ssh_off)", { reason: "ssh_off" });
    return this.remote.get(p as Project);
  }
}
